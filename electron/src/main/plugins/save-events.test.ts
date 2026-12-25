import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TextEdit } from '../../../../src/core/plugin-api';
import type { NoteEventListener } from './plugin-host';
import { createSaveEvents } from './save-events';

const URI = 'hackmd://note/1';
const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => { setTimeout(resolve, ms, value); });

const createListener = (key: number, pluginId: string, tell: NoteEventListener['tell'] = async () => []) => ({
  key, pluginId, tell: vi.fn(tell), log: vi.fn(), stopListening: vi.fn(),
});

/** A note, and the plugins that hear of it. */
function setup(...listeners: ReturnType<typeof createListener>[]) {
  let text = 'Text';
  const listenersOf = vi.fn(() => listeners.filter(({ stopListening }) => stopListening.mock.calls.length === 0));
  const getUri = vi.fn(async (): Promise<string | null> => URI);
  const look = () => ({ title: 'Note', text, edit: (edits: TextEdit[], origin: string) => { text += edits.map(({ insert }) => `${insert} by ${origin}`).join(); } });
  const events = createSaveEvents({ listenersOf });
  return { events, listenersOf, getUri, read: () => text, save: () => events.willSave(getUri, look) };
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

  it('asks where the note is only for someone, and tells nobody of one that is gone', async () => {
    const a = createListener(1, 'acme.a');
    const { save, listenersOf, getUri } = setup(a);
    // The save itself says that it is gone.
    getUri.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('No folder'));
    await save();
    await save();
    expect(a.tell).not.toHaveBeenCalled();

    listenersOf.mockReturnValue([]);
    getUri.mockClear();
    await save();
    expect(getUri).not.toHaveBeenCalled();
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
  it('tells every plugin what was saved and where', () => {
    const a = createListener(1, 'acme.a', async () => { throw new Error('No'); });
    const b = createListener(2, 'acme.b');
    const note = { uri: 'vault://v/New.md', title: 'Note', text: 'Text' };
    setup(a, b).events.didSave(note);
    expect(a.tell).toHaveBeenCalledExactlyOnceWith(note);
    expect(b.tell).toHaveBeenCalledExactlyOnceWith(note);
  });
});
