import { toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import type { SaveTarget } from '@/core/documents/save-notes';
import { getFeatures, getWorkspaceProvider, noteHas } from '@/core/providers/features';
import type { NewNote, NoteDetailsUpdate } from '@/core/providers/note-provider';
import type { LocalNoteListSummary } from '@/core/providers/vault-lists';
import { callCancellable } from '@/lib/cancellable-requests';
import type {
  DocumentSummary,
  HackDeskElectronAPI,
  NoteSummary,
  UploadNoteImageInput,
  UploadNoteImageResult,
} from '@/lib/electron-api';
import { REMOTE_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';
import { TEMPLATES_FOLDER_NAME } from '@/lib/note-templates';

import { readNote } from './read-note';
import type { WorkspaceScope } from './types';

/**
 * What each workspace operation asks of the provider that keeps its notes. Folders, moves and deletes are asked for directly.
 *
 * Creating a note follows the workspace on screen. Operations on one note (its details, uploads)
 * follow where that note lives, whatever is on screen.
 */
export type WorkspaceOperations = {
  /** A quick note, from the new-note command. */
  createNote(input: NewNoteInput): Promise<DocumentSummary>;
  duplicateNote(note: NoteSummary): Promise<DocumentSummary>;
  /** Saves into the Templates folder, creating it when `templatesFolderId` is null. */
  saveTemplate(input: { title: string; content: string; templatesFolderId: string | null }): Promise<DocumentSummary>;
  importNote(input: NewNoteInput): Promise<DocumentSummary>;
};

export type NoteOperations = {
  /** Deleted notes can come back from HackMD's trash. Only personal notes can; teams have no restore. */
  readonly restoresFromTrash: boolean;
  /** Changes a note's title, tags or sharing. The main process saves its text (`save-notes.ts`). */
  updateNote(note: NoteSummary, details: NoteDetailsUpdate): Promise<DocumentSummary>;
  uploadImage(note: NoteSummary, input: UploadNoteImageInput, signal?: AbortSignal): Promise<UploadNoteImageResult>;
};

export type NewNoteInput = NewNote & { parentFolderId?: string | null };

type Backend = Omit<WorkspaceOperations, 'importNote' | 'saveTemplate'>;

/** What a provider does. `getWorkspace` says where new notes go. */
function getBackend(api: HackDeskElectronAPI, provider: string, getWorkspace: () => string | null): Backend & Omit<NoteOperations, 'restoresFromTrash'> {
  // The others' notes have a title and text, and nothing else to copy or change.
  const hasDetails = getFeatures(provider).includes('noteSettings');
  const create = async (workspace: string | null, folder: string | null | undefined, input: NewNote) => (
    (await api.providers.call(provider, 'create', { workspace, folder: folder || null }, input)).saved.document
  );
  return {
    createNote: async ({ parentFolderId, ...input }) => create(getWorkspace(), parentFolderId, input),
    async duplicateNote(note) {
      const read = await readNote(api, note);
      if (read.source === 'error') throw new Error(read.error);
      const { title, content, description, tags, readPermission, writePermission } = read.data;
      // Beside the note, which can be in another folder of a set than the one that is open.
      const workspace = (note as Partial<LocalNoteListSummary>).localVaultId ?? getWorkspace();
      // A provider without details doesn't say here where the note is.
      const { folderPaths } = hasDetails ? read.data : note;
      return create(workspace, folderPaths.at(-1)?.id, {
        title: `Copy of ${title.trim() || 'Untitled'}`,
        content: content ?? '',
        ...(hasDetails ? { description, tags, readPermission, writePermission } : {}),
      });
    },
    async updateNote(note, details) {
      const identity = toNoteIdentity(note);
      if (hasDetails) return api.providers.call(provider, 'updateDetails', identity, details);
      const { title } = details;
      if (title === undefined || title === note.title) return note as DocumentSummary;
      const base = await api.providers.call(provider, 'read', identity);
      const written = await api.providers.call(provider, 'write', identity, { title, content: base.content, base });
      if ('changed' in written) throw new Error(REMOTE_NOTE_CHANGED_MESSAGE);
      return written.saved.document;
    },
    uploadImage: (note, image, signal) => callCancellable(api, signal, provider, 'addImage', toNoteIdentity(note), image),
  };
}

function withComposedOperations(backend: Backend, createFolder: () => Promise<{ id: string }>): WorkspaceOperations {
  return {
    ...backend,
    importNote: backend.createNote,
    async saveTemplate({ title, content, templatesFolderId }) {
      const parentFolderId = templatesFolderId ?? (await createFolder()).id;
      return backend.createNote({ title, content, parentFolderId });
    },
  };
}

/** What a workspace has, for the cache and UI work around its operations. */
export type WorkspaceCapabilities = {
  /**
   * The main process tells what it holds after each change. Otherwise its lists come from queries
   * that a change seeds and refreshes.
   */
  readonly isToldLists: boolean;
};

export function getWorkspaceCapabilities(scope: WorkspaceScope): WorkspaceCapabilities {
  return {
    isToldLists: scope.type === 'local',
  };
}

export function getWorkspaceOperations(
  api: HackDeskElectronAPI,
  scope: WorkspaceScope,
  localVaultId: string | null,
): WorkspaceOperations {
  const backend = getBackend(api, getWorkspaceProvider(scope), () => getWorkspacePlace(scope, localVaultId).workspace);
  return withComposedOperations(backend, () => {
    const { provider, workspace } = getWorkspacePlace(scope, localVaultId);
    return api.providers.call(provider, 'createFolder', workspace, { name: TEMPLATES_FOLDER_NAME, parent: null });
  });
}

/** The provider of the workspace on screen, and what it calls it. `localVaultId` is the folder this window shows, null while it changes. */
export function getWorkspacePlace(scope: WorkspaceScope, localVaultId: string | null): { provider: string; workspace: string | null } {
  if (scope.type === 'plugin') return { provider: scope.provider, workspace: null };
  if (scope.type !== 'local') return { provider: 'hackmd', workspace: scope.type === 'team' ? scope.teamPath : null };
  if (!localVaultId) throw new Error('Local Vault is still loading. Try again when it is ready.');
  return { provider: 'vault', workspace: localVaultId };
}

/** Where the workspace on screen puts a new note. */
export function getNewNoteTarget(scope: WorkspaceScope, parentFolderId: string | undefined, localVaultId: string | null): SaveTarget {
  return { ...getWorkspacePlace(scope, localVaultId), folder: parentFolderId || null };
}

/** What the provider a note lives in does. */
export function getNoteOperations(
  api: HackDeskElectronAPI,
  note: Pick<NoteIdentity, 'provider' | 'workspace'>,
): NoteOperations {
  return {
    ...getBackend(api, note.provider, () => note.workspace),
    restoresFromTrash: noteHas(note, 'trash') && note.workspace === null,
  };
}
