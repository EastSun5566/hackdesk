import { getEventListeners } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import { parsePluginManifest } from '../../../src/core/plugin-manifest';
import type { PluginMainApi } from '../../../src/core/plugin-main-api';
import type { FromPluginThread } from '../shared/plugin-host';
import { createPluginThread } from './plugin-thread';

const ID = 'acme.timer';
const manifest = parsePluginManifest({
  id: ID, version: '1.0.0', api: '1', title: 'Timer', permissions: ['background', 'secrets'],
  contributes: {
    commands: [{ id: `${ID}.start`, title: 'Start' }, { id: `${ID}.other`, title: 'Other' }],
    providers: [{ scheme: 'timers', title: 'Timers' }],
    settings: { minutes: { type: 'number', title: 'Minutes', default: 25, min: 1 }, token: { type: 'secret', title: 'API token' } },
  },
}, { builtIn: false });

async function start(main: (hd: PluginMainApi) => unknown, data = { settings: {}, storage: {} }) {
  const sent: FromPluginThread[] = [];
  const thread = createPluginThread({ id: ID, url: 'file:///main.mjs', manifest, data, path: null }, {
    send: (message) => sent.push(structuredClone(message)),
    importCode: async () => ({ default: main }),
  });
  await thread.start();
  return { ...thread, sent, take: () => sent.splice(0) };
}

