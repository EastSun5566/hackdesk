import { LOCAL_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';

import type { WorkspaceProvider } from '../plugin-main-api-proposed';
import { formatResourceUri, parseResourceUri } from '../resource-uri';
import type { ListedNote, NoteProvider, SavedNote, WorkspaceLists, WrittenNote } from './note-provider';
import { listVaultFolders, listVaultNotes, toDocumentSummary } from './vault-lists';

/** Gets what a folder holds, each time it was read, changed or a note's text was saved in it. */
export type OnVaultLists = (lists: WorkspaceLists, reason: 'read' | 'change' | 'save') => void;

type ChangedNote = { note: ListedNote; text: string; lists: WorkspaceLists };

const toUri = ({ workspace, path }: { workspace: string; path: string }) => formatResourceUri({ scheme: 'vault', vaultId: workspace, path });
const toSaved = ({ note, text, lists }: ChangedNote): SavedNote => ({ kind: 'vault', document: toDocumentSummary(note, text, lists) });

function toWritten(changed: ChangedNote): WrittenNote {
  const { note: { id, title, path, revision }, lists: { workspace } } = changed;
  return { note: { provider: 'vault', workspace: null, id }, uri: toUri({ workspace, path }), title, revision, saved: toSaved(changed) };
}

/** The active folder is that of the window which last opened one, so it is never a stand-in. */
function requireFolder(workspace: string | null) {
  if (workspace === null) throw new Error('The Local Vault needs its folder.');
  return workspace;
}

/** The notes of `hackdesk.vault`. A workspace is a folder's id. Its subfolders go by name. */
export function createVaultProvider(vault: WorkspaceProvider, onLists: OnVaultLists = () => undefined): NoteProvider {
  async function list(workspace: string | null) {
    const lists = await vault.list(requireFolder(workspace));
    onLists(lists, 'read');
    return lists;
  }
  async function change<T extends { lists: WorkspaceLists }>(operation: Promise<T>, reason: 'change' | 'save' = 'change') {
    const changed = await operation;
    onLists(changed.lists, reason);
    return changed;
  }

  return {
    list,
    listNotes: async (workspace) => ({ source: 'remote', data: listVaultNotes(await list(workspace)) }),
    listFolders: async (workspace) => ({ source: 'remote', data: listVaultFolders(await list(workspace)) }),
    async find(uri) {
      const ref = parseResourceUri(uri);
      const id = ref?.scheme === 'vault' ? await vault.find(ref.vaultId, ref.path) : null;
      return id === null ? null : { provider: 'vault', workspace: null, id };
    },
    async getUri({ id }) {
      const place = await vault.locate(id);
      return place && toUri(place);
    },
    async read({ id }) {
      const { title, text, revision } = await vault.read(id);
      return { title, content: text, revision };
    },
    async write({ id }, { title, content, base }) {
      if (!base.revision) throw new Error(LOCAL_NOTE_CHANGED_MESSAGE);
      // The title is the file's name, so it is given only to rename it.
      const isRenamed = base.title !== undefined && title !== base.title;
      return toWritten(await change(vault.write(id, { ...(isRenamed ? { title } : {}), text: content, revision: base.revision }), 'save'));
    },
    create: async ({ workspace, folder }, { title, content }) => (
      toWritten(await change(vault.create(requireFolder(workspace), { title, text: content, folder })))
    ),
    moveNote: async ({ id }, folder, title) => toSaved(await change(vault.moveNote(id, folder, title))),
    async deleteNote({ id }) {
      await change(vault.delete(id));
    },
    async addImage({ id }, image) {
      const { link } = await change(vault.addImage(id, image));
      return { link };
    },
    async createFolder(workspace, { name, parent }) {
      const { id } = await change(vault.createFolder(requireFolder(workspace), { name, parent }));
      return { id };
    },
    async importFolder(workspace, folder) {
      const { id } = await change(vault.importFolder(workspace, folder));
      return { id };
    },
    async updateFolder(workspace, folder, { name }) {
      const { id } = await change(vault.updateFolder(requireFolder(workspace), folder, { name }));
      return { id };
    },
    async moveFolder(workspace, folder, { from, to }) {
      if (from === to) return { id: folder };
      const { id } = await change(vault.moveFolder(requireFolder(workspace), folder, to));
      return { id };
    },
    async deleteFolder(workspace, folder) {
      await change(vault.deleteFolder(requireFolder(workspace), folder));
    },
    revealNote: ({ id }) => vault.revealNote(id),
    revealFolder: (workspace, folder) => vault.revealFolder(workspace, folder),
    getFiles: (workspace, items) => vault.getFiles(workspace, items),
    copyFiles: (workspace, items) => vault.copyFiles(workspace, items),
  };
}
