import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createHackmdProvider, type HackmdNotes } from '../../../src/core/providers/hackmd-provider';
import { ELECTRON_CHANNELS } from '../shared/channels';
import { createUnsavedNotesWindows } from './unsaved-notes-windows';

let parent: string;
let folder: string;
const create = vi.fn();
const providers = new Map([['hackmd', createHackmdProvider({ create } as unknown as HackmdNotes)]]);
beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), 'hackdesk-unsaved-notes-'));
  folder = join(parent, 'unsaved-notes');
  await mkdir(folder);
});
afterEach(() => rm(parent, { recursive: true, force: true, maxRetries: 3 }));

function createWindow() {
  const events = new EventEmitter();
  let destroyed = false;
  const messages: { type: string }[] = [];
  const contents = Object.assign(events, {
    isDestroyed: () => destroyed,
    send: vi.fn((channel: string, message: { type: string }) => {
      expect(channel).toBe(ELECTRON_CHANNELS.unsavedNotesChanged);
      messages.push(message);
    }),
  }) as unknown as WebContents;
  return {
    contents,
    heard: () => messages.splice(0),
    emit: (event: string, details?: unknown) => events.emit(event, details),
    destroy() {
      destroyed = true;
      events.emit('destroyed');
    },
  };
}

function openTwoWindows() {
  const windows = createUnsavedNotesWindows({ folder, providers, log: vi.fn() });
  const [one, two] = [createWindow(), createWindow()];
  windows.receive(one.contents, { type: 'start', windowId: 'one' });
  windows.receive(two.contents, { type: 'start', windowId: 'two' });
  expect(one.heard()).toEqual([{ type: 'all', notes: [] }]);
  windows.receive(one.contents, { type: 'open', id: 'a', key: 'note', text: 'Text', details: { title: 'Note' } });
  return { windows, one, two };
}

