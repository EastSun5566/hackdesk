import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RunningPlugins, UserPlugins } from '../../../../src/lib/user-plugins';
import { parsePluginFileUrl } from './plugin-url';
import { createUserPlugins } from './user-plugins';

vi.mock('electron', () => ({
  app: {},
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (value: Buffer) => value.toString(),
    decryptStringAsync: async (value: Buffer) => ({ result: value.toString() }),
  },
}));

const ID = 'acme.hello';
let home: string;
let root: string;
let told: RunningPlugins[];
/** What the background was made to run, each time. */
let background: [id: string, hasMain: boolean][][];
let problem: string | null;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'hackdesk-plugins-'));
  root = join(home, '.hackdesk');
  told = [];
  background = [];
  problem = null;
});
afterEach(() => rm(home, { recursive: true, force: true }));

/** HackDesk started with this home. */
const start = ({ askedForSafeMode = false } = {}) => createUserPlugins({
  root,
  home,
  askedForSafeMode,
  trashItem: (path) => rm(path, { recursive: true }),
  onDidChange: (running) => told.push(running),
  onDidChangeData: () => undefined,
  background: { run: (plugins) => { background.push(plugins.map(({ id, hasMain }) => [id, hasMain])); }, getProblem: () => problem },
  log: () => undefined,
});
type Service = ReturnType<typeof start>;

async function write(files: { manifest?: object; ui?: string } = {}, id = ID) {
  const folder = join(root, 'plugins', id);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'plugin.json'), JSON.stringify({ id, version: '0.1.0', api: '1', title: 'Hello', ...files.manifest }));
  await writeFile(join(folder, 'ui.ts'), files.ui ?? 'export default () => "one";');
}

const only = ({ plugins }: UserPlugins) => {
  expect(plugins).toHaveLength(1);
  return plugins[0];
};
const codeOf = (service: Service, { plugins: [plugin] }: RunningPlugins) => readFile(service.getBuildFile(parsePluginFileUrl(plugin.codeUrl!)!), 'utf8');
const isStarting = () => existsSync(join(root, 'plugins-starting'));

