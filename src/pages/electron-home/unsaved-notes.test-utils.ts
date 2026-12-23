import { act } from '@testing-library/react';
import { vi } from 'vitest';

import { createUnsavedNotes, type KeptNote, type UnsavedNotesMessage, type UnsavedNotesRequest } from '@/core/documents/unsaved-notes';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

/** A main process for one window, next to another window that is only the messages it would send. */
export function createMainProcess(kept: KeptNote[] = []) {
  let hear: (message: UnsavedNotesMessage) => void = () => undefined;
  let windowId = '';
  const heardByOther: UnsavedNotesMessage[] = [];
  const main = createUnsavedNotes((id, message) => {
    if (id !== 'other') act(() => hear(message));
    if (id !== windowId) heardByOther.push(message);
  });
  main.restore(kept);
  const flush = vi.fn(async () => true);
  const api = {
    unsavedNotes: {
      send: vi.fn(async (request: UnsavedNotesRequest) => {
        if (request.type === 'start') windowId = request.windowId;
        main.receive(windowId, request);
      }),
      flush,
      onMessage: (callback: typeof hear) => {
        hear = callback;
        return () => { hear = () => undefined; };
      },
    },
  } as unknown as HackDeskElectronAPI;
  return {
    api,
    flush,
    setNotKept: main.setNotKept,
    other: (request: UnsavedNotesRequest) => main.receive('other', request),
    closeWindow: () => main.closeWindow(windowId),
    /** The notes the main process has. */
    unsaved() {
      heardByOther.length = 0;
      main.receive('other', { type: 'start', windowId: 'other' });
      const all = heardByOther.find((message) => message.type === 'all');
      return all?.type === 'all' ? all.notes : [];
    },
  };
}
