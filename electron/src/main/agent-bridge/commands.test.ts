import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BUILT_IN_MANIFESTS } from '../../../../src/core/built-in-manifests';
import { parsePluginManifest } from '../../../../src/core/plugin-manifest';
import type { AgentEditorSnapshot } from '../../../../src/lib/agent-bridge';
import type { PluginCommands } from '../plugins/plugin-commands';
import { CliError } from './cli';
import { createAgentCommands, type AgentWindow } from './commands';
import type { AgentEditor } from './editor';
import { getTextVersion, type AgentNotes } from './notes';

const journal = parsePluginManifest({
  id: 'me.journal', version: '0.1.0', api: '1', title: 'Journal',
  contributes: {
    commands: [
      {
        id: 'me.journal.add', title: 'Add to Journal', description: 'Adds a line.', effect: 'edit',
        args: { type: 'object', properties: { text: { type: 'string', description: 'What to add.' }, times: { type: 'integer' } }, required: ['text'] },
      },
      { id: 'me.journal.show', title: 'Mark in Journal', effect: 'view', when: 'note' },
      { id: 'me.journal.send', title: 'Send Journal', effect: 'confirm' },
    ],
  },
}, { builtIn: false });
const pad = parsePluginManifest({
  id: 'hackdesk.pad', version: '0.1.0', api: '1', title: 'Pad', contributes: { commands: [{ id: 'hackdesk.pad.read', title: 'Read Pad', effect: 'read', private: true }] },
}, { builtIn: true });

const PLAN = 'vault://v1/Plan.md';
const OTHER = 'hackmd://note/n2';
const snapshot: AgentEditorSnapshot = {
  workspace: 'local:v1',
  tabs: [{ uri: PLAN, title: 'Plan', unsaved: true, active: true }, { uri: OTHER, title: 'Other', unsaved: false, active: false }, { uri: null, title: 'New Tab', unsaved: false, active: false }],
  activeTab: { uri: PLAN, title: 'Plan', unsaved: true, active: true, content: '# Plan\n\nShip it.\n', selection: { from: 8, to: 12, text: 'Ship' } },
};
const workspaces = [{ id: 'local:v1', name: 'Notes', notes: 3 }, { id: 'hackmd:personal', name: 'My Workspace', notes: 2 }];

const notes = {
  listWorkspaces: vi.fn<AgentNotes['listWorkspaces']>(),
  getVaultSettingsId: vi.fn<AgentNotes['getVaultSettingsId']>(),
  list: vi.fn<AgentNotes['list']>(),
  search: vi.fn<AgentNotes['search']>(),
  checkReadable: vi.fn<AgentNotes['checkReadable']>(),
  open: vi.fn<AgentNotes['open']>(),
};
const editor = { change: vi.fn<AgentEditor['change']>(), create: vi.fn<AgentEditor['create']>() };
const appWindow = {
  snapshot: vi.fn<AgentWindow['snapshot']>(),
  listProblems: vi.fn<AgentWindow['listProblems']>(),
  runAction: vi.fn<AgentWindow['runAction']>(),
};
const plugins = Object.fromEntries((['list', 'create', 'check', 'apply', 'turnOn', 'turnOff', 'remove', 'logs', 'rollback', 'readGuide'] as const)
  .map((name) => [name, vi.fn()])) as unknown as { [Name in keyof PluginCommands]: ReturnType<typeof vi.fn<PluginCommands[Name]>> };
const runPluginCommand = vi.fn<(id: string, args: unknown) => Promise<unknown>>();

const cli = createAgentCommands({ notes, editor, window: appWindow, plugins, listPlugins: async () => [...BUILT_IN_MANIFESTS, journal, pad], runPluginCommand });
const run = (...args: string[]) => cli({ args });

beforeEach(() => {
  vi.resetAllMocks();
  notes.listWorkspaces.mockResolvedValue(workspaces);
  appWindow.snapshot.mockResolvedValue({ status: 'answered', value: snapshot });
  appWindow.listProblems.mockResolvedValue({ status: 'answered', value: { 'close-book': 'No book is open.' } });
  appWindow.runAction.mockResolvedValue({ status: 'answered', value: { said: 'Done.' } });
});

