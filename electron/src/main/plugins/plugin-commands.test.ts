import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPluginTools } from '../../../../scripts/plugin-tools';
import type { PluginQuestion } from '../../../../src/lib/user-plugins';
import type { AgentBridgeWindowResult } from '../agent-bridge/router';
import { createPluginCommands } from './plugin-commands';
import { createPluginQuestions } from './plugin-questions';
import { copyPluginTypes, type PluginTools } from './plugin-tools';
import { createUserPlugins } from './user-plugins';

vi.mock('electron', () => ({ app: {} }));

const ID = 'me.daily-note';
let output: string;
let tools: PluginTools;
let home: string;
let root: string;
let asked: (PluginQuestion | null)[];
let startInWindow: ReturnType<typeof vi.fn<(id: string) => Promise<AgentBridgeWindowResult<string | null>>>>;
let startInBackground: ReturnType<typeof vi.fn<(id: string) => Promise<{ problem: string | null } | null>>>;
const hasWindow = vi.fn(() => true);

/** A question comes after the type check, which takes a while on a busy computer. */
const ASKS = { timeout: 10_000 };
vi.setConfig({ testTimeout: 20_000 });

beforeAll(async () => {
  output = await mkdtemp(join(tmpdir(), 'hackdesk-plugin-tools-'));
  await buildPluginTools(output);
  const extension = process.platform === 'win32' ? '.exe' : '';
  tools = { esbuild: join(output, 'esbuild', `esbuild${extension}`), typescript: join(output, 'typescript', `tsc${extension}`), types: join(output, 'plugin-types') };
}, 60_000);
afterAll(() => rm(output, { recursive: true, force: true, maxRetries: 10 }));

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'hackdesk-commands-'));
  root = join(home, '.hackdesk');
  asked = [];
  hasWindow.mockReturnValue(true);
  startInBackground = vi.fn(async () => null);
  startInWindow = vi.fn(async () => ({ status: 'answered' as const, value: null }));
});
afterEach(() => rm(home, { recursive: true, force: true, maxRetries: 10 }));

function start({ askedForSafeMode = false } = {}) {
  const plugins = createUserPlugins({
    root, home, askedForSafeMode, trashItem: (path) => rm(path, { recursive: true }), onDidChange: () => undefined, onDidChangeData: () => undefined, log: () => undefined,
  });
  const questions = createPluginQuestions((question) => asked.push(question));
  return {
    questions,
    plugins,
    commands: createPluginCommands({ plugins, questions, tools, typesFolder: join(root, 'plugin-types'), hasWindow, startInBackground, startInWindow }),
    /** Answers the next question. */
    answer: async (allowed: boolean) => {
      const question = await vi.waitFor(() => { const current = questions.current(); expect(current).not.toBeNull(); return current!; }, ASKS);
      questions.answer(question.key, allowed);
      return question;
    },
  };
}
const file = (name: string, id = ID) => join(root, 'plugins', id, name);
async function edit(name: string, change: (text: string) => string) {
  await writeFile(file(name), change(await readFile(file(name), 'utf8')));
}
const uses = (...permissions: string[]) => edit('plugin.json', (text) => JSON.stringify({ ...JSON.parse(text) as object, permissions }));

