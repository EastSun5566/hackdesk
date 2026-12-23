import { EventEmitter } from 'node:events';

import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { ELECTRON_CHANNELS } from '../shared/channels';
import { createUnsavedNotesWindows } from './unsaved-notes-windows';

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
  const windows = createUnsavedNotesWindows();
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
    expect(late.heard()).toEqual([{ type: 'all', notes: [] }]);
  });

  it('goes on when a window moves within its page', () => {
    const { one, two } = openTwoWindows();
    two.heard();
    one.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    one.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    expect(two.heard()).toEqual([]);
  });
});