const failed = (exit: number, text: string) => ({ exit, output: expect.stringContaining(text) as string });

describe('state', () => {
  it('says what the user has in front of them', async () => {
    const { exit, output } = await run('state');
    expect(exit).toBe(0);
    expect(JSON.parse(output)).toEqual({
      note: { uri: PLAN, title: 'Plan', version: getTextVersion('# Plan\n\nShip it.\n'), unsaved: true },
      selection: { line: 3, text: 'Ship' },
      tabs: snapshot.tabs,
      workspace: 'local:v1',
      workspaces,
    });
  });

  it('cuts a long selection and says how long it is', async () => {
    const text = 'a'.repeat(20_000);
    appWindow.snapshot.mockResolvedValue({ status: 'answered', value: { ...snapshot, activeTab: { ...snapshot.activeTab!, content: text, selection: { from: 0, to: text.length, text } } } });
    expect(JSON.parse((await run('state')).output)).toMatchObject({ selection: { line: 1, text: 'a'.repeat(10_000), length: 20_000 } });
  });

  it('has no note for an empty tab, and works without a window', async () => {
    appWindow.snapshot.mockResolvedValueOnce({ status: 'answered', value: { workspace: null, tabs: [], activeTab: null } });
    expect(JSON.parse((await run('state')).output)).toMatchObject({ note: null, selection: null, workspace: null });
    appWindow.snapshot.mockResolvedValueOnce({ status: 'no-window' });
    expect(JSON.parse((await run('state')).output)).toEqual({ window: false, workspaces });
    appWindow.snapshot.mockResolvedValueOnce({ status: 'timed-out' });
    expect(await run('state')).toEqual(failed(1, 'did not answer in time'));
  });
});

describe('editing', () => {
  const TEXT = '# Plan\n\nShip it.\nShip it all.\n';
  let changed: string;
  beforeEach(() => {
    notes.getVaultSettingsId.mockResolvedValue('s1');
    editor.change.mockImplementation(async (_uri, _vault, change) => {
      const edits = change(TEXT);
      changed = [...edits].reverse().reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), TEXT);
      return { edits, onScreen: true };
    });
  });

  it('replaces a piece of a note, or of the active one', async () => {
    expect(await run('edit', PLAN, '--old', 'Ship it all.\r\n', '--new', 'Ship nothing.\n')).toEqual({
      exit: 0, output: 'Edited line 4. It is not saved: the user sees it in HackDesk, and can undo it.\n',
    });
    expect(changed).toBe('# Plan\n\nShip it.\nShip nothing.\n');
    expect(editor.change).toHaveBeenLastCalledWith(PLAN, { vaultId: 'v1', settingsId: 's1' }, expect.any(Function));
    expect(notes.checkReadable).toHaveBeenCalledWith(PLAN, expect.any(Function));
    expect(await run('edit', '--old=# Plan\n\n', '--new=')).toMatchObject({ exit: 0 });
    expect(changed).toBe('Ship it.\nShip it all.\n');
    editor.change.mockResolvedValueOnce({ edits: [{ from: 0, to: 0, insert: 'x' }], onScreen: false });
    expect(await run('edit', OTHER, '--old', 'a', '--new', 'b')).toMatchObject({ output: expect.stringContaining('another workspace') as string });
    expect(editor.change).toHaveBeenLastCalledWith(OTHER, null, expect.any(Function));
  });

  it('needs the text to be there once', async () => {
    expect(await run('edit', '--old', 'Ship', '--new', 'x')).toEqual(failed(1, '2 places'));
    expect(await run('edit', '--old', 'gone', '--new', 'x')).toEqual(failed(1, 'doesn’t have the text'));
    expect(await run('edit', '--old', 'Plan', '--new', 'Plan')).toEqual({ exit: 0, output: 'The note already has that text.\n' });
    for (const args of [['--old', 'a'], ['--old', '', '--new', 'a'], [PLAN, OTHER, '--old', 'a', '--new', 'b']]) expect((await run('edit', ...args)).exit).toBe(2);
    appWindow.snapshot.mockResolvedValueOnce({ status: 'answered', value: { workspace: null, tabs: [], activeTab: null } });
    expect(await run('edit', '--old', 'a', '--new', 'b')).toEqual(failed(1, 'No note is open'));
  });

  it('replaces all of the version that was read', async () => {
    const args = ['write', PLAN, '--version', getTextVersion(TEXT)];
    expect(await cli({ args })).toMatchObject({ needsStdin: true });
    expect(editor.change).not.toHaveBeenCalled();
    expect(await cli({ args, stdin: '# Plan\r\n\r\nWait.\r\n' })).toMatchObject({ exit: 0, output: expect.stringContaining('Replaced') as string });
    expect(changed).toBe('# Plan\n\nWait.\n');
    expect(await cli({ args: ['write', PLAN, '--version', 'old'], stdin: 'x' })).toEqual(failed(1, 'has changed since'));
    expect(await cli({ args, stdin: ' \n' })).toEqual(failed(2, 'no text'));
    expect(await cli({ args: ['write', PLAN], stdin: 'x' })).toEqual(failed(2, '--version'));
  });

  it('makes a note', async () => {
    editor.create.mockResolvedValue('draft://d1');
    expect(await cli({ args: ['new', '--title', 'Plan'] })).toMatchObject({ needsStdin: true });
    expect(await cli({ args: ['new', '--title', 'Plan'], stdin: 'a\r\nb' })).toEqual({ exit: 0, output: 'draft://d1\n' });
    expect(await cli({ args: ['new'], stdin: 'a' })).toMatchObject({ exit: 0 });
    expect(editor.create.mock.calls).toEqual([['Plan', 'a\nb'], ['Untitled', 'a']]);
    expect(await cli({ args: ['new', 'x'], stdin: 'a' })).toEqual(failed(2, '--title'));
  });
});

