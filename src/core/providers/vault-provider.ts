import { LOCAL_VAULT_TEAM_PATH, type LocalDocument, type LocalRevision, type LocalVaultDocumentMutationResult } from '@/lib/local-vault';
import { LOCAL_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';

import { formatResourceUri, parseResourceUri } from '../resource-uri';
import type { NoteProvider, WrittenNote } from './note-provider';

type NoteFile = { vaultId: string; relativePath: string };

/** What the Local Vault is asked for. */
export type VaultNotes = {
  /** The id of the note in a file, or null when there is none. */
  find: (file: NoteFile) => Promise<string | null>;
  /** The file a note is in, or null when it is gone. */
  locate: (noteId: string) => Promise<NoteFile | null>;
  read: (noteId: string) => Promise<LocalDocument>;
  /** Fails when the file is no longer `expectedRevision`, unless it has this very text. */
  write: (input: { noteId: string; title?: string; content: string; expectedRevision: LocalRevision }) => Promise<LocalVaultDocumentMutationResult>;
  create: (input: { title: string; content: string; vaultId: string; parentPath: string | null }) => Promise<LocalVaultDocumentMutationResult>;
};

const toUri = ({ vaultId, relativePath }: NoteFile) => formatResourceUri({ scheme: 'vault', vaultId, path: relativePath });

function toWritten(result: LocalVaultDocumentMutationResult): WrittenNote {
  const { document: { id, title, relativePath, revision }, snapshot: { vaultId } } = result;
  return { note: { id, teamPath: LOCAL_VAULT_TEAM_PATH }, uri: toUri({ vaultId, relativePath }), title, revision, saved: { kind: 'vault', ...result } };
}

/** The Markdown files in Local Vault folders. A workspace is a folder's id. */
export function createVaultProvider(vault: VaultNotes): NoteProvider {
  return {
    async find(uri) {
      const ref = parseResourceUri(uri);
      const id = ref?.scheme === 'vault' ? await vault.find({ vaultId: ref.vaultId, relativePath: ref.path }) : null;
      return id === null ? null : { id, teamPath: LOCAL_VAULT_TEAM_PATH };
    },
    async getUri({ id }) {
      const file = await vault.locate(id);
      return file && toUri(file);
    },
    read: async ({ id }) => vault.read(id),
    async write({ id }, { title, content, base }) {
      if (!base.revision || typeof base.revision === 'string') throw new Error(LOCAL_NOTE_CHANGED_MESSAGE);
      // The title is the file's name, so it is given only to rename it.
      const isRenamed = base.title !== undefined && title !== base.title;
      return toWritten(await vault.write({ noteId: id, ...(isRenamed ? { title } : {}), content, expectedRevision: base.revision }));
    },
    async create({ workspace, folder }, { title, content }) {
      // The active folder is that of the window which last opened one, so it is never a stand-in.
      if (workspace === null) throw new Error('A new note in the Local Vault needs its folder.');
      return toWritten(await vault.create({ title, content, vaultId: workspace, parentPath: folder }));
    },
  };
}
