import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SavedText } from '../../../../src/core/documents/unsaved-notes';
import type { TextEdit } from '../../../../src/core/plugin-api';
import type { NoteEventListener } from './plugin-host';
import { createSaveEvents } from './save-events';

const KEY = JSON.stringify(['personal', 'note:personal:1']);
const REQUEST = { key: KEY, target: { kind: 'hackmd', note: { id: '1', teamPath: null } } } as const;
const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => { setTimeout(resolve, ms, value); });

const createListener = (key: number, pluginId: string, tell: NoteEventListener['tell'] = async () => []) => ({
  key, pluginId, tell: vi.fn(tell), log: vi.fn(), stopListening: vi.fn(),
});

/** A note, and the plugins that hear of it. */
function setup(...listeners: ReturnType<typeof createListener>[]) {
  let text = 'Text';
  const listenersOf = vi.fn(() => listeners.filter(({ stopListening }) => stopListening.mock.calls.length === 0));
  const locateNote = vi.fn(async (noteId: string) => (noteId === 'local-1' ? { vaultId: 'v', relativePath: 'Plans/A b.md' } : null));
  const look = () => ({ title: 'Note', text, edit: (edits: TextEdit[], origin: string) => { text += edits.map(({ insert }) => `${insert} by ${origin}`).join(); } });
  const events = createSaveEvents({ listenersOf, locateNote });
  return { events, listenersOf, locateNote, look, read: () => text, save: (request: Parameters<typeof events.willSave>[0] = REQUEST) => events.willSave(request, look) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('before a note is saved', () => {
  it('lets each plugin change it, after the one before', async () => {
    const a = createListener(1, 'acme.a', async () => [{ from: 4, insert: ' A' }]);
    const b = createListener(2, 'acme.b', async () => [{ from: 4, insert: ' B' }]);
    const { read, save } = setup(a, b);
    await save();
    expect(a.tell).toHaveBeenCalledExactlyOnceWith({ uri: 'hackmd://note/1', title: 'Note', text: 'Text' });
    expect(b.tell).toHaveBeenCalledExactlyOnceWith({ uri: 'hackmd://note/1', title: 'Note', text: 'Text A by acme.a' });
    expect(read()).toBe('Text A by acme.a B by acme.b');
  });

  it('names each kind of note as the rest of the API does', async () => {
    const a = createListener(1, 'acme.a');
    const { save, listenersOf, locateNote } = setup(a);
    const draft = JSON.stringify(['personal', 'draft:d1']);
    await save({ key: KEY, target: { kind: 'hackmd', note: { id: '1', teamPath: 'core' } } });
    await save({ key: KEY, target: { kind: 'vault', noteId: 'local-1' } });
    await save({ key: draft, target: { kind: 'new-in-hackmd', teamPath: null } });
    await save({ key: draft, target: { kind: 'new-in-vault', vaultId: 'v', parentPath: null } });
    // The save itself says that this one is gone.
    await save({ key: KEY, target: { kind: 'vault', noteId: 'gone' } });
    expect(a.tell.mock.calls.map(([{ uri }]) => uri)).toEqual(['hackmd://team/core/note/1', 'vault://v/Plans/A%20b.md', 'draft://d1', 'draft://d1']);

    listenersOf.mockReturnValue([]);
    locateNote.mockClear();
    await save({ key: KEY, target: { kind: 'vault', noteId: 'local-1' } });
    expect(locateNote).not.toHaveBeenCalled();
  });

  it('waits 2 seconds at most for all of them, and takes nothing that comes later', async () => {
    const slow = createListener(1, 'acme.slow', () => after(1_500, [{ from: 0, insert: ' slow' }]));
    const late = createListener(2, 'acme.late', () => after(600, [{ from: 0, insert: ' late' }]));
    const last = createListener(3, 'acme.last');
    const { read, save } = setup(slow, late, last);
    const done = vi.fn();
    void save().then(done);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(read()).toBe('Text slow by acme.slow');
    expect(last.tell).not.toHaveBeenCalled();
    // The slowest one is why.
    expect(slow.log).toHaveBeenCalledExactlyOnceWith('It took too long before a note was saved.');
    expect(late.log).not.toHaveBeenCalled();
  });

  it('goes on without one that fails, and stops asking it after 3 times in a row', async () => {
    let works = false;
    const bad = createListener(1, 'acme.bad', async () => {
      if (!works) throw new Error('No');
      return [];
    });
    const good = createListener(2, 'acme.good', async () => [{ from: 0, insert: ' ok' }]);
    const { read, save } = setup(bad, good);
    await save();
    await save();
    works = true;
    await save();
    works = false;
    await save();
    await save();
    expect(bad.stopListening).not.toHaveBeenCalled();
    await save();
    expect(bad.stopListening).toHaveBeenCalledExactlyOnceWith('It failed or was too slow at 3 saves in a row. Notes are now saved without it.');
    await save();
    expect(bad.tell).toHaveBeenCalledTimes(6);
    expect(good.tell).toHaveBeenCalledTimes(7);
    expect(good.stopListening).not.toHaveBeenCalled();
    expect(read()).toBe(`Text${' ok by acme.good'.repeat(7)}`);
  });

  it('stops asking one that is too slow each time', async () => {
    const hangs = createListener(1, 'acme.hangs', () => new Promise(() => undefined));
    const { save } = setup(hangs);
    for (let index = 0; index < 3; index += 1) {
      const saving = save();
      await vi.advanceTimersByTimeAsync(2_000);
      await saving;
    }
    expect(hangs.stopListening).toHaveBeenCalledOnce();
  });
});

describe('after a note is saved', () => {
  const saved = (note: unknown) => ({ title: 'Typed', text: 'Text', details: { title: 'Note' }, note }) as SavedText;

  it('tells every plugin what was saved and where', () => {
    const a = createListener(1, 'acme.a', async () => { throw new Error('No'); });
    const b = createListener(2, 'acme.b');
    const { events } = setup(a, b);
    events.didSave(saved({ kind: 'hackmd', document: { id: '1', teamPath: 'core' } }));
    events.didSave(saved({ kind: 'vault', document: { id: 'local-1', relativePath: 'New.md' }, snapshot: { vaultId: 'v' } }));
    const told = [{ uri: 'hackmd://team/core/note/1', title: 'Note', text: 'Text' }, { uri: 'vault://v/New.md', title: 'Note', text: 'Text' }];
    expect(a.tell.mock.calls.map(([note]) => note)).toEqual(told);
    expect(b.tell.mock.calls.map(([note]) => note)).toEqual(told);
  });
});
