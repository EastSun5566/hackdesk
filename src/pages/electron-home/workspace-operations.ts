import { toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import type { SaveTarget } from '@/core/documents/save-notes';
import { getWorkspaceProvider } from '@/core/providers/features';
import type { WrittenNote } from '@/core/providers/note-provider';
import type { LocalNoteListSummary } from '@/core/providers/vault-lists';
import type {
  CreateNoteInput,
  DocumentSummary,
  HackDeskElectronAPI,
  NoteSummary,
  UpdateNoteInput,
  UploadNoteImageInput,
  UploadNoteImageResult,
} from '@/lib/electron-api';
import { runHackmdRequest } from '@/lib/hackmd-requests';
import type { LocalVaultSnapshot } from '@/lib/local-vault';
import { REMOTE_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';
import { TEMPLATES_FOLDER_NAME } from '@/lib/note-templates';

import { toDocumentSummary } from './local-vault-adapter';
import type { WorkspaceScope } from './types';

/**
 * What each workspace operation sends to the backend that stores it: a HackMD workspace (My Workspace or a team),
 * or a provider. Folders, moves and deletes of every workspace go through a provider.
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
  updateNote(note: NoteSummary, payload: Omit<UpdateNoteInput, 'content'>): Promise<DocumentSummary>;
  uploadImage(note: NoteSummary, input: UploadNoteImageInput, signal?: AbortSignal): Promise<UploadNoteImageResult>;
};

export type NewNoteInput = Omit<CreateNoteInput, 'parentFolderId'> & { parentFolderId?: string | null };

/** Called with each snapshot a Local Vault change returns, so the sidebar shows it at once. */
export type LocalSnapshotSink = (snapshot: LocalVaultSnapshot) => void;

type Backend = Omit<WorkspaceOperations, 'importNote' | 'saveTemplate'>;

/** A HackMD workspace: a team's when `teamPath` is set, otherwise My Workspace. */
function hackmdBackend(hackmd: HackDeskElectronAPI['hackmd'], teamPath: string | null): Backend & NoteOperations {
  const createNote = (input: CreateNoteInput) => (teamPath ? hackmd.createTeamNote(teamPath, input) : hackmd.createNote(input));
  const updateNote = (noteId: string, input: UpdateNoteInput) => (
    teamPath ? hackmd.updateTeamNote(teamPath, noteId, input) : hackmd.updateNote(noteId, input)
  );
  return {
    restoresFromTrash: !teamPath,
    createNote({ parentFolderId, ...input }) {
      return createNote({ ...input, ...(parentFolderId ? { parentFolderId } : {}) });
    },
    async duplicateNote(note) {
      const result = await hackmd.getNote(note.id, note.workspace);
      if (result.source === 'error') throw new Error(result.error);
      const source = result.data;
      const parentFolderId = source.folderPaths.at(-1)?.id;
      return createNote({
        title: `Copy of ${source.title.trim() || 'Untitled'}`,
        content: source.content,
        description: source.description,
        tags: source.tags,
        readPermission: source.readPermission,
        writePermission: source.writePermission,
        ...(parentFolderId ? { parentFolderId } : {}),
      });
    },
    updateNote(note, payload) {
      return updateNote(note.id, payload);
    },
    uploadImage(note, input, signal) {
      return runHackmdRequest(hackmd, signal, hackmd.uploadNoteImage, [note.id, input]);
    },
  };
}

/** The Local Vault and plugins, whose notes have a title and text, and nothing else to copy or change. */
function providerBackend(api: HackDeskElectronAPI, provider: string, getWorkspace: () => string | null, cacheSnapshot: LocalSnapshotSink): Backend & NoteOperations {
  const toDocument = ({ saved }: WrittenNote) => {
    // A plugin's note comes back whole, as HackMD's does.
    if (saved.kind !== 'vault') return saved.document as DocumentSummary;
    cacheSnapshot(saved.snapshot);
    return toDocumentSummary(saved.document, saved.snapshot);
  };
  const create = async (workspace: string | null, folder: string | null | undefined, { title, content }: { title: string; content: string }) => (
    toDocument(await api.providers.call(provider, 'create', { workspace, folder: folder || null }, { title, content }))
  );
  return {
    restoresFromTrash: false,
    createNote: async ({ title = 'Untitled', content = '', parentFolderId }) => create(getWorkspace(), parentFolderId, { title, content }),
    async duplicateNote(note) {
      const { title, content } = await api.providers.call(provider, 'read', toNoteIdentity(note));
      // Beside the note, which can be in another folder of a set than the one that is open.
      const workspace = (note as Partial<LocalNoteListSummary>).localVaultId ?? note.workspace;
      return create(workspace, note.folderPaths.at(-1)?.id, { title: `Copy of ${title.trim() || 'Untitled'}`, content });
    },
    async updateNote(note, { title }) {
      if (title === undefined || title === note.title) return note as DocumentSummary;
      const identity = toNoteIdentity(note);
      const base = await api.providers.call(provider, 'read', identity);
      const written = await api.providers.call(provider, 'write', identity, { title, content: base.content, base });
      if ('changed' in written) throw new Error(REMOTE_NOTE_CHANGED_MESSAGE);
      return toDocument(written);
    },
    uploadImage: (note, image) => api.providers.call(provider, 'addImage', toNoteIdentity(note), image),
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
   * Its notes and folders come from the Local Vault snapshot each change returns, which is cached
   * as it arrives. Otherwise they come from queries that a change seeds and refreshes.
   */
  readonly listsFromSnapshot: boolean;
};

export function getWorkspaceCapabilities(scope: WorkspaceScope): WorkspaceCapabilities {
  return {
    listsFromSnapshot: scope.type === 'local',
  };
}

export function getWorkspaceOperations(
  api: HackDeskElectronAPI,
  scope: WorkspaceScope,
  localVaultId: string | null,
  cacheSnapshot: LocalSnapshotSink,
): WorkspaceOperations {
  const backend = scope.type === 'local' || scope.type === 'plugin'
    ? providerBackend(api, getWorkspaceProvider(scope), () => getWorkspacePlace(scope, localVaultId).workspace, cacheSnapshot)
    : hackmdBackend(api.hackmd, scope.type === 'team' ? scope.teamPath : null);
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

/** The backend a note lives in: its HackMD workspace, or its provider. */
export function getNoteOperations(
  api: HackDeskElectronAPI,
  note: Pick<NoteIdentity, 'provider' | 'workspace'>,
  cacheSnapshot: LocalSnapshotSink,
): NoteOperations {
  return note.provider === 'hackmd' ? hackmdBackend(api.hackmd, note.workspace) : providerBackend(api, note.provider, () => note.workspace, cacheSnapshot);
}