describe('hackdesk plugin', () => {
  it('makes a plugin that has no errors and runs once the user allows it', async () => {
    const { commands, answer } = start();
    expect(await commands.create(ID)).toBe(`Made ${join(root, 'plugins', ID)}. Edit it, then run: hackdesk plugin apply ${ID}`);
    expect((await readdir(join(root, 'plugins', ID))).sort()).toEqual(['plugin.json', 'tsconfig.json', 'ui.tsx']);
    // What the plugin's tsconfig.json extends, for the author's editor.
    expect(existsSync(file('../../plugin-types/tsconfig.json'))).toBe(true);
    expect(await commands.check(ID)).toBe('Daily Note has no errors.');
    expect((await commands.list()).plugins).toMatchObject([{ id: ID, on: false, allowed: null }]);

    const applied = commands.apply(ID);
    expect(await answer(true)).toMatchObject({ about: 'turn-on', plugin: { id: ID, title: 'Daily Note' } });
    expect(await applied).toBe('Daily Note 0.1.0 is on and works.');
    expect(startInWindow).toHaveBeenCalledWith(ID);
    expect((await commands.list()).plugins).toMatchObject([{ on: true, allowed: [], changed: false }]);
  });

  it('runs what an agent changes without asking again, until it uses more', async () => {
    const { commands, answer } = start();
    await commands.create(ID);
    const first = commands.apply(ID);
    await answer(true);
    await first;
    asked = [];
    await edit('ui.tsx', (text) => text.replace('Hello', 'Bye'));
    expect(await commands.apply(ID)).toBe('Daily Note 0.1.0 is on and works.');
    expect(asked).toEqual([]);

    await uses('network');
    const refused = commands.apply(ID);
    void refused.catch(() => undefined);
    expect(await answer(false)).toMatchObject({ about: 'reload', plugin: { files: { permissions: ['network'] } } });
    await expect(refused).rejects.toThrow('The user did not allow Daily Note.');
    expect((await commands.list()).plugins).toMatchObject([{ on: true, allowed: [], changed: true }]);
  });

  it('refuses ids that are not a plugin\'s, and never writes over a plugin', async () => {
    const { commands } = start();
    await expect(commands.create('daily')).rejects.toThrow('<publisher>.<name>');
    await expect(commands.create('../../me.daily')).rejects.toThrow('<publisher>.<name>');
    await expect(commands.create('hackdesk.daily')).rejects.toThrow('hackdesk.');
    await commands.create(ID);
    await edit('ui.tsx', () => 'mine');
    await expect(commands.create(ID)).rejects.toThrow(`${join(root, 'plugins', ID)} is already there.`);
    expect(await readFile(file('ui.tsx'), 'utf8')).toBe('mine');
    for (const name of ['check', 'apply', 'turnOn', 'turnOff', 'remove'] as const) {
      await expect(commands[name](`../plugins/${ID}`), name).rejects.toThrow('There is no plugin');
    }
  });

  it('says what is wrong, with file and line, before it asks the user', async () => {
    const { commands } = start();
    await commands.create(ID);
    await edit('ui.tsx', (text) => `${text}const count: number = 'one';\nhd.nothing;\n`);
    const expected = /^ui\.tsx:8:7 Type 'string' is not assignable to type 'number'\. \(TS2322\)\nui\.tsx:9:1 Cannot find name 'hd'\. \(TS2304\)$/;
    await expect(commands.check(ID)).rejects.toThrow(expected);
    await expect(commands.apply(ID)).rejects.toThrow(expected);
    await edit('plugin.json', (text) => text.replace('"version"', '"versoin"'));
    await expect(commands.check(ID)).rejects.toThrow(/^plugin\.json: /);
    expect(asked).toEqual([]);
    expect(startInWindow).not.toHaveBeenCalled();
  });

  it('checks a plugin whatever its own tsconfig.json says, with the packages and files it has', async () => {
    const { commands } = start();
    await commands.create(ID);
    await writeFile(file('tsconfig.json'), '{ not json');
    await writeFile(file('a.css'), '');
    await writeFile(file('words.json'), '["a"]');
    await writeFile(file('own.d.ts'), 'declare module "untyped" { export const answer: 42; }');
    await mkdir(file('node_modules/own'), { recursive: true });
    await mkdir(file('node_modules/untyped'), { recursive: true });
    await writeFile(file('node_modules/untyped/index.js'), 'exports.answer = 42;');
    await writeFile(file('node_modules/own/package.json'), '{ "name": "own", "main": "index.js", "types": "index.d.ts" }');
    await writeFile(file('node_modules/own/index.js'), 'exports.size = 1;');
    await writeFile(file('node_modules/own/index.d.ts'), 'export const size: number;');
    await edit('ui.tsx', (text) => `import './a.css';\nimport words from './words.json';\nimport { size } from 'own';\nimport { answer } from 'untyped';\n${text}export const all: [string, number, 42] = [words[0], size, answer];\n`);
    expect(await commands.check(ID)).toBe('Daily Note has no errors.');
  });

  it('says when a plugin that is on does not start', async () => {
    const { commands, answer } = start();
    await commands.create(ID);
    startInWindow.mockResolvedValueOnce({ status: 'answered', value: 'timer is not defined' });
    const applied = commands.apply(ID);
    void applied.catch(() => undefined);
    await answer(true);
    await expect(applied).rejects.toThrow('Daily Note 0.1.0 is on, but it doesn’t work. timer is not defined\nMore: hackdesk plugin logs me.daily-note');
    startInWindow.mockResolvedValueOnce({ status: 'timed-out' });
    await expect(commands.apply(ID)).rejects.toThrow('It did not start in time.');
    startInWindow.mockResolvedValueOnce({ status: 'no-window' });
    expect(await commands.apply(ID)).toContain('It starts with the next HackDesk window.');
  });

  it('makes a plugin that works without a window', async () => {
    const { commands, answer } = start();
    await commands.create(ID, { withMain: true });
    expect((await readdir(join(root, 'plugins', ID))).sort()).toEqual(['main.ts', 'plugin.json', 'tsconfig.json']);
    expect(await commands.check(ID)).toBe('Daily Note has no errors.');
    startInBackground.mockResolvedValue({ problem: null });
    const applied = commands.apply(ID);
    expect(await answer(true)).toMatchObject({ plugin: { files: { permissions: ['background'] } } });
    expect(await applied).toBe('Daily Note 0.1.0 is on and works.');
  });

  it('also starts main.ts, which works without a window', async () => {
    const { commands, answer } = start();
    await commands.create(ID);
    await writeFile(file('main.ts'), "import { definePlugin } from '@hackdesk/plugin/main';\nexport default definePlugin((hd) => { hd.ui.notify(process.version); });\n");
    await expect(commands.apply(ID)).rejects.toThrow('add "background", which main.ts needs');
    await uses('background');
    startInBackground.mockResolvedValue({ problem: null });
    const applied = commands.apply(ID);
    await answer(true);
    expect(await applied).toBe('Daily Note 0.1.0 is on and works.');
    expect(startInBackground).toHaveBeenCalledWith(ID);
    startInWindow.mockResolvedValueOnce({ status: 'no-window' });
    expect(await commands.apply(ID)).toBe('Daily Note 0.1.0 is on and works in the background.');
    startInBackground.mockResolvedValue({ problem: 'No disk' });
    await expect(commands.apply(ID)).rejects.toThrow('Daily Note 0.1.0 is on, but it doesn’t work. No disk');
  });

  it('checks main.ts as Node code and ui.tsx as code of a page, each mistake once', async () => {
    const { commands } = start();
    await commands.create(ID);
    await uses('background');
    await writeFile(file('shared.ts'), 'export const size: number = "one";\n');
    await writeFile(file('main.ts'), "import { readFile } from 'node:fs/promises';\nimport { definePlugin } from '@hackdesk/plugin/main';\nimport { size } from './shared';\nexport default definePlugin((hd) => { hd.documents.active(); document.title = String(size); void readFile(''); });\n");
    await edit('ui.tsx', (text) => `import { size } from './shared';\n${text}process.exit(size);\n`);
    const error = await commands.check(ID).then(() => '', ({ message }: Error) => message);
    expect(error).toContain("main.ts:4:52 Property 'active' does not exist");
    expect(error).toMatch(/main\.ts:4:\d+ Cannot find name 'document'/);
    expect(error).toMatch(/ui\.tsx:\d+:1 Cannot find name 'process'/);
    expect(error.split('shared.ts:1:14')).toHaveLength(2);
    expect(error).not.toContain('readFile');
  });

  it('goes back to the version before the last change, also when the files have an error', async () => {
    const { commands, answer, plugins } = start();
    await commands.create(ID);
    await expect(commands.rollback(ID)).rejects.toThrow('There is no earlier version to go back to.');
    const applied = commands.apply(ID);
    await answer(true);
    await applied;
    await edit('plugin.json', (text) => text.replace('0.1.0', '0.2.0'));
    await commands.apply(ID);
    await edit('ui.tsx', () => 'broken (');
    await plugins.reload(ID);
    const message = await commands.rollback(ID);
    expect(message).toMatch(/^Went back\. Daily Note 0\.1\.0 is on and works\. Your files did not change\. This version’s are in .+source$/);
    expect(await readFile(join(message.slice(message.indexOf(root)), 'plugin.json'), 'utf8')).toContain('0.1.0');
    expect(startInWindow).toHaveBeenCalledTimes(3);
    await edit('ui.tsx', () => 'export default () => {};');
    await commands.apply(ID);
    await commands.turnOff(ID);
    expect(await commands.rollback(ID)).toContain('Went back. Daily Note 0.1.0 is off.');
  });

  it('gives what a plugin logged, with why it could not be built', async () => {
    const { commands, plugins, answer } = start();
    await commands.create(ID);
    expect(await commands.logs(ID)).toBe('Daily Note has logged nothing since HackDesk started.');
    const applied = commands.apply(ID);
    await answer(true);
    await applied;
    plugins.log({ id: ID, level: 'warn', text: 'late' });
    await edit('ui.tsx', () => 'broken (');
    await plugins.reload(ID);
    expect((await commands.logs(ID)).split('\n').map((line) => line.replace(/^\S+ /, ''))).toEqual([
      'log   HackDesk built 0.1.0.', 'warn  late', expect.stringMatching(/^error ui\.tsx:1:\d+ /),
    ]);
    await expect(commands.logs('me.none')).rejects.toThrow('There is no plugin me.none');
  });

  it('says that it needs a window to ask, and that nothing runs in safe mode', async () => {
    const { commands, answer } = start({ askedForSafeMode: true });
    await commands.create(ID);
    hasWindow.mockReturnValueOnce(false);
    await expect(commands.apply(ID)).rejects.toThrow('Open a HackDesk window');
    const applied = commands.apply(ID);
    await answer(true);
    expect(await applied).toContain('HackDesk is running without plugins');
    expect(startInWindow).not.toHaveBeenCalled();
  });

  it('turns a plugin off and on as it was, and removes it', async () => {
    const { commands, answer } = start();
    await commands.create(ID);
    const on = commands.turnOn(ID);
    await answer(true);
    await on;
    expect(await commands.turnOff(ID)).toBe('Daily Note is off.');
    await edit('ui.tsx', () => 'broken (');
    asked = [];
    expect(await commands.turnOn(ID)).toBe('Daily Note 0.1.0 is on and works.');
    expect(asked).toEqual([]);
    expect(await commands.remove(ID)).toBe('Daily Note is in the Trash.');
    expect((await commands.list()).plugins).toEqual([]);
  });

  it('gives the guide it ships with', async () => {
    expect(await start().commands.readGuide()).toContain('# Write a HackDesk plugin');
  });
});

