import { definePlugin, type WorkspaceLists } from '@hackdesk/plugin/main/proposed';

import {
  VAULT_SIZE_LIMIT,
  addImage,
  createFolder,
  createNote,
  findNoteId,
  importFolder,
  locateNote,
  measureVault,
  moveFolder,
  moveNote,
  readImage,
  readNote,
  readNotesForIndex,
  readVaultIdentity,
  renameFolder,
  withFolderPath,
  withNotePath,
  revealVault,
  scanVault,
  scanVaultById,
  trashFolder,
  trashNote,
  writeNote,
} from './files';
import { toFolderPath, toListedNote, toLists, toParentPath } from './lists';
import type { DocumentChange, FolderChange, VaultSnapshot } from './types';
import { watchVault, type VaultWatcher } from './watch';

/** The Local Vault: Markdown files in the folders the user added in Settings. */
export default definePlugin((hd) => {
  const { files, folders: { list: folders }, log, providers } = hd.proposed;
  /** One for each folder that was read, by its path. A window can show several, so each is followed, not only the open one. */
  const watchers = new Map<string, VaultWatcher>();
  /** Where each folder that was read is, by the id in its manifest. */
  const roots = new Map<string, string>();
  let closedFolders = 0;

  /** Follows a folder from now on, and gives what a scan found in it. */
  function follow(snapshot: VaultSnapshot): WorkspaceLists {
    const { vaultId, rootPath } = snapshot;
    roots.set(vaultId, rootPath);
    if (!watchers.has(rootPath)) watchers.set(rootPath, watchVault(rootPath, (changed) => vault.changed(toLists(changed)), log));
    return toLists(snapshot);
  }

  /** Makes a change without hearing of it from the watchers, and gives what the folder holds then. */
  async function change<T extends { snapshot: VaultSnapshot }>(operation: Promise<T>) {
    // Which folder it is in is only known afterwards, so every watcher holds its own events.
    const paused = [...watchers.values()];
    const closedBefore = closedFolders;
    let failed = true;
    for (const watcher of paused) watcher.pause();
    try {
      const { snapshot, ...result } = await operation;
      if (closedFolders !== closedBefore) throw new Error('The active local vault changed while the operation was running.');
      const lists = follow(snapshot);
      failed = false;
      return { ...result, lists };
    } finally {
      for (const watcher of paused) watcher.resume(failed);
    }
  }
  async function changeNote(operation: Promise<DocumentChange>) {
    const { document, lists } = await change(operation);
    return { note: toListedNote(document), text: document.content, lists };
  }
  async function changeFolder(operation: Promise<FolderChange>) {
    const { folder: { id }, lists } = await change(operation);
    return { id, lists };
  }

  const vault = providers.register('vault', {
    list: async (workspace) => follow(await scanVaultById(folders, workspace)),
    async getWorkspace(id) {
      const folder = (await folders()).find((candidate) => candidate.id === id);
      return folder ? (await readVaultIdentity(folder.path))?.vaultId ?? null : null;
    },

    async measureFolder(path) {
      const { notes, exceedsLimit } = await measureVault(path);
      return { notes, exceedsLimit, limit: VAULT_SIZE_LIMIT };
    },
    openFolder: async (path) => follow(await scanVault(path)),
    async closeFolder(path) {
      // A change still being made there must not bring its watcher back.
      closedFolders += 1;
      const folder = await readVaultIdentity(path);
      if (!folder) return null;
      watchers.get(folder.rootPath)?.close();
      watchers.delete(folder.rootPath);
      if (roots.get(folder.vaultId) === folder.rootPath) roots.delete(folder.vaultId);
      return folder.vaultId;
    },

    find: (vaultId, relativePath) => findNoteId(folders, { vaultId, relativePath }),
    async locate(id) {
      const file = await locateNote(folders, id);
      return file && { workspace: file.vaultId, path: file.relativePath };
    },
    async read(id) {
      const { title, content, revision } = await readNote(folders, id);
      return { title, text: content, revision };
    },
    async readMany(workspace, notes) {
      const root = roots.get(workspace);
      return root ? readNotesForIndex(root, notes) : [];
    },
    write: (noteId, { title, text, revision }) => (
      changeNote(writeNote(folders, { noteId, title, content: text, expectedRevision: revision }))
    ),
    create: (vaultId, { title, text, folder }) => (
      changeNote(createNote(folders, { vaultId, title, content: text, parentPath: toParentPath(folder) }))
    ),
    moveNote: (noteId, folder) => changeNote(moveNote(folders, { noteId, parentPath: toParentPath(folder) })),
    delete: (noteId) => change(trashNote(folders, { noteId }, files.trash)),

    createFolder: (vaultId, { name, parent }) => (
      changeFolder(createFolder(folders, { vaultId, name, parentPath: toParentPath(parent) }))
    ),
    importFolder: (vaultId, { path, parent }) => (
      changeFolder(importFolder(folders, { vaultId, path, parentPath: toParentPath(parent) }))
    ),
    updateFolder: async (vaultId, id, { name }) => (
      changeFolder(renameFolder(folders, { vaultId, relativePath: toFolderPath(id), name }))
    ),
    moveFolder: async (vaultId, id, parent) => (
      change(moveFolder(folders, { vaultId, relativePath: toFolderPath(id), parentPath: toParentPath(parent) }))
    ),
    deleteFolder: async (vaultId, id) => change(trashFolder(folders, { vaultId, relativePath: toFolderPath(id) }, files.trash)),

    addImage: (noteId, { fileName, bytes }) => change(addImage(folders, { noteId, fileName, bytes })),
    readImage: ({ workspace, id, path, link }) => readImage(folders, { vaultId: workspace, noteId: id, relativePath: path, link }),

    revealNote: (id) => withNotePath(folders, id, files.show),
    revealFolder: async (vaultId, id) => (
      id === null ? revealVault(folders, vaultId, files.open) : withFolderPath(folders, { vaultId, relativePath: toFolderPath(id) }, files.show)
    ),
    copyFiles: async (vaultId, { notes, folders: folderIds }) => {
      const paths: string[] = [];
      const addPath = (path: string) => { paths.push(path); };
      for (const id of folderIds) await withFolderPath(folders, { vaultId, relativePath: toFolderPath(id) }, addPath);
      for (const id of notes) await withNotePath(folders, id, addPath);
      await files.copy(paths);
    },
  });

  hd.onStop(() => {
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  });
});