describe('the thread of a plugin\'s main.ts', () => {
  it('says that it started, or what is wrong and where', async () => {
    expect((await start(() => undefined)).sent).toEqual([{ type: 'started' }]);
    const failed = await start(async () => {
      const error = new Error('No disk');
      error.stack = 'Error: No disk\n    at file:///home/.hackdesk/plugin-builds/acme.timer/6f1b2c3d-0000-4000-8000-000000000000/main.mjs:3:4';
      throw error;
    });
    expect(failed.sent).toEqual([{
      type: 'failed', error: 'No disk', log: 'file:///home/.hackdesk/plugin-builds/acme.timer/6f1b2c3d-0000-4000-8000-000000000000/main.mjs:3:4 No disk',
    }]);
    expect((await start(null as never)).sent).toEqual([{ type: 'failed', error: 'main.ts must export a default function.', log: expect.any(String) }]);
  });

  it('runs the commands it handles, and says which it does not', async () => {
    let stop!: () => void;
    const { receive, take } = await start((hd) => {
      stop = hd.commands.handle(`${ID}.start`, async (args) => {
        if (args === 'fail') throw new Error('Too late');
        return args === 'function' ? () => undefined : [args];
      });
      expect(() => hd.commands.handle(`${ID}.unknown`, () => undefined)).toThrow('not declared');
    });
    take();
    const run = (request: number, args: unknown, commandId = `${ID}.start`) => receive({ type: 'command', request, commandId, args });
    await run(1, 5);
    await run(2, null, `${ID}.other`);
    expect(take()).toEqual([{ type: 'done', request: 1, handled: true, value: [5] }, { type: 'done', request: 2, handled: false }]);
    await run(3, 'fail');
    expect(take()).toEqual([{ type: 'log', level: 'error', text: 'Too late' }, { type: 'done', request: 3, handled: true, error: 'Too late' }]);
    // What can't be sent is an error, not a command that never ends.
    await run(4, 'function');
    expect(take()).toMatchObject([{ type: 'log', level: 'error' }, { type: 'done', request: 4, handled: true, error: expect.stringContaining('clone') }]);
    stop();
    await run(5, 5);
    expect(take()).toEqual([{ type: 'done', request: 5, handled: false }]);
  });

  it('runs its own command itself, and any other through HackDesk', async () => {
    let hd!: PluginMainApi;
    const { receive, take } = await start((given) => { hd = given; hd.commands.handle(`${ID}.start`, () => 'own'); });
    take();
    expect(await hd.commands.run(`${ID}.start`)).toBe('own');
    const opened = hd.commands.run('hackdesk.search.quick-open', { query: 'a' });
    const failed = hd.commands.run('nothing');
    expect(take()).toEqual([
      { type: 'run-command', request: 1, commandId: 'hackdesk.search.quick-open', args: { query: 'a' } },
      { type: 'run-command', request: 2, commandId: 'nothing', args: undefined },
    ]);
    await receive({ type: 'answer', request: 2, error: 'No HackDesk window is open.' });
    await receive({ type: 'answer', request: 1, value: 7 });
    expect(await opened).toBe(7);
    await expect(failed).rejects.toThrow('No HackDesk window is open.');
    await expect(hd.commands.run('hackdesk.search.quick-open', () => undefined)).rejects.toThrow('clone');
  });

  it('reports what a command says before it is done, and tells it when nobody waits any more', async () => {
    let go!: () => void;
    const { receive, take } = await start((hd) => {
      hd.commands.handle(`${ID}.start`, async (_args, { signal, progress }) => {
        progress('Hel');
        await new Promise<void>((resolve) => { go = resolve; signal.addEventListener('abort', () => resolve()); });
        progress('lo');
        signal.throwIfAborted();
        return 'Hello';
      });
    });
    take();
    const done = receive({ type: 'command', request: 1, commandId: `${ID}.start`, args: null });
    expect(take()).toEqual([{ type: 'progress', request: 1, value: 'Hel' }]);
    go();
    await done;
    expect(take()).toEqual([{ type: 'progress', request: 1, value: 'lo' }, { type: 'done', request: 1, handled: true, value: 'Hello' }]);

    const cancelled = receive({ type: 'command', request: 2, commandId: `${ID}.start`, args: null });
    take();
    await receive({ type: 'cancel', request: 2 });
    await cancelled;
    // It reports nothing more, and that it was cancelled is no error for the log.
    expect(take()).toEqual([{ type: 'done', request: 2, handled: true, error: expect.any(String) }]);
  });

  it('follows a command it runs, its own and any other', async () => {
    let hd!: PluginMainApi;
    const { receive, take } = await start((given) => {
      hd = given;
      hd.commands.handle(`${ID}.start`, (_args, { signal, progress }) => { progress(signal.aborted); });
    });
    take();
    const onProgress = vi.fn();
    await hd.commands.run(`${ID}.start`, undefined, { onProgress });
    expect(onProgress).toHaveBeenLastCalledWith(false);

    const controller = new AbortController();
    const running = hd.commands.run('hackdesk.ai.ask', 1, { signal: controller.signal, onProgress });
    const second = hd.commands.run('hackdesk.ai.ask', 2, { signal: controller.signal });
    const listening = getEventListeners(controller.signal, 'abort').length;
    await receive({ type: 'answer', request: 2, value: 'Done' });
    await expect(second).resolves.toBe('Done');
    // Half of what listened for the two of them.
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(listening / 2);
    await receive({ type: 'progress', request: 1, value: 'Hel' });
    expect(onProgress).toHaveBeenLastCalledWith('Hel');
    take();
    controller.abort(new Error('Enough'));
    await expect(running).rejects.toThrow('Enough');
    expect(take()).toEqual([{ type: 'cancel', request: 1 }]);
    await receive({ type: 'progress', request: 1, value: 'lo' });
    expect(onProgress).toHaveBeenCalledTimes(2);
    await expect(hd.commands.run('hackdesk.ai.ask', 1, { signal: controller.signal })).rejects.toThrow('Enough');
    expect(take()).toEqual([]);
  });

  it('asks HackDesk for a secret each time, and only for one it declares', async () => {
    let hd!: PluginMainApi;
    const { receive, take } = await start((given) => { hd = given; });
    take();
    const [first, second, locked] = [hd.secrets.get('token'), hd.secrets.get('token'), hd.secrets.get('token')];
    await vi.waitFor(() => expect(take()).toEqual([1, 2, 3].map((request) => ({ type: 'get-secret', request, name: 'token' }))));
    await receive({ type: 'answer', request: 1, value: 'abc' });
    await receive({ type: 'answer', request: 2, value: null });
    await receive({ type: 'answer', request: 3, error: 'Could not unlock token.' });
    expect([await first, await second]).toEqual(['abc', null]);
    await expect(locked).rejects.toThrow('Could not unlock token.');
    for (const name of ['minutes', 'password', 'toString']) await expect(hd.secrets.get(name), name).rejects.toThrow(`${name} is not a secret in ${ID}'s plugin.json.`);
    expect(() => hd.settings.get('token')).toThrow('token is a secret.');
    expect(take()).toEqual([]);
  });

  it('reads its settings and what it stored at once, and hears of changes', async () => {
    let hd!: PluginMainApi;
    const { receive, take } = await start((given) => { hd = given; }, { settings: { minutes: 10 }, storage: { end: 1 } });
    take();
    const heard = vi.fn();
    hd.settings.onDidChange(heard);
    expect([hd.settings.get('minutes'), hd.storage.get('end')]).toEqual([10, 1]);
    expect(() => hd.settings.get('hours')).toThrow('hours is not a setting');
    await receive({ type: 'data', change: { id: ID, kind: 'settings', key: 'minutes', value: undefined } });
    expect(hd.settings.get('minutes')).toBe(25);
    expect(heard).toHaveBeenCalledOnce();

    const stored = hd.storage.set('end', 2);
    expect(hd.storage.get('end')).toBe(2);
    expect(take()).toEqual([{ type: 'set-data', request: 1, update: { id: ID, kind: 'storage', key: 'end', value: 2 } }]);
    await receive({ type: 'answer', request: 1, value: { value: 1, error: 'A plugin can store 1 MB at most.' } });
    await expect(stored).rejects.toThrow('1 MB');
    expect(hd.storage.get('end')).toBe(1);

    hd.storage.onDidChange(() => { throw new Error('In a listener'); });
    await receive({ type: 'data', change: { id: ID, kind: 'storage', key: 'end', value: 3 } });
    expect(take()).toEqual([{ type: 'log', level: 'error', text: 'In a listener' }]);
  });

  it('cleans up before it stops, the last thing first, and answers pings', async () => {
    const order: string[] = [];
    const { receive, take } = await start((hd) => {
      hd.onStop(() => { order.push('first'); });
      hd.onStop(() => { throw new Error('Stuck'); });
      hd.onStop(async () => { await Promise.resolve(); order.push('last'); });
      hd.ui.notify('Hi', { description: 'there' });
    });
    expect(take()).toEqual([{ type: 'notify', message: 'Hi', description: 'there' }, { type: 'started' }]);
    await receive({ type: 'ping' });
    await receive({ type: 'stop' });
    expect(order).toEqual(['last', 'first']);
    expect(take()).toEqual([{ type: 'pong' }, { type: 'log', level: 'error', text: 'Stuck' }, { type: 'stopped' }]);
  });

  it('hears of notes being saved while it wants to, and says what to change', async () => {
    const stops: (() => void)[] = [];
    const saved: unknown[] = [];
    const { receive, take } = await start((hd) => {
      stops.push(hd.documents.onWillSave(async (note) => ({ from: note.text.length, insert: '!' })));
      stops.push(hd.documents.onWillSave(() => undefined), hd.documents.onWillSave(() => [{ from: 0, to: 1 }]));
      hd.documents.onDidSave((note) => { saved.push(note); });
    });
    const note = { uri: 'hackmd://note/1', title: 'Note', text: 'Text' };
    expect(take().slice(-2)).toEqual([{ type: 'listen', events: ['will-save', 'did-save'] }, { type: 'started' }]);
    await receive({ type: 'note-event', request: 1, event: 'will-save', note });
    expect(take()).toEqual([{ type: 'done', request: 1, handled: true, value: [{ from: 4, to: 4, insert: '!' }, { from: 0, to: 1 }] }]);
    expect(saved).toEqual([]);
    await receive({ type: 'note-event', request: 2, event: 'did-save', note });
    expect(take()).toEqual([{ type: 'done', request: 2, handled: true, value: [] }]);
    expect(saved).toEqual([note]);
    for (const stop of stops) { stop(); stop(); }
    expect(take().at(-1)).toEqual({ type: 'listen', events: ['did-save'] });
  });

  it('logs what goes wrong with a note, and lets its other listeners hear of it', async () => {
    const heard = vi.fn();
    const { receive, take } = await start((hd) => {
      hd.documents.onWillSave(() => { throw new Error('No date'); });
      hd.documents.onWillSave(() => 'a new text' as never);
      hd.documents.onWillSave(heard);
    });
    take();
    await receive({ type: 'note-event', request: 1, event: 'will-save', note: { uri: 'hackmd://note/1', title: 'Note', text: 'Text' } });
    expect(take()).toMatchObject([
      { type: 'log', level: 'error', text: expect.stringContaining('No date') },
      { type: 'log', level: 'error', text: expect.stringContaining('An edit looks like') },
      { type: 'done', request: 1, error: 'No date' },
    ]);
    expect(heard).toHaveBeenCalledOnce();
  });

  it('opens a note and edits it, as it was each time', async () => {
    let hd!: PluginMainApi;
    const { receive, take } = await start((given) => { hd = given; });
    take();
    const first = { title: 'Note', text: 'Text', unsaved: { id: 'a', version: 1 } };
    const second = { title: 'Note', text: 'Text!', unsaved: { id: 'a', version: 2 } };
    const opening = hd.documents.open('hackmd://note/1');
    expect(take()).toEqual([{ type: 'open-note', request: 1, uri: 'hackmd://note/1' }]);
    await receive({ type: 'answer', request: 1, value: first });
    const note = await opening;
    expect(note).toMatchObject({ uri: 'hackmd://note/1', title: 'Note', text: 'Text' });

    await expect(note.edit({ from: 9 })).rejects.toThrow('outside the note');
    expect(take()).toEqual([]);
    const editing = note.edit({ from: 4, insert: '!' });
    expect(take()).toEqual([{ type: 'edit-note', request: 2, uri: 'hackmd://note/1', opened: first, edits: [{ from: 4, to: 4, insert: '!' }] }]);
    await receive({ type: 'answer', request: 2, value: second });
    const edited = await editing;
    expect([note.text, edited.text]).toEqual(['Text', 'Text!']);
    void edited.edit([]);
    expect(take()).toEqual([{ type: 'edit-note', request: 3, uri: 'hackmd://note/1', opened: second, edits: [] }]);
  });

  it('gives the notes of a provider that plugin.json declares', async () => {
    const provider = {
      notes: { a: 'Text' } as Record<string, string>,
      list: () => ({ notes: [] }),
      read(id: string) { return Promise.resolve(this.notes[id] ? { title: id, text: this.notes[id] } : null); },
      write: () => { throw new Error('Disk full'); },
    };
    const { receive, take } = await start((hd) => {
      expect(() => hd.providers.register('gist', provider)).toThrow("gist is not a provider in acme.timer's plugin.json.");
      expect(() => hd.providers.register('timers', { ...provider, write: undefined as never })).toThrow('The provider of timers needs write.');
      hd.providers.register('timers', provider);
    });
    expect(take()).toEqual([{ type: 'provides', scheme: 'timers', methods: ['list', 'read', 'write'] }, { type: 'started' }]);
    const ask = async (request: number, method: 'read' | 'write' | 'create', ...args: unknown[]) => {
      await receive({ type: 'provider', request, scheme: 'timers', method, args });
      return take();
    };
    expect(await ask(1, 'read', 'a')).toEqual([{ type: 'done', request: 1, handled: true, value: { title: 'a', text: 'Text' } }]);
    expect(await ask(2, 'read', 'b')).toEqual([{ type: 'done', request: 2, handled: true, value: null }]);
    expect(await ask(3, 'write', 'a', {})).toEqual([{ type: 'log', level: 'error', text: expect.stringContaining('Disk full') }, { type: 'done', request: 3, handled: true, error: 'Disk full' }]);
    expect((await ask(4, 'create', {})).at(-1)).toMatchObject({ request: 4, error: 'acme.timer has no create for timers.' });
  });

  it('says when the plugin did not register what it declares', async () => {
    const { receive, take } = await start(() => undefined);
    take();
    await receive({ type: 'provider', request: 1, scheme: 'timers', method: 'list', args: [] });
    expect(take().at(-1)).toMatchObject({ request: 1, error: 'acme.timer did not register timers as it started.' });
  });
});
