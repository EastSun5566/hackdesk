import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CommandRun } from '../../../../src/core/plugin-api';
import type { NoteOpener } from '../../../../src/core/documents/open-notes';
import { parsePluginManifest } from '../../../../src/core/plugin-manifest';
import type { PluginData, RunningPlugin } from '../../../../src/lib/user-plugins';
import type { FromPluginHost, FromPluginThread, ToPluginHost } from '../../shared/plugin-host';
import { createPluginHost } from './plugin-host';

const plugin = (id: string, build = '1', { startup = true, hasMain = true, schemes = [] as string[], shell = false } = {}): RunningPlugin => ({
  id, build, codeUrl: null, styleUrl: null, packages: [], hasMain,
  manifest: parsePluginManifest({
    id, version: '1.0.0', api: '1', title: id, permissions: shell ? ['background', 'shell'] : ['background'], activation: startup ? ['startup'] : [],
    contributes: { commands: [{ id: `${id}.run`, title: 'Run' }], providers: schemes.map((scheme) => ({ scheme, title: scheme })) },
  }, { builtIn: false }),
});

/** A host whose threads do what a test tells them to. */
function createProcess() {
  const listeners: { message?: (message: FromPluginHost) => void; exit?: (code: number) => void } = {};
  const received: ToPluginHost[] = [];
  return {
    received,
    postMessage: (message: ToPluginHost) => { received.push(message); },
    kill: vi.fn(() => true),
    on: (event: 'message' | 'exit', listener: never) => { listeners[event] = listener; },
    crash: (code = 6) => listeners.exit!(code),
    say: (key: number, message: FromPluginThread) => listeners.message!({ key, message }),
    end: (key: number, ended: string | null = null) => listeners.message!({ key, ended }),
    started: () => received.flatMap((message) => ('start' in message ? [[message.key, message.start.id, message.start.url]] : [])),
    take: () => received.splice(0),
  };
}

let processes: ReturnType<typeof createProcess>[];
let data: Record<string, PluginData>;
const readPath = vi.fn(async () => '/opt/homebrew/bin:/usr/bin');
const setData = vi.fn(async ({ value }: { value: unknown }) => ({ value }));
const getSecret = vi.fn(async (id: string, name: string): Promise<string | null> => `${id} ${name}`);
const notify = vi.fn();
const runInWindow = vi.fn(async (commandId: string): Promise<unknown> => `window ran ${commandId}`);
const runBuiltIn = vi.fn(async (_commandId: string, _args: unknown, _run?: unknown): Promise<{ handled: boolean; value?: unknown } | null> => null);
const addToLog = vi.fn();
const onDidChange = vi.fn();
const onDidChangeProviders = vi.fn();
const opener = { open: vi.fn<NoteOpener['open']>(), edit: vi.fn<NoteOpener['edit']>() };
const settle = () => vi.advanceTimersByTimeAsync(0);

const create = () => createPluginHost({
  fork: () => { const made = createProcess(); processes.push(made); return made as never; },
  getMainPath: ({ id, build }) => `/builds/${id}/${build}/main.mjs`,
  readData: async () => data,
  readPath, setData, getSecret, notify, getNoteOpener: () => opener, runInWindow, runBuiltIn, addToLog, onDidChange, onDidChangeProviders, log: () => undefined,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  processes = [];
  data = {};
});
afterEach(() => vi.useRealTimers());