describe('questions for the user', () => {
  it('waits for one answer however often an agent asks, and asks anew when the plugin changed', async () => {
    const { commands, questions } = start();
    await commands.create(ID);
    const both = [commands.apply(ID), commands.apply(ID)];
    await vi.waitFor(() => expect(asked).toHaveLength(2), ASKS);
    const [first] = asked;
    expect(asked[1]!.key).toBe(first!.key);

    await uses('files');
    both.push(commands.apply(ID));
    await vi.waitFor(() => expect(asked).toHaveLength(3), ASKS);
    const second = questions.current()!;
    expect(second.key).not.toBe(first!.key);
    questions.answer(first!.key, true);
    expect(questions.current()).toBe(second);
    questions.answer(second.key, true);
    await expect(Promise.all(both)).resolves.toHaveLength(3);
    expect(questions.current()).toBeNull();
    expect((await commands.list()).plugins).toMatchObject([{ allowed: ['files'] }]);
  });

  it('asks about one plugin at a time', async () => {
    const { commands, questions, answer } = start();
    await commands.create(ID);
    await commands.create('me.other');
    const first = commands.apply(ID);
    await vi.waitFor(() => expect(questions.current()?.plugin.id).toBe(ID), ASKS);
    const second = commands.apply('me.other');
    await vi.waitFor(() => expect(asked).toHaveLength(2), ASKS);
    expect((await answer(true)).plugin.id).toBe(ID);
    expect((await answer(true)).plugin.id).toBe('me.other');
    await Promise.all([first, second]);
  });
});

describe('the types for the author\'s editor', () => {
  it('are copied again only when HackDesk ships other ones', async () => {
    const target = join(root, 'plugin-types');
    await copyPluginTypes(tools.types, target);
    await writeFile(join(target, 'mine'), '');
    await copyPluginTypes(tools.types, target);
    expect(existsSync(join(target, 'mine'))).toBe(true);
    await writeFile(join(target, 'version.txt'), 'older');
    await copyPluginTypes(tools.types, target);
    expect(existsSync(join(target, 'mine'))).toBe(false);
  });
});
