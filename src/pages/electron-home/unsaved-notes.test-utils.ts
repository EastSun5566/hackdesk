import { act } from '@testing-library/react';
import { vi } from 'vitest';

import { toSavedNoteKey } from '@/core/documents/document-key';
import { createNoteSaver } from '@/core/documents/save-notes';
import { createUnsavedNotes, type KeptNote, type UnsavedNotesMessage, type UnsavedNotesRequest } from '@/core/documents/unsaved-notes';
import type { WorkspaceProvider } from '@/core/plugin-main-api-proposed';
import { createVaultProvider } from '@/core/providers/vault-provider';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';
import { createFakeHackmdProvider, type FakeHackmd } from '@/test/fake-hackmd';

/**
 * A main process for one window, next to another window that is only the messages it would send. It saves to
 * `places`, a function because a test can replace them.
 */
export function createMainProcess(kept: KeptNote[] = [], places: () => { hackmd?: FakeHackmd; vault?: Partial<WorkspaceProvider> } = () => ({})) {
  let hear: (message: UnsavedNotesMessage) => void = () => undefined;
  let windowId = '';
  const heardByOther: UnsavedNotesMessage[] = [];
  const main = createUnsavedNotes((id, message) => {
    if (id !== 'other') act(() => hear(message));
    if (id !== windowId) heardByOther.push(message);
  });
  main.restore(kept);
  const vault = () => places().vault!;
  const providers = new Map([
    ['hackmd', createFakeHackmdProvider(() => places().hackmd!)],
    ['vault', createVaultProvider({
      list: (workspace) => vault().list!(workspace), find: async () => null, locate: async () => null, read: (id) => vault().read!(id),
      write: (id, note) => vault().write!(id, note), create: (workspace, note) => vault().create!(workspace, note),
    } as Partial<WorkspaceProvider> as WorkspaceProvider)],
  ]);
  const saver = createNoteSaver({ notes: main, providers });
  const submittedOf = (key: string) => {
    const { text, details: { title } } = main.find(key)!;
    return { title, text };
  };
  const flush = vi.fn(async () => true);
  const api = {
    unsavedNotes: {
      send: vi.fn(async (request: UnsavedNotesRequest) => {
        if (request.type === 'start') windowId = request.windowId;
        main.receive(windowId, request);
      }),
      save: vi.fn(saver.save),
      flush,
      compareAgentEdits: vi.fn(async (key: string) => main.compareAgentEdits(key)),
      undoAgentEdits: vi.fn(async (key: string) => main.undoAgentEdits(key, windowId)),
      dismissAgentEdits: vi.fn(async (key: string) => main.dismissAgentEdits(key)),
      onMessage: (callback: typeof hear) => {
        hear = callback;
        return () => { hear = () => undefined; };
      },
    },
  } as unknown as HackDeskElectronAPI;
  return {
    api,
    providers,
    flush,
    setNotKept: main.setNotKept,
    startForAgent: main.startForAgent,
    editForAgent: main.editForAgent,
    /** A save that wrote `submitted`, or else all there is, is done, and the note is now `note`. */
    saved(key: string, note: NoteSummary, submitted = submittedOf(key)) {
      main.saved(main.find(key)?.id ?? null, {
        key, nextKey: toSavedNoteKey(key, note), ...submitted,
        details: { title: note.title, baseTitle: note.title, baseContent: submitted.text },
        note: { kind: 'hackmd', document: { ...note, content: submitted.text } as DocumentSummary },
      });
    },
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