describe('the plugin host', () => {
  it('gives a plugin that runs other programs the PATH of a terminal, and looks for it only then', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    expect(processes[0].received[0]).toMatchObject({ start: { id: 'acme.timer', path: null } });
    expect(readPath).not.toHaveBeenCalled();
    host.run([plugin('acme.timer'), plugin('acme.git', '1', { shell: true })]);
    await settle();
    expect(processes[0].received.at(-1)).toMatchObject({ start: { id: 'acme.git', path: '/opt/homebrew/bin:/usr/bin' } });
  });

  it('has no process until a plugin has a main.ts to run, and none after the last one is off', async () => {
    const host = create();
    host.run([plugin('acme.window', '1', { hasMain: false }), plugin('acme.lazy', '1', { startup: false })]);
    await settle();
    expect(processes).toHaveLength(0);

    data = { 'acme.timer': { settings: { a: 1 }, storage: {} } };
    host.run([plugin('acme.timer'), plugin('acme.other')]);
    await settle();
    expect(processes).toHaveLength(1);
    const [child] = processes;
    expect(child.received[0]).toMatchObject({ start: { id: 'acme.timer', url: expect.stringMatching(/^file:.*acme\.timer\/1\/main\.mjs$/), data: { settings: { a: 1 } } } });
    expect(child.started().map(([, id]) => id)).toEqual(['acme.timer', 'acme.other']);
    // The same builds keep running.
    host.run([plugin('acme.timer'), plugin('acme.other')]);
    await settle();
    expect(child.received).toHaveLength(2);

    host.run([plugin('acme.other')]);
    child.take();
    child.say(1, { type: 'stopped' });
    child.end(1);
    expect(child.kill).not.toHaveBeenCalled();
    host.run([]);
    child.end(2);
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it('starts a plugin for its command, once, and passes on what the command gives', async () => {
    const host = create();
    host.run([plugin('acme.timer', '1', { startup: false })]);
    const first = host.runCommand('acme.timer.run', 1);
    const second = host.runCommand('acme.timer.run', 2);
    await settle();
    const [child] = processes;
    expect(child.take()).toHaveLength(1);
    child.say(1, { type: 'started' });
    await settle();
    expect(child.take()).toEqual([
      { key: 1, message: { type: 'command', request: 1, commandId: 'acme.timer.run', args: 1 } },
      { key: 1, message: { type: 'command', request: 2, commandId: 'acme.timer.run', args: 2 } },
    ]);
    child.say(1, { type: 'done', request: 2, handled: true, value: 'two' });
    child.say(1, { type: 'done', request: 1, handled: true, error: 'No one' });
    expect(await second).toBe('two');
    await expect(first).rejects.toThrow('No one');
    const third = host.runCommand('acme.timer.run', 3);
    await settle();
    child.say(1, { type: 'done', request: 3, handled: false });
    await expect(third).rejects.toThrow('No plugin handles acme.timer.run.');
    await expect(host.runCommand('acme.gone.run', 3)).rejects.toThrow('No plugin handles acme.gone.run.');
  });

  it('passes on what a command reports, and tells it when nobody waits any more', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    const [child] = processes;
    const controller = new AbortController();
    const progress = vi.fn();
    const running = host.runCommand('acme.timer.run', 1, { signal: controller.signal, progress });
    child.say(1, { type: 'started' });
    await settle();
    child.take();
    child.say(1, { type: 'progress', request: 1, value: 'Hel' });
    expect(progress).toHaveBeenCalledExactlyOnceWith('Hel');
    controller.abort();
    expect(child.take()).toEqual([{ key: 1, message: { type: 'cancel', request: 1 } }]);
    child.say(1, { type: 'done', request: 1, handled: true, error: 'Cancelled' });
    await expect(running).rejects.toThrow('Cancelled');
    child.say(1, { type: 'progress', request: 1, value: 'lo' });
    expect(progress).toHaveBeenCalledOnce();
    await expect(host.runCommand('acme.timer.run', 1, { signal: controller.signal, progress })).rejects.toThrow('aborted');
    expect(child.take()).toEqual([]);
  });

  it('follows a command that a main.ts runs, until that one cancels it or is turned off', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    const [child] = processes;
    child.take();
    const follows: CommandRun[] = [];
    runBuiltIn.mockImplementation((_commandId, _args, follow) => {
      follows.push(follow as CommandRun);
      return new Promise(() => undefined);
    });
    for (const request of [1, 2]) child.say(1, { type: 'run-command', request, commandId: 'hackdesk.slow.ask', args: 1 });
    follows[0].progress('Hel');
    expect(child.take()).toEqual([{ key: 1, message: { type: 'progress', request: 1, value: 'Hel' } }]);
    child.say(1, { type: 'cancel', request: 1 });
    expect(follows.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    follows[0].progress('lo');
    expect(child.take()).toEqual([]);
    child.end(1);
    expect(follows[1].signal.aborted).toBe(true);
    runBuiltIn.mockReset().mockResolvedValue(null);
  });

  it('runs a command of a built-in plugin\'s main.ts without a process, for whoever asks', async () => {
    const host = create();
    const follow = { signal: new AbortController().signal, progress: () => undefined };
    runBuiltIn.mockResolvedValue({ handled: true, value: 'built in' });
    await expect(host.runCommand('hackdesk.slow.ask', 'a', follow)).resolves.toBe('built in');
    expect(runBuiltIn).toHaveBeenLastCalledWith('hackdesk.slow.ask', 'a', follow);
    await expect(host.runAnywhere('hackdesk.slow.ask', 'b')).resolves.toBe('built in');
    expect(processes).toHaveLength(0);
    expect(runInWindow).not.toHaveBeenCalled();
    runBuiltIn.mockReset().mockResolvedValue(null);
  });

  it('runs no command for a main.ts that a built-in plugin keeps to itself', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    const [child] = processes;
    child.say(1, { type: 'started' });
    child.take();
    child.say(1, { type: 'run-command', request: 1, commandId: 'hackdesk.dictation.record', args: {} });
    await settle();
    expect(child.take()).toEqual([{ key: 1, message: { type: 'answer', request: 1, error: 'Only hackdesk.dictation itself can run hackdesk.dictation.record.' } }]);
    expect(runBuiltIn).not.toHaveBeenCalled();
  });

  it('runs what a main.ts asks for: another plugin\'s command, one of a window, or an error', async () => {
    const host = create();
    host.run([plugin('acme.timer'), plugin('acme.other')]);
    await settle();
    const [child] = processes;
    child.say(1, { type: 'started' });
    child.say(2, { type: 'started' });
    child.take();
    child.say(1, { type: 'run-command', request: 1, commandId: 'hackdesk.search.quick-open', args: undefined });
    child.say(1, { type: 'run-command', request: 2, commandId: 'acme.other.run', args: 'x' });
    // It has no handler of its own, so its window may.
    child.say(1, { type: 'run-command', request: 3, commandId: 'acme.timer.run', args: undefined });
    await settle();
    expect(child.take()).toEqual(expect.arrayContaining([
      { key: 1, message: { type: 'answer', request: 1, value: 'window ran hackdesk.search.quick-open' } },
      { key: 1, message: { type: 'answer', request: 3, value: 'window ran acme.timer.run' } },
      { key: 2, message: { type: 'command', request: 1, commandId: 'acme.other.run', args: 'x' } },
    ]));
    child.say(2, { type: 'done', request: 1, handled: false });
    await settle();
    expect(child.take()).toEqual([{ key: 1, message: { type: 'answer', request: 2, value: 'window ran acme.other.run' } }]);
    runInWindow.mockRejectedValueOnce(new Error('No HackDesk window is open.'));
    child.say(1, { type: 'run-command', request: 4, commandId: 'hackdesk.search.quick-open', args: undefined });
    await settle();
    expect(child.take()).toEqual([{ key: 1, message: { type: 'answer', request: 4, error: 'No HackDesk window is open.' } }]);
  });

  it('keeps what a plugin stores as its own, and tells it of every change, also while it starts', async () => {
    const host = create();
    let read!: (all: typeof data) => void;
    const reading = createPluginHost({
      fork: () => { const made = createProcess(); processes.push(made); return made as never; },
      getMainPath: () => '/main.mjs', readData: () => new Promise((resolve) => { read = resolve; }),
      readPath, setData, getSecret, notify, getNoteOpener: () => opener, runInWindow, runBuiltIn, addToLog, onDidChange, onDidChangeProviders, log: () => undefined,
    });
    reading.run([plugin('acme.timer')]);
    await settle();
    const change = { id: 'acme.timer', kind: 'storage', key: 'a', value: 1 } as const;
    reading.receiveData(change);
    read({});
    await settle();
    expect(processes[0].take()).toMatchObject([{ start: { id: 'acme.timer' } }, { key: 1, message: { type: 'data', change } }]);
    reading.receiveData({ id: 'acme.other' });
    expect(processes[0].take()).toEqual([]);

    host.run([plugin('acme.timer')]);
    await settle();
    processes[1].take();
    processes[1].say(1, { type: 'set-data', request: 1, update: { id: 'acme.other', kind: 'storage', key: 'a', value: 2 } });
    await settle();
    expect(setData).toHaveBeenCalledWith({ id: 'acme.timer', kind: 'storage', key: 'a', value: 2 });
    expect(processes[1].take()).toEqual([{ key: 1, message: { type: 'answer', request: 1, value: { value: 2 } } }]);
    processes[1].say(1, { type: 'get-secret', request: 2, name: 'token' });
    getSecret.mockRejectedValueOnce(new Error('Could not unlock key.'));
    processes[1].say(1, { type: 'get-secret', request: 3, name: 'key' });
    await settle();
    expect(processes[1].take()).toEqual([
      { key: 1, message: { type: 'answer', request: 2, value: 'acme.timer token' } },
      { key: 1, message: { type: 'answer', request: 3, error: 'Could not unlock key.' } },
    ]);
    processes[1].say(1, { type: 'notify', message: 'Hi', description: 'there' });
    expect(notify).toHaveBeenCalledWith('Hi', 'there');
  });

  it('starts a new build once the old one has ended, which it must within 2 seconds', async () => {
    const host = create();
    host.run([plugin('acme.timer', '1', { startup: false }), plugin('acme.lazy', '1', { startup: false })]);
    void host.start('acme.timer');
    await settle();
    const [child] = processes;
    child.say(1, { type: 'started' });
    child.take();
    const waiting = host.runCommand('acme.timer.run', 1);
    await settle();
    child.take();
    host.run([plugin('acme.timer', '2', { startup: false }), plugin('acme.lazy', '2', { startup: false })]);
    await settle();
    expect(child.take()).toEqual([{ key: 1, message: { type: 'stop' } }]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(child.take()).toEqual([{ key: 1, end: true }]);
    child.end(1);
    await expect(waiting).rejects.toThrow('acme.timer was turned off or reloaded.');
    await settle();
    // The one that never ran still waits for its command.
    expect(child.started()).toEqual([[2, 'acme.timer', expect.stringContaining('/2/')]]);
    expect(host.getProblem('acme.timer')).toBeNull();
  });

  it('says why a plugin could not start or stopped, and tries again for the next command', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    const [child] = processes;
    const started = host.start('acme.timer');
    child.say(1, { type: 'failed', error: 'No disk', log: 'main.mjs:1:2 No disk' });
    child.end(1);
    expect(await started).toEqual({ problem: 'No disk' });
    expect(await host.start('acme.timer')).toEqual({ problem: 'No disk' });
    expect(host.getProblem('acme.timer')).toBe('No disk');
    expect(addToLog).toHaveBeenCalledExactlyOnceWith({ id: 'acme.timer', level: 'error', text: 'main.mjs:1:2 No disk', failedBuild: '1' });
    expect(onDidChange).toHaveBeenCalledOnce();

    void host.runCommand('acme.timer.run', 1).catch(() => undefined);
    await settle();
    expect(host.getProblem('acme.timer')).toBeNull();
    const next = processes[1];
    next.say(2, { type: 'started' });
    expect(await host.start('acme.timer')).toEqual({ problem: null });
    next.end(2, 'It stopped answering.');
    expect(host.getProblem('acme.timer')).toBe('It stopped answering.');
    expect(addToLog).toHaveBeenLastCalledWith({ id: 'acme.timer', level: 'error', text: 'It stopped answering.' });
    host.run([]);
    expect(host.getProblem('acme.timer')).toBeNull();
    expect(await host.start('acme.timer')).toBeNull();
  });

  it('ends a plugin that does not get to the end of its start, and tells who waits for it', async () => {
    const host = create();
    host.run([plugin('acme.timer'), plugin('acme.other')]);
    await settle();
    const [child] = processes;
    child.say(2, { type: 'started' });
    const waiting = host.runCommand('acme.timer.run', 1);
    void waiting.catch(() => undefined);
    child.take();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(child.take()).toEqual([{ key: 1, end: true }]);
    await expect(waiting).rejects.toThrow('It did not start within 30 seconds.');
    child.end(1);
    expect([host.getProblem('acme.timer'), host.getProblem('acme.other')]).toEqual(['It did not start within 30 seconds.', null]);
  });

  it('reports a failed start once, even if its thread takes long to end', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    processes[0].say(1, { type: 'failed', error: 'No disk', log: 'No disk' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(host.getProblem('acme.timer')).toBe('No disk');
    expect(addToLog).toHaveBeenCalledOnce();
  });

  it('starts every plugin again after a crash, but not twice within a minute', async () => {
    const host = create();
    host.run([plugin('acme.timer'), plugin('acme.other')]);
    await settle();
    processes[0].say(1, { type: 'started' });
    const waiting = host.runCommand('acme.timer.run', 1);
    await settle();
    processes[0].crash();
    await expect(waiting).rejects.toThrow('The background of the plugins stopped.');
    await settle();
    expect(processes[1].started().map(([, id]) => id)).toEqual(['acme.timer', 'acme.other']);
    expect(onDidChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(61_000);
    processes[1].crash();
    await settle();
    expect(processes).toHaveLength(3);
    processes[2].crash();
    await settle();
    expect(processes).toHaveLength(3);
    expect(host.getProblem('acme.timer')).toContain('The background of the plugins stopped.');
    expect(host.getProblem('acme.other')).toContain('too much memory');
  });

  it('ends with HackDesk, and starts nothing then', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    host.dispose();
    expect(processes[0].kill).toHaveBeenCalledOnce();
    processes[0].crash(0);
    await settle();
    expect(processes).toHaveLength(1);
  });

  it('finds the plugins that want to hear of a note, and passes on what they say', async () => {
    const host = create();
    host.run([plugin('acme.a'), plugin('acme.b'), plugin('acme.c')]);
    await settle();
    const [child] = processes;
    child.say(2, { type: 'listen', events: ['will-save'] });
    child.say(1, { type: 'listen', events: ['will-save', 'did-save'] });
    expect(host.listenersOf('did-save').map(({ pluginId }) => pluginId)).toEqual(['acme.a']);
    const [a, b] = host.listenersOf('will-save');
    expect([a.pluginId, a.key, b.pluginId, b.key]).toEqual(['acme.a', 1, 'acme.b', 2]);

    child.take();
    const note = { uri: 'hackmd://note/1', title: 'Note', text: 'Text' };
    const told = a.tell(note);
    const [sent] = child.take();
    expect(sent).toEqual({ key: 1, message: { type: 'note-event', request: expect.any(Number), event: 'will-save', note } });
    child.say(1, { type: 'done', request: (sent as { message: { request: number } }).message.request, handled: true, value: ['edits'] });
    expect(await told).toEqual(['edits']);
    // One that is turned off meanwhile answers nothing more.
    const never = b.tell(note);
    host.run([plugin('acme.a'), plugin('acme.c')]);
    expect(host.listenersOf('will-save').map(({ pluginId }) => pluginId)).toEqual(['acme.a']);
    child.end(2);
    await expect(never).rejects.toThrow('acme.b was turned off or reloaded.');

    a.stopListening('Too slow.');
    expect(host.listenersOf('will-save')).toEqual([]);
    expect(host.listenersOf('did-save')).toHaveLength(1);
    // Also when it starts to listen to something else.
    child.say(1, { type: 'listen', events: ['will-save', 'did-save'] });
    expect(host.listenersOf('will-save').map(({ pluginId }) => pluginId)).not.toContain('acme.a');
    expect(host.getProblem('acme.a')).toBe('Too slow.');
    // It runs on, and starts afresh when it is reloaded.
    host.run([plugin('acme.a', '2'), plugin('acme.c')]);
    child.end(1);
    await settle();
    child.say(4, { type: 'listen', events: ['will-save'] });
    expect(host.getProblem('acme.a')).toBeNull();
    expect(host.listenersOf('will-save')).toHaveLength(1);
  });

  it('opens and edits notes for a plugin, in its name', async () => {
    const host = create();
    host.run([plugin('acme.timer')]);
    await settle();
    const [child] = processes;
    child.take();
    const opened = { title: 'Note', text: 'Text', unsaved: null };
    opener.open.mockResolvedValue(opened);
    opener.edit.mockRejectedValue(new Error('The note has changed.'));
    child.say(1, { type: 'open-note', request: 1, uri: 'hackmd://note/1' });
    child.say(1, { type: 'edit-note', request: 2, uri: 'hackmd://note/1', opened, edits: [{ from: 0, to: 4 }] });
    await settle();
    expect(child.take()).toEqual([
      { key: 1, message: { type: 'answer', request: 1, value: opened } },
      { key: 1, message: { type: 'answer', request: 2, error: 'The note has changed.' } },
    ]);
    expect(opener.edit).toHaveBeenCalledExactlyOnceWith('hackmd://note/1', opened, [{ from: 0, to: 4 }], 'acme.timer');
  });

  describe('with a plugin that has notes', () => {
    const A = { provider: 'gist', workspace: null, id: 'a' };
    const gists = (build = '1') => plugin('acme.gists', build, { startup: false, schemes: ['gist'] });
    const requestOf = (sent: ToPluginHost) => (sent as { message: { request: number } }).message.request;

    it('starts it for the first note that is asked for, and gives what it answers', async () => {
      const host = create();
      host.run([gists()]);
      await settle();
      expect(processes).toHaveLength(0);
      expect(host.getProvider('other')).toBeUndefined();
      const read = host.getProvider('gist')!.read(A);
      await settle();
      const [child] = processes;
      child.say(1, { type: 'started' });
      child.take();
      await settle();
      const [sent] = child.take();
      expect(sent).toEqual({ key: 1, message: { type: 'provider', request: expect.any(Number), scheme: 'gist', method: 'read', args: ['a'] } });
      child.say(1, { type: 'done', request: requestOf(sent), handled: true, value: { title: 'Plan', text: 'Text' } });
      expect(await read).toEqual({ title: 'Plan', content: 'Text' });
    });

    it('tells what the notes of each plugin have, once it has started', async () => {
      const host = create();
      const box = plugin('acme.box', '1', { startup: false, schemes: ['box'] });
      const list = (gist: string[] | null) => [{ scheme: 'gist', title: 'gist', features: gist }, { scheme: 'box', title: 'box', features: null }];
      host.run([gists(), box]);
      expect(onDidChangeProviders).toHaveBeenLastCalledWith(list(null));
      void host.getProvider('gist')!.read(A).catch(() => undefined);
      await settle();
      const [child] = processes;
      // Only of its own scheme.
      child.say(1, { type: 'provides', scheme: 'box', methods: ['list', 'read', 'write', 'create'] });
      child.say(1, { type: 'provides', scheme: 'gist', methods: ['list', 'read', 'write', 'delete'] });
      expect(onDidChangeProviders).toHaveBeenCalledTimes(2);
      expect(onDidChangeProviders).toHaveBeenLastCalledWith(list(['deleteNotes']));
      expect(host.listProviders()).toEqual(list(['deleteNotes']));

      // The same builds again change nothing, and a new one has yet to start.
      host.run([gists(), box]);
      expect(onDidChangeProviders).toHaveBeenCalledTimes(2);
      host.run([gists('2'), box]);
      expect(onDidChangeProviders).toHaveBeenLastCalledWith(list(null));
      host.run([]);
      expect(onDidChangeProviders).toHaveBeenLastCalledWith([]);
    });

    it('waits 30 seconds for an answer, and gives none once the plugin is off', async () => {
      const host = create();
      host.run([gists()]);
      const provider = host.getProvider('gist')!;
      const read = provider.read(A);
      const late = expect(read).rejects.toThrow('acme.gists did not answer within 30 seconds.');
      await settle();
      const [child] = processes;
      child.say(1, { type: 'started' });
      await vi.advanceTimersByTimeAsync(29_999);
      const request = requestOf(child.received.at(-1)!);
      await vi.advanceTimersByTimeAsync(1);
      await late;
      // An answer that comes after all is for no one.
      child.say(1, { type: 'done', request, handled: true, value: null });

      const cut = expect(provider.read(A)).rejects.toThrow('acme.gists was turned off or reloaded.');
      await settle();
      host.run([]);
      child.end(1);
      await cut;
      expect(host.getProvider('gist')).toBeUndefined();
      await expect(provider.read(A)).rejects.toThrow('acme.gists was turned off or reloaded.');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('takes the first of two plugins with one scheme, and says so of the other until it is alone', async () => {
      const host = create();
      const other = plugin('acme.other', '1', { schemes: ['gist'] });
      host.run([gists(), other]);
      await settle();
      expect([host.getProblem('acme.gists'), host.getProblem('acme.other')]).toEqual([null, 'acme.gists already has the notes at gist://.']);
      const [child] = processes;
      child.say(1, { type: 'started' });
      expect(await host.start('acme.other')).toEqual({ problem: 'acme.gists already has the notes at gist://.' });
      const read = expect(host.getProvider('gist')!.read(A)).rejects.toThrow('turned off');
      await settle();
      expect(child.started().map(([, id]) => id)).toEqual(['acme.other', 'acme.gists']);
      host.run([other]);
      child.end(2);
      await read;
      expect(host.getProblem('acme.other')).toBeNull();
      void host.getProvider('gist')!.read(A).catch(() => undefined);
      await settle();
      expect(child.received.at(-1)).toMatchObject({ key: 1, message: { type: 'provider' } });
    });
  });
});