describe('notes', () => {
  it('lists notes one on each line, and how many more there are', async () => {
    notes.list.mockResolvedValue([{ uri: PLAN, title: 'Plan\tand\nmore' }, { uri: OTHER, title: 'Other' }]);
    expect(await run('list')).toEqual({ exit: 0, output: `${PLAN}\tPlan and more\n${OTHER}\tOther\n` });
    expect(await run('list', '--workspace', 'local:v1', '--limit=1')).toMatchObject({ exit: 0, output: expect.stringMatching(/^vault.*\nThere are 1 more\./) as string });
    expect(notes.list.mock.calls).toEqual([[null], ['local:v1']]);
  });

  it('searches', async () => {
    notes.search.mockResolvedValueOnce([{ uri: PLAN, title: 'Plan', snippet: '…**ship** it…' }]).mockResolvedValueOnce([]);
    expect(await run('search', 'ship', 'it', '--limit', '5')).toEqual({ exit: 0, output: `${PLAN}\tPlan\t…**ship** it…\n` });
    expect(notes.search).toHaveBeenCalledWith(null, 'ship it', 5);
    expect(await run('search', '--', '--limit')).toEqual({ exit: 0, output: 'No notes found.\n' });
    expect(notes.search).toHaveBeenLastCalledWith(null, '--limit', 20);
  });

  it('reads the active note as the window has it', async () => {
    expect(await run('read')).toEqual({ exit: 0, output: '# Plan\n\nShip it.\n' });
    expect(await run('read', PLAN)).toEqual({ exit: 0, output: '# Plan\n\nShip it.\n' });
    expect(notes.open).not.toHaveBeenCalled();
  });

  it('reads any other note once it may', async () => {
    notes.open.mockResolvedValue({ title: 'Other', text: 'Text', unsaved: false });
    expect(await run('read', OTHER)).toEqual({ exit: 0, output: 'Text' });
    expect(JSON.parse((await run('read', '--json', OTHER)).output)).toEqual({ uri: OTHER, title: 'Other', unsaved: false, version: getTextVersion('Text'), text: 'Text' });
    // What the window has open may be read.
    expect(await notes.checkReadable.mock.calls[0][1]()).toEqual([PLAN, OTHER, null]);

    notes.open.mockClear();
    notes.checkReadable.mockRejectedValue(new CliError('Not opened yet.'));
    expect(await run('read', OTHER)).toEqual({ exit: 1, output: 'Not opened yet.\n' });
    expect(notes.open).not.toHaveBeenCalled();
  });

  it('says why it has no active note to read', async () => {
    appWindow.snapshot.mockResolvedValue({ status: 'no-window' });
    expect(await run('read')).toEqual(failed(1, 'No note is open'));
    // One may be open in a window that is busy.
    appWindow.snapshot.mockResolvedValue({ status: 'timed-out' });
    expect(await run('read')).toEqual(failed(1, 'did not answer in time'));
  });

  it.each([
    [['list', 'plan'], 'hackdesk search'], [['list', '--all'], 'no option --all'], [['search'], 'hackdesk search <text>'], [['search', 'a', '--limit', '51'], 'from 1 to 50'],
    [['search', 'a', '--limit', 'x'], '--limit'], [['search', 'a', '--limit'], 'needs a value'], [['read', PLAN, OTHER], 'one note at a time'], [['read', '--json=yes'], 'takes no value'],
    [['read', '--json', '--json'], 'once'], [['read', '--constructor'], 'no option --constructor'], [['state', 'x'], 'nothing more'],
  ])('says how to use %j', async (args, text) => {
    expect(await run(...args)).toEqual(failed(2, text));
  });
});

