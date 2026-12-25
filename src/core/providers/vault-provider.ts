import type { LocalDocument, LocalFolder, LocalVaultDocumentMutationResult, LocalVaultSnapshot } from '@/lib/local-vault';
import { LOCAL_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';
import type { UploadNoteImageInput, UploadNoteImageResult } from '@/lib/electron-api';

import { formatResourceUri, parseResourceUri } from '../resource-uri';
import type { NoteProvider, WrittenNote } from './note-provider';
import { getLocalFolderPathFromFolderId, listVaultFolders, listVaultNotes, toDocumentSummary, toVaultLists } from './vault-lists';

type NoteFile = { vaultId: string; relativePath: string };

/** What the Local Vault is asked for. */
export type VaultNotes = {
  /** Reads a folder, by its own id or the one it has in the settings, and tells of its changes from then on. */
  open: (folder: string) => Promise<LocalVaultSnapshot>;
  /** The id of the note in a file, or null when there is none. */
  find: (file: NoteFile) => Promise<string | null>;
  /** The file a note is in, or null when it is gone. */
  locate: (noteId: string) => Promise<NoteFile | null>;
  read: (noteId: string) => Promise<LocalDocument>;
  /** Fails when the file is no longer `expectedRevision`, unless it has this very text. */
  write: (input: { noteId: string; title?: string; content: string; expectedRevision: string }) => Promise<LocalVaultDocumentMutationResult>;
  create: (input: { title: string; content: string; vaultId: string; parentPath: string | null }) => Promise<LocalVaultDocumentMutationResult>;
  move: (input: { noteId: string; parentPath: string | null }) => Promise<LocalVaultDocumentMutationResult>;
  remove: (noteId: string) => Promise<unknown>;
  addImage: (input: UploadNoteImageInput & { noteId: string }) => Promise<UploadNoteImageResult>;
  createFolder: (input: { name: string; vaultId: string; parentPath: string | null }) => Promise<LocalFolder>;
  renameFolder: (input: { relativePath: string; vaultId: string; name: string }) => Promise<LocalFolder>;
  moveFolder: (input: { relativePath: string; vaultId: string; parentPath: string | null }) => Promise<unknown>;
  removeFolder: (input: { relativePath: string; vaultId: string }) => Promise<unknown>;
  revealNote: (noteId: string) => Promise<void>;
  /** The Local Vault folder itself when `relativePath` is null. */
  revealFolder: (input: { vaultId: string; relativePath: string | null }) => Promise<void>;
};

const toUri = ({ vaultId, relativePath }: NoteFile) => formatResourceUri({ scheme: 'vault', vaultId, path: relativePath });

const toSaved = ({ document, snapshot }: LocalVaultDocumentMutationResult) => ({ kind: 'vault' as const, document: toDocumentSummary(document, toVaultLists(snapshot)) });

function toWritten(result: LocalVaultDocumentMutationResult): WrittenNote {
  const { document: { id, title, relativePath, revision }, snapshot: { vaultId } } = result;
  return { note: { provider: 'vault', workspace: null, id }, uri: toUri({ vaultId, relativePath }), title, revision, saved: toSaved(result) };
}

/** The active folder is that of the window which last opened one, so it is never a stand-in. */
function requireVault(workspace: string | null) {
  if (workspace === null) throw new Error('The Local Vault needs its folder.');
  return workspace;
}

/** The subfolder that `id` names in the lists, by its path. */
function toFolder(workspace: string | null, id: string) {
  const relativePath = getLocalFolderPathFromFolderId(id);
  if (relativePath === null) throw new Error('That folder is not in the Local Vault.');
  return { vaultId: requireVault(workspace), relativePath };
}

/** The Markdown files in Local Vault folders. A workspace is a folder's id. Its subfolders go by name. */
export function createVaultProvider(vault: VaultNotes): NoteProvider {
  const list = async (workspace: string | null) => toVaultLists(await vault.open(requireVault(workspace)));
  return {
    list,
    listNotes: async (workspace) => ({ source: 'remote', data: listVaultNotes(await list(workspace)) }),
    listFolders: async (workspace) => ({ source: 'remote', data: listVaultFolders(await list(workspace)) }),
    async find(uri) {
      const ref = parseResourceUri(uri);
      const id = ref?.scheme === 'vault' ? await vault.find({ vaultId: ref.vaultId, relativePath: ref.path }) : null;
      return id === null ? null : { provider: 'vault', workspace: null, id };
    },
    async getUri({ id }) {
      const file = await vault.locate(id);
      return file && toUri(file);
    },
    async read({ id }) {
      const { title, content, revision } = await vault.read(id);
      return { title, content, revision };
    },
    async write({ id }, { title, content, base }) {
      if (!base.revision) throw new Error(LOCAL_NOTE_CHANGED_MESSAGE);
      // The title is the file's name, so it is given only to rename it.
      const isRenamed = base.title !== undefined && title !== base.title;
      return toWritten(await vault.write({ noteId: id, ...(isRenamed ? { title } : {}), content, expectedRevision: base.revision }));
    },
    async create({ workspace, folder }, { title, content }) {
      return toWritten(await vault.create({ title, content, vaultId: requireVault(workspace), parentPath: getLocalFolderPathFromFolderId(folder) }));
    },
    moveNote: async ({ id }, folder) => toSaved(await vault.move({ noteId: id, parentPath: getLocalFolderPathFromFolderId(folder) })),
    async deleteNote({ id }) {
      await vault.remove(id);
    },
    async addImage({ id }, image) {
      const { link } = await vault.addImage({ noteId: id, ...image });
      return { link };
    },
    createFolder: async (workspace, { name, parent }) => (
      vault.createFolder({ name, vaultId: requireVault(workspace), parentPath: getLocalFolderPathFromFolderId(parent) })
    ),
    updateFolder: async (workspace, folder, { name }) => vault.renameFolder({ ...toFolder(workspace, folder), name }),
    async moveFolder(workspace, folder, { from, to }) {
      if (from !== to) await vault.moveFolder({ ...toFolder(workspace, folder), parentPath: getLocalFolderPathFromFolderId(to) });
    },
    async deleteFolder(workspace, folder) {
      await vault.removeFolder(toFolder(workspace, folder));
    },
    revealNote: ({ id }) => vault.revealNote(id),
    revealFolder: (workspace, folder) => vault.revealFolder(folder === null ? { vaultId: workspace, relativePath: null } : toFolder(workspace, folder)),
  };
}