describe('the user\'s plugins', () => {
  it('lists what is in the folder, and runs nothing the user has not turned on', async () => {
    const service = start();
    expect(await service.list()).toEqual({ plugins: [], off: [], safeMode: null });
    await write({ manifest: { description: 'Says hello.', permissions: ['network'] } });
    await mkdir(join(root, 'plugins/.git'));
    await mkdir(join(root, 'plugins/node_modules'));
    await writeFile(join(root, 'plugins/README.md'), '');
    expect(await service.list()).toEqual({
      plugins: [{
        id: ID, title: 'Hello', description: 'Says hello.', version: '0.1.0', path: join('~', '.hackdesk/plugins', ID),
        on: false, allowed: null, files: { version: '0.1.0', permissions: ['network'] }, canGoBack: false, changed: false, error: null, problem: null,
      }],
      off: [], safeMode: null,
    });
    expect(await service.open()).toEqual({ plugins: [], off: [], safeMode: null });
    expect(isStarting()).toBe(false);
  });

  it('runs a plugin the user turned on, the same build after a restart, until it is turned off', async () => {
    await write({ manifest: { permissions: ['notes.read'] }, ui: "import './a.css'; import '@codemirror/state'; export default () => 'one';" });
    await writeFile(join(root, 'plugins', ID, 'a.css'), '.a { color: red; }');
    const service = start();
    expect(only(await service.turnOn(ID, ['notes.read']))).toMatchObject({ on: true, allowed: ['notes.read'], changed: false, error: null });
    const [running] = told;
    expect(running.plugins).toMatchObject([{ id: ID, manifest: { title: 'Hello' }, packages: ['@codemirror/state'] }]);
    expect(await codeOf(service, running)).toContain('one');
    expect(await readFile(service.getBuildFile(parsePluginFileUrl(running.plugins[0].styleUrl!)!), 'utf8')).toContain('color: red');

    await write({ manifest: { version: '0.2.0' }, ui: 'export default () => "two";' });
    service.confirmStarted();
    const next = start();
    expect(await next.open()).toEqual(running);
    expect(only(await next.list())).toMatchObject({ version: '0.1.0', files: { version: '0.2.0' }, changed: true });

    expect(only(await next.turnOff(ID))).toMatchObject({ on: false, allowed: ['notes.read'] });
    expect(told.at(-1)).toEqual({ plugins: [], off: [], safeMode: null });
    // It was allowed before, so turning it on again needs no answer, and runs what ran.
    await next.turnOn(ID);
    expect(told.at(-1)).toEqual(running);
  });

  it('runs the new files after a reload, each time as another build', async () => {
    await write();
    const service = start();
    await service.turnOn(ID, []);
    await write({ manifest: { version: '0.2.0' }, ui: 'export default () => "two";' });
    expect(only(await service.reload(ID))).toMatchObject({ on: true, version: '0.2.0', changed: false });
    expect(await codeOf(service, told[1])).toContain('two');
    expect(told[1].plugins[0].build).not.toBe(told[0].plugins[0].build);
    // Also with the same files, so a plugin that got stuck starts again.
    await service.reload(ID);
    expect(told[2].plugins[0].build).not.toBe(told[1].plugins[0].build);
    await service.turnOff(ID);
    expect(only(await service.reload(ID)).on).toBe(false);
  });

  it('goes back to the versions that worked, one at a time, and leaves the plugin\'s files alone', async () => {
    const service = start();
    const make = (name: string) => write({ manifest: { version: `${name}.0.0`, permissions: name === '1' ? ['network'] : [] }, ui: `export default () => "v${name}";` });
    const builds = () => readdir(join(root, 'plugin-builds', ID));
    await make('1');
    await mkdir(join(root, 'plugins', ID, 'node_modules/big'), { recursive: true });
    await writeFile(join(root, 'plugins', ID, 'types.ts'), 'export type Note = string;');
    expect(only(await service.turnOn(ID, ['network']))).toMatchObject({ canGoBack: false });
    await expect(service.goBack(ID)).rejects.toThrow('There is no earlier version to go back to.');
    await make('2');
    expect(only(await service.reload(ID))).toMatchObject({ version: '2.0.0', canGoBack: true });
    // The same files again are not another version.
    await service.reload(ID);
    await make('3');
    await service.reload(ID);
    service.log({ id: ID, level: 'error', text: 'No start', failedBuild: told.at(-1)!.plugins[0].build });
    await make('4');
    await service.apply(ID);
    expect(await builds()).toHaveLength(3);

    const before = told.at(-1)!.plugins[0].build;
    expect(only(await service.goBack(ID))).toMatchObject({ version: '2.0.0', on: true, canGoBack: true, changed: true, files: { version: '4.0.0' } });
    expect(await codeOf(service, told.at(-1)!)).toContain('v2');
    expect(told.at(-1)!.plugins[0].build).not.toBe(before);
    await service.turnOff(ID);
    expect(only(await service.goBack(ID))).toMatchObject({ version: '1.0.0', on: false, allowed: ['network'], canGoBack: false });
    const source = (await service.getSourceFolder(ID))!;
    expect((await readdir(source)).sort()).toEqual(['plugin.json', 'types.ts', 'ui.ts']);
    expect(await readFile(join(source, 'ui.ts'), 'utf8')).toContain('v1');
    expect(await readFile(join(root, 'plugins', ID, 'ui.ts'), 'utf8')).toContain('v4');
    expect(await builds()).toHaveLength(1);

    // It also works after a restart, and keeps five.
    for (const name of ['5', '6', '7', '8', '9', '10', '11']) {
      await make(name);
      await service.reload(ID);
    }
    expect(await builds()).toHaveLength(6);
    const later = start();
    const [last] = (JSON.parse(await readFile(join(root, 'plugins.json'), 'utf8')) as Record<string, { earlier: string[] }>)[ID].earlier;
    await rm(join(root, 'plugin-builds', ID, last), { recursive: true });
    expect(only(await later.goBack(ID))).toMatchObject({ version: '9.0.0' });
  });

  it('keeps what runs when the new files have an error, and says what it is', async () => {
    await write();
    const service = start();
    await service.turnOn(ID, []);
    await write({ ui: 'const a = ;' });
    expect(only(await service.reload(ID))).toMatchObject({ on: true, version: '0.1.0', changed: true, error: 'ui.ts:1:11 Unexpected ";"' });
    expect(told[1]).toEqual(told[0]);
    await write({ manifest: { version: 'new' } });
    expect(only(await service.list())).toMatchObject({ version: '0.1.0', files: null, error: expect.stringContaining('plugin.json: version: ') as string });
    await write();
    expect(only(await service.reload(ID)).error).toBeNull();
  });

  it('leaves a plugin off that can\'t be built', async () => {
    await write({ ui: 'const a = ;' });
    const service = start();
    expect(only(await service.turnOn(ID, []))).toMatchObject({ on: false, allowed: null, error: 'ui.ts:1:11 Unexpected ";"' });
    await writeFile(join(root, 'plugins', ID, 'plugin.json'), '{}');
    expect(only(await service.list())).toMatchObject({ title: ID, version: null, files: null });
  });

  it('runs nothing that uses more than the user allowed', async () => {
    await write({ manifest: { permissions: ['network', 'files'] } });
    const service = start();
    expect(only(await service.turnOn(ID))).toMatchObject({ on: false, error: 'Turn it on in Settings first.' });
    expect(only(await service.turnOn(ID, ['network']))).toMatchObject({ on: false, error: expect.stringContaining('more than you allowed') as string });
    expect(only(await service.turnOn(ID, ['network', 'files']))).toMatchObject({ on: true });
    await write({ manifest: { version: '0.2.0', permissions: ['files', 'shell'] } });
    expect(only(await service.reload(ID))).toMatchObject({ version: '0.1.0', error: expect.stringContaining('more than you allowed') as string });
    expect(only(await service.reload(ID, ['shell']))).toMatchObject({ version: '0.2.0', allowed: ['files', 'shell'], error: null });
  });

  it('forgets the plain text of a setting once it is saved as a secret', async () => {
    await write();
    const service = start();
    await service.data.set({ id: ID, kind: 'settings', key: 'token', value: 'plain' });
    await service.data.set({ id: ID, kind: 'settings', key: 'name', value: 'Ann' });
    await service.secrets.set({ id: ID, name: 'token', value: 'abc' });
    expect(await service.data.readAll()).toEqual({ [ID]: { settings: { name: 'Ann' }, storage: {} } });
    expect(await readFile(join(root, 'plugin-data', `${ID}.json`), 'utf8')).not.toContain('plain');
    expect(await service.secrets.get(ID, 'token')).toBe('abc');
  });

  it('removes a plugin with its build and data, and asks again when one comes back', async () => {
    await write();
    const service = start();
    await service.turnOn(ID, []);
    await service.data.set({ id: ID, kind: 'storage', key: 'done', value: 1 });
    await service.secrets.set({ id: ID, name: 'token', value: 'abc' });
    await service.turnOff(ID);
    expect(await service.data.readAll()).toHaveProperty([ID]);
    expect(JSON.stringify([told, await service.data.readAll()])).not.toContain('token');
    expect(await service.secrets.get(ID, 'token')).toBe('abc');
    expect(await service.remove(ID)).toEqual({ plugins: [], off: [], safeMode: null });
    expect(told.at(-1)?.plugins).toEqual([]);
    expect(await readdir(join(root, 'plugin-builds'))).toEqual([]);
    expect(await readdir(join(root, 'plugin-data'))).toEqual([]);
    expect(await readdir(join(root, 'plugin-secrets'))).toEqual([]);
    expect(await service.data.set({ id: ID, kind: 'storage', key: 'done', value: 2 })).toEqual({ value: undefined });

    await write();
    await service.turnOn(ID, []);
    await rm(join(root, 'plugins', ID), { recursive: true });
    expect((await service.open()).plugins).toEqual([]);
    await write();
    expect(only(await service.list())).toMatchObject({ on: false, allowed: null });
    expect(await readdir(join(root, 'plugin-builds'))).toEqual([]);
  });

  it('asks again about a plugin whose build is gone, as its files may use more by now', async () => {
    await write();
    const service = start();
    await service.turnOn(ID, []);
    await rm(join(root, 'plugin-builds'), { recursive: true });
    await write({ manifest: { permissions: ['shell'] } });
    expect(only(await service.list())).toMatchObject({ on: false, allowed: null });
    expect(only(await service.turnOn(ID, ['shell']))).toMatchObject({ on: true, allowed: ['shell'], error: null });
  });

  it('keeps which plugin of HackDesk is off, also without the user\'s plugins', async () => {
    const service = start();
    expect(await service.turnOff('hackdesk.ai')).toEqual({ plugins: [], off: ['hackdesk.ai'], safeMode: null });
    expect(told).toEqual([{ plugins: [], off: ['hackdesk.ai'], safeMode: null }]);
    await write();
    await service.turnOn(ID, []);
    service.dispose();

    const next = start({ askedForSafeMode: true });
    expect(await next.open()).toEqual({ plugins: [], off: ['hackdesk.ai'], safeMode: 'asked' });
    expect(await next.listRunning()).toEqual({ plugins: [], off: ['hackdesk.ai'], safeMode: 'asked' });
    expect(await next.turnOn('hackdesk.ai')).toMatchObject({ plugins: [{ id: ID, on: true }], off: [] });
    expect(told.at(-1)).toMatchObject({ off: [] });
    expect(await start().open()).toMatchObject({ plugins: [{ id: ID }], off: [] });
    // HackDesk needs the others.
    await expect(next.turnOff('hackdesk.editor')).rejects.toThrow('There is no plugin in hackdesk.editor any more.');
  });

  it('acts only on folders that are there', async () => {
    await write();
    const service = start();
    for (const id of ['acme.other', '../plugins', '..', `${ID}/..`]) {
      await expect(service.remove(id)).rejects.toThrow(`There is no plugin in ${id} any more.`);
    }
    expect(await readdir(root)).toContain('plugins');
  });

  it('turns every plugin off when plugins.json is damaged', async () => {
    await write();
    await start().turnOn(ID, []);
    await writeFile(join(root, 'plugins.json'), '{ "acme.hello": { "on": tr');
    expect((await start().open()).plugins).toEqual([]);
    expect(only(await start().list())).toMatchObject({ on: false, allowed: null });
  });
});