describe('commands', () => {
  it('lists each with its arguments, effect and why it can’t run now', async () => {
    const { output } = await run('commands');
    const lines = Object.fromEntries(output.trimEnd().split('\n').map((line) => [line.split(' ')[0].split('\t')[0], line]));
    expect(lines['open-note']).toBe('open-note --note <uri> [--line <integer>]\tview\tShow a note in a tab, and the cursor at the start of a line.');
    expect(lines['split-pane-right']).toMatch(/^split-pane-right \[--note <uri>\]\tview\t[^\t]+$/);
    expect(lines['close-book']).toMatch(/\tNot now: No book is open\.$/);
    expect(lines['find-in-note']).toContain('Only the user can run it.');
    expect(lines['delete-note']).toContain('left to the user');
    expect(lines['me.journal.add']).toBe('me.journal.add --text <text> [--times <integer>]\tedit\tAdds a line.');
    // One that has no description says what it is called.
    expect(lines['me.journal.show']).toBe('me.journal.show [--note <uri>]\tview\tMark in Journal');
  });

  it('has none that a plugin keeps to itself', async () => {
    expect((await run('commands')).output).not.toContain('hackdesk.pad');
    expect(await run('run', 'hackdesk.pad.read')).toEqual(failed(2, 'no command hackdesk.pad.read'));
    expect(runPluginCommand).not.toHaveBeenCalled();
  });

  it('finds some by all of the words', async () => {
    expect((await run('commands', 'journal', 'LINE')).output).toMatch(/^me\.journal\.add .*\n$/);
    expect(await run('commands', 'nothing like it')).toEqual(failed(1, 'nothing like it'));
  });

  it('says what needs a window', async () => {
    appWindow.listProblems.mockResolvedValue({ status: 'no-window' });
    const { output } = await run('commands');
    expect(output).toMatch(/^toggle-theme.*Not now: No HackDesk window is open\.$/m);
    expect(output).toMatch(/^me\.journal\.add[^\n]*Adds a line\.$/m);
  });
});