describe('unsaved notes of the windows', () => {
  it('tells every window that started, and none that has not', () => {
    const { windows, one, two } = openTwoWindows();
    expect([one.heard(), two.heard().slice(1)]).toMatchObject([[{ type: 'opened' }], [{ type: 'opened' }]]);
    const late = createWindow();
    windows.receive(late.contents, { type: 'hold', id: 'a' });
    expect(late.heard()).toEqual([]);
    windows.receive(late.contents, { type: 'start', windowId: 'late' });
    expect(late.heard()).toMatchObject([{ type: 'all', notes: [{ id: 'a', text: 'Text', windows: 1 }] }]);
  });

  it.each([
    ['closes', (page: ReturnType<typeof createWindow>) => page.destroy()],
    ['crashes', (page: ReturnType<typeof createWindow>) => page.emit('render-process-gone')],
    ['reloads', (page: ReturnType<typeof createWindow>) => page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })],
  ])('has nothing open in a window that %s', (_name, end) => {
    const { windows, one, two } = openTwoWindows();
    windows.receive(two.contents, { type: 'hold', id: 'a' });
    two.heard();
    end(one);
    expect(two.heard()).toEqual([{ type: 'windows', id: 'a', windows: 1 }]);
    end(two);
    const late = createWindow();
    windows.receive(late.contents, { type: 'start', windowId: 'late' });
    // The text is kept for whoever opens it next.
    expect(late.heard()).toMatchObject([{ type: 'all', notes: [{ id: 'a', text: 'Text', windows: 0 }] }]);
  });

  it('has the text again after a restart', async () => {
    const { windows, one } = openTwoWindows();
    windows.receive(one.contents, { type: 'edit', id: 'a', replicaId: 'r', version: 0, changes: [4, [0, '!']], origin: 'editor' });
    expect(await windows.flush()).toBe(true);
    windows.receive(one.contents, { type: 'edit', id: 'a', replicaId: 'r', version: 1, changes: [5, [0, '?']], origin: 'editor' });
    windows.dispose();
    const next = createUnsavedNotesWindows({ folder, providers, log: vi.fn() });
    const page = createWindow();
    next.receive(page.contents, { type: 'start', windowId: 'next' });
    expect(page.heard()).toEqual([{ type: 'all', notes: [{ id: 'a', key: 'note', text: 'Text!?', version: 0, details: { title: 'Note' }, windows: 0 }] }]);
  });

  it('moves the text of the History workspace to My Workspace, on disk too', async () => {
    const [from, to] = [['history@one', 'note:personal:n1'], ['personal@one', 'note:["hackmd",null,"n1"]']].map((key) => JSON.stringify(key));
    const file = { version: 1, key: from, text: 'Unsaved', details: { title: 'Note', baseTitle: 'Note', baseContent: 'Saved' } };
    await writeFile(join(folder, 'a.json'), JSON.stringify(file));
    const windows = createUnsavedNotesWindows({ folder, providers, log: vi.fn() });
    const page = createWindow();
    windows.receive(page.contents, { type: 'start', windowId: 'one' });
    expect(page.heard()).toMatchObject([{ type: 'all', notes: [{ id: 'a', key: to, text: 'Unsaved', details: file.details }] }]);
    expect(await windows.flush()).toBe(true);
    expect(JSON.parse(await readFile(join(folder, 'a.json'), 'utf8'))).toEqual({ ...file, key: to });
  });

  describe('named by an earlier version', () => {
    const earlier = { version: 1, key: JSON.stringify(['personal@one', 'note:personal:n1']), text: 'Unsaved', details: { title: 'Note', baseTitle: 'Note', baseContent: 'Saved' } };
    const key = JSON.stringify(['personal@one', 'note:["hackmd",null,"n1"]']);
    const copy = () => join(parent, 'unsaved-notes-before-rename-v1');
    const read = async (from: string) => JSON.parse(await readFile(join(from, 'a.json'), 'utf8')) as object;
    const start = async () => {
      const windows = createUnsavedNotesWindows({ folder, providers, log: vi.fn() });
      expect(await windows.flush()).toBe(true);
      windows.dispose();
    };

    it('get their new name on disk, and are copied before', async () => {
      await writeFile(join(folder, 'a.json'), JSON.stringify(earlier));
      await start();
      expect(await read(folder)).toEqual({ ...earlier, key });
      expect(await readdir(parent)).toEqual(['unsaved-notes', 'unsaved-notes-before-rename-v1']);
      expect(await read(copy())).toEqual(earlier);
      // An older version ran in between. The first copy stays.
      await writeFile(join(folder, 'a.json'), JSON.stringify({ ...earlier, text: 'Later' }));
      await start();
      expect(await read(folder)).toEqual({ ...earlier, text: 'Later', key });
      expect(await read(copy())).toEqual(earlier);
    });

    it('are not copied when they have today\'s names', async () => {
      await writeFile(join(folder, 'a.json'), JSON.stringify({ ...earlier, key }));
      await start();
      expect(await readdir(parent)).toEqual(['unsaved-notes']);
    });
  });

  it('saves a note for a window that closed meanwhile, and tells the others', async () => {
    const { windows, one, two } = openTwoWindows();
    const key = JSON.stringify(['personal', 'draft:d1']);
    const written = Promise.withResolvers<object>();
    create.mockReturnValue(written.promise);
    windows.receive(one.contents, { type: 'open', id: 'b', key, text: 'Text', details: { title: 'Note' } });
    const save = windows.save({ key, target: { provider: 'hackmd', workspace: null, folder: null } });
    one.destroy();
    two.heard();
    expect(windows.finishSaves()).not.toBeNull();
    written.resolve({ id: '1', provider: 'hackmd', workspace: null, title: 'Note', content: 'Text' });
    await save;
    expect(two.heard()).toMatchObject([{ type: 'saved', id: 'b', rest: null, saved: { nextKey: JSON.stringify(['personal', 'note:["hackmd",null,"1"]']) } }]);
    await vi.waitFor(() => expect(windows.finishSaves()).toBeNull());
  });

  it('goes on when a window moves within its page', () => {
    const { one, two } = openTwoWindows();
    two.heard();
    one.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    one.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    expect(two.heard()).toEqual([]);
  });
});