describe('safe mode', () => {
  beforeEach(async () => {
    await write();
    const service = start();
    await service.turnOn(ID, []);
    service.confirmStarted();
    expect(isStarting()).toBe(false);
  });

  it('starts without plugins once after HackDesk crashed while they started', async () => {
    const crashed = start();
    expect((await crashed.open()).plugins).toHaveLength(1);
    expect(isStarting()).toBe(true);

    const next = start();
    expect(await next.open()).toEqual({ plugins: [], off: [], safeMode: 'crashed' });
    expect(isStarting()).toBe(false);
    // A choice made there is kept, and nothing runs yet.
    expect(await next.turnOff(ID)).toMatchObject({ plugins: [{ on: false }], off: [], safeMode: 'crashed' });
    expect(await next.turnOn(ID)).toMatchObject({ plugins: [{ on: true }], off: [], safeMode: 'crashed' });
    expect(told.at(-1)).toEqual({ plugins: [], off: [], safeMode: 'crashed' });
    expect(isStarting()).toBe(false);

    expect(await next.startPlugins()).toMatchObject({ safeMode: null });
    expect(told.at(-1)?.plugins).toHaveLength(1);
    expect(isStarting()).toBe(true);
  });

  it('starts as usual after HackDesk ran for a while, or was quit', async () => {
    const service = start();
    await service.open();
    service.confirmStarted();
    // A crash later on is not about starting.
    service.windowFailed();
    expect((await service.open()).safeMode).toBeNull();
    expect((await start().open()).safeMode).toBeNull();

    const quit = start();
    // The one before did not finish, so this one leaves plugins out; the next starts them.
    await quit.open();
    await quit.startPlugins();
    quit.dispose();
    expect((await start().open()).safeMode).toBeNull();
  });

  it('opens a window again without plugins after it crashed as they started', async () => {
    const service = start();
    await service.open();
    service.windowFailed();
    expect(await service.open()).toEqual({ plugins: [], off: [], safeMode: 'crashed' });
    // It quits before the user has seen that, so the next start is without plugins too.
    service.dispose();
    expect(isStarting()).toBe(true);
    service.confirmStarted();
    expect(isStarting()).toBe(false);
  });

  it('also guards a plugin that is turned on or reloaded while HackDesk runs', async () => {
    const service = start();
    await service.open();
    service.confirmStarted();
    await service.reload(ID);
    expect(isStarting()).toBe(true);
    service.confirmStarted();
    await service.turnOff(ID);
    expect(isStarting()).toBe(false);
    await service.turnOn(ID);
    expect(isStarting()).toBe(true);

    // Nothing starts when one of two is turned off.
    await write({}, 'acme.other');
    await service.turnOn('acme.other', []);
    service.confirmStarted();
    await service.turnOff('acme.other');
    expect(told.at(-1)?.plugins).toHaveLength(1);
    expect(isStarting()).toBe(false);
  });

  it('runs main.ts from the start of HackDesk, which needs no window, and nothing after a crash', async () => {
    await writeFile(join(root, 'plugins', ID, 'main.ts'), 'export default () => {};');
    await rm(join(root, 'plugins', ID, 'ui.ts'));
    await write({}, 'acme.window');
    await writeFile(join(root, 'plugins', ID, 'plugin.json'), JSON.stringify({ id: ID, version: '0.1.0', api: '1', title: 'Hello', permissions: ['background'] }));
    const service = start();
    background = [];
    const { plugins } = await service.reload(ID, ['background']);
    expect(plugins.find(({ id }) => id === ID)).toMatchObject({ on: true, error: null, problem: null });
    expect(background).toEqual([[[ID, true]]]);
    const [running] = told.at(-1)!.plugins;
    expect(running).toMatchObject({ codeUrl: null, hasMain: true });
    expect(await readFile(service.getMainPath(running), 'utf8')).toContain('export');
    problem = 'It stopped answering.';
    expect((await service.list()).plugins.find(({ id }) => id === ID)).toMatchObject({ problem });
    const before = told.length;
    await service.refresh();
    expect(told).toHaveLength(before + 1);
    await service.turnOff(ID);
    expect(background.at(-1)).toEqual([]);
    expect((await service.list()).plugins.find(({ id }) => id === ID)).toMatchObject({ problem: null });
    await service.turnOn(ID);
    service.confirmStarted();

    const next = start();
    background = [];
    expect(await next.startBackground()).toMatchObject({ plugins: [{ id: ID }], off: [], safeMode: null });
    expect(background).toEqual([[[ID, true]]]);
    expect(isStarting()).toBe(false);
    // It crashes as a window opens.
    await next.open();
    const crashed = start();
    background = [];
    expect(await crashed.startBackground()).toEqual({ plugins: [], off: [], safeMode: 'crashed' });
    expect(background).toEqual([[]]);
    expect(await crashed.open()).toEqual({ plugins: [], off: [], safeMode: 'crashed' });
    await crashed.startPlugins();
    expect(background.at(-1)).toEqual([[ID, true]]);
  });

  it('still runs a build from before main.ts', async () => {
    const service = start();
    const [{ build }] = (await service.open()).plugins;
    const path = service.getBuildFile({ id: ID, build, file: 'build.json' });
    const { hasUi, hasMain, ...built } = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    expect([hasUi, hasMain]).toEqual([true, false]);
    delete (built.manifest as { contributes: { providers?: unknown } }).contributes.providers;
    await writeFile(path, JSON.stringify(built));
    expect((await service.open()).plugins).toMatchObject([{ codeUrl: expect.stringContaining('ui.js'), hasMain: false, manifest: { contributes: { providers: [] } } }]);
  });

  it('starts without plugins when asked to, and says so only when there are some', async () => {
    const service = start({ askedForSafeMode: true });
    expect(await service.open()).toEqual({ plugins: [], off: [], safeMode: 'asked' });
    await service.turnOff(ID);
    expect(await start({ askedForSafeMode: true }).open()).toEqual({ plugins: [], off: [], safeMode: null });
  });
});