describe('run', () => {
  it('runs a command of HackDesk in the window', async () => {
    appWindow.runAction.mockResolvedValue({ status: 'answered', value: { said: 'Done: Split Pane Right.' } });
    expect(await run('run', 'split-pane-right')).toEqual({ exit: 0, output: 'Done: Split Pane Right.\n' });
    await run('run', 'split-pane-right', '--note', OTHER);
    await run('run', 'open-note', `--note=${PLAN}`, '--line', '3');
    // The outline is a view, which the window shows.
    await run('run', 'hackdesk.outline.view');
    expect(appWindow.runAction.mock.calls.map(([input]) => input)).toEqual([
      { commandId: 'split-pane-right', note: null, args: {} },
      { commandId: 'split-pane-right', note: OTHER, args: {} },
      { commandId: 'open-note', note: PLAN, args: { line: 3 } },
      { commandId: 'hackdesk.outline.view', note: null, args: {} },
    ]);
    expect(notes.checkReadable.mock.calls.map(([uri]) => uri)).toEqual([OTHER, PLAN]);
    expect(runPluginCommand).not.toHaveBeenCalled();
  });

  it('switches to a workspace by the id that Settings has for its folder', async () => {
    notes.getVaultSettingsId.mockResolvedValueOnce('settings-1').mockResolvedValueOnce(null);
    await run('run', 'focus-workspace', '--workspace', 'local:v1');
    await run('run', 'focus-workspace', '--workspace', 'hackmd:team:atlas');
    expect(appWindow.runAction.mock.calls.map(([{ args }]) => args)).toEqual([{ workspace: 'local:v1', folder: 'settings-1' }, { workspace: 'hackmd:team:atlas' }]);
    for (const id of ['local:gone', 'atlas']) expect(await run('run', 'focus-workspace', '--workspace', id)).toEqual(failed(2, `no workspace ${id}`));
    expect(appWindow.runAction).toHaveBeenCalledTimes(2);
  });

  it.each([['Added.', 'Added.\n'], [{ count: 2 }, '{"count":2}\n'], [3, '3\n'], [undefined, 'Done: Add to Journal.\n'], [null, 'null\n']])('prints what a plugin’s command gives: %j', async (value, output) => {
    runPluginCommand.mockResolvedValue(value);
    expect(await run('run', 'me.journal.add', '--text', 'Hi', '--times', '2')).toEqual({ exit: 0, output });
    expect(runPluginCommand).toHaveBeenCalledWith('me.journal.add', { text: 'Hi', times: 2 });
  });

  it('shows the note first for a plugin’s command, which works on the active one', async () => {
    const order: string[] = [];
    appWindow.runAction.mockImplementation(async ({ commandId }) => { order.push(commandId); return { status: 'answered', value: { said: '' } }; });
    runPluginCommand.mockImplementation(async (id) => { order.push(id); });
    await run('run', 'me.journal.show', '--note', OTHER);
    expect(order).toEqual(['open-note', 'me.journal.show']);

    appWindow.runAction.mockResolvedValue({ status: 'answered', value: { error: 'It did not open.' } });
    expect(await run('run', 'me.journal.show', '--note', OTHER)).toEqual({ exit: 1, output: 'It did not open.\n' });
    expect(runPluginCommand).toHaveBeenCalledOnce();
  });

  it.each([
    ['delete-note', 'can’t be undone'], ['me.journal.send', 'left to the user'], ['hackdesk.ai.ask', 'left to the user'], ['save-note', 'It saves'], ['rename-note', 'It saves'],
    ['find-in-note', 'Only the user can run find-in-note.'],
  ])('leaves %s to the user', async (id, text) => {
    expect(await run('run', id)).toEqual(failed(1, text));
    expect(appWindow.runAction).not.toHaveBeenCalled();
    expect(runPluginCommand).not.toHaveBeenCalled();
  });

  it('says what the window says went wrong', async () => {
    appWindow.runAction.mockResolvedValueOnce({ status: 'answered', value: { error: 'No book is open.' } }).mockResolvedValueOnce({ status: 'no-window' });
    expect(await run('run', 'close-book')).toEqual({ exit: 1, output: 'No book is open.\n' });
    expect(await run('run', 'close-book')).toEqual(failed(1, 'No HackDesk window is open'));
    runPluginCommand.mockRejectedValue(new Error('The journal is full.'));
    expect(await run('run', 'me.journal.add', '--text', 'Hi')).toEqual({ exit: 1, output: 'The journal is full.\n' });
  });

  it.each([
    [[], 'Give the id'], [['me.other.run'], 'no command me.other.run'], [['open-note'], 'needs --note'], [['toggle-theme', '--note', PLAN], 'takes no arguments'],
    [['split-pane-right', PLAN], '--<name> <value>'], [['me.journal.add'], 'needs the argument text'], [['open-note', '--note', PLAN, '--line', 'x'], 'whole number'],
  ])('says how to run %j', async (args, text) => {
    expect(await run('run', ...args)).toEqual(failed(2, text));
    expect(appWindow.runAction).not.toHaveBeenCalled();
  });
});

