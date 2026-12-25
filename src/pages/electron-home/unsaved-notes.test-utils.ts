import { act } from '@testing-library/react';
import { vi } from 'vitest';

import { toSavedNoteKey } from '@/core/documents/document-key';
import { createNoteSaver } from '@/core/documents/save-notes';
import { createUnsavedNotes, type KeptNote, type UnsavedNotesMessage, type UnsavedNotesRequest } from '@/core/documents/unsaved-notes';
import type { WorkspaceProvider } from '@/core/plugin-main-api-proposed';
import { createHackmdProvider, type HackmdNotes } from '@/core/providers/hackmd-provider';
import { createVaultProvider } from '@/core/providers/vault-provider';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';

/**
 * A main process for one window, next to another window that is only the messages it would send. It saves to
 * `places`, a function because a test can replace them.
 */
export function createMainProcess(kept: KeptNote[] = [], places: () => { hackmd?: HackDeskElectronAPI['hackmd']; vault?: Partial<WorkspaceProvider> } = () => ({})) {
  let hear: (message: UnsavedNotesMessage) => void = () => undefined;
  let windowId = '';
  const heardByOther: UnsavedNotesMessage[] = [];
  const main = createUnsavedNotes((id, message) => {
    if (id !== 'other') act(() => hear(message));
    if (id !== windowId) heardByOther.push(message);
  });
  main.restore(kept);
  const [hackmd, vault] = [() => places().hackmd!, () => places().vault!];
  const providers = new Map([
    ['hackmd', createHackmdProvider({
      read: ({ id, workspace: teamPath }) => hackmd().getNote(id, teamPath),
      readIfChanged: ({ id, workspace: teamPath }, etag) => hackmd().getNoteIfChanged(id, teamPath, etag),
      write: ({ id, workspace: teamPath }, input) => (teamPath ? hackmd().updateTeamNote(teamPath, id, input) : hackmd().updateNote(id, input)),
      create: (teamPath, input) => (teamPath ? hackmd().createTeamNote(teamPath, input) : hackmd().createNote(input)),
    } as Partial<HackmdNotes> as HackmdNotes)],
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