describe('help', () => {
  it('has the guide, and more about each command in it', async () => {
    const { exit, output } = await run('help');
    expect(exit).toBe(0);
    expect(await run()).toEqual({ exit, output });
    const named = [...output.matchAll(/^hackdesk (\S+)/gm)].map(([, name]) => name);
    expect(named).toEqual(['state', 'search', 'list', 'read', 'edit', 'write', 'new', 'commands', 'run', 'plugin', 'help']);
    for (const name of named) expect(await run('help', name), name).toMatchObject({ exit: 0, output: expect.stringContaining(`hackdesk ${name}`) as string });
  });

  it('explains one of the commands to run', async () => {
    expect(await run('help', 'me.journal.add')).toEqual({
      exit: 0,
      output: 'hackdesk run me.journal.add --text <text> [--times <integer>]\nAdd to Journal. Adds a line.\n  --text  What to add.\nEffect: edit.\n',
    });
    expect((await run('help', 'close-book')).output).toContain('Not now: No book is open.');
    expect(await run('help', 'nothing')).toEqual(failed(2, 'no command nothing'));
  });
});

describe('plugin', () => {
  it('runs each command about plugins', async () => {
    plugins.list.mockResolvedValue({ plugins: [] } as never);
    plugins.readGuide.mockResolvedValue('# Guide\n');
    expect(await run('plugin', 'list')).toEqual({ exit: 0, output: '{"plugins":[]}\n' });
    expect(await run('plugin', 'docs')).toEqual({ exit: 0, output: '# Guide\n' });
    for (const [action, method] of [['check', 'check'], ['apply', 'apply'], ['on', 'turnOn'], ['off', 'turnOff'], ['remove', 'remove'], ['rollback', 'rollback'], ['logs', 'logs']] as const) {
      plugins[method].mockResolvedValue(`${method} is done.`);
      expect(await run('plugin', action, 'me.daily')).toEqual({ exit: 0, output: `${method} is done.\n` });
      expect(plugins[method]).toHaveBeenCalledWith('me.daily');
    }
    plugins.create.mockResolvedValue('Made it.');
    await run('plugin', 'new', 'me.daily');
    await run('plugin', 'new', 'me.daily', '--with', 'main');
    expect(plugins.create.mock.calls).toEqual([['me.daily', { withMain: false }], ['me.daily', { withMain: true }]]);
    plugins.apply.mockRejectedValue(new Error('ui.tsx:1:2 One "thing".'));
    expect(await run('plugin', 'apply', 'me.daily')).toEqual({ exit: 1, output: 'ui.tsx:1:2 One "thing".\n' });
  });

  it.each([[[], 'hackdesk help plugin'], [['explode'], 'no explode'], [['constructor', 'x'], 'no constructor'], [['apply'], 'the id of one plugin'], [['new', 'me.daily', '--with', 'ui'], '--with main'], [['apply', 'me.daily', '--with', 'main'], '--with main'], [['new', 'me.daily', 'more'], 'the id of one plugin'], [['list', 'x'], 'nothing more']])(
    'says how to use plugin %j', async (args, text) => {
      expect(await run('plugin', ...args)).toEqual(failed(2, text));
    },
  );
});

it('says what to run instead of a command that is gone, or not there', async () => {
  expect(await run('editor')).toEqual(failed(2, 'hackdesk editor is gone. Run: hackdesk state'));
  expect(await run('propose', '--base', 'a.md')).toEqual(failed(2, 'Run: hackdesk edit'));
  for (const name of ['sing', 'constructor']) expect(await run(name)).toEqual(failed(2, `no command ${name}`));
});
