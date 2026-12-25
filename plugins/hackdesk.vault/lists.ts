import type { ListedNote, WorkspaceLists } from '@hackdesk/plugin/main/proposed';

import type { VaultNote, VaultSnapshot } from './types';

/** A folder has no id of its own on disk, so its path is in its id. HackDesk's sidebar reads it from there. */
const FOLDER_ID = 'local-folder:';
export const toFolderId = (relativePath: string) => `${FOLDER_ID}${relativePath}`;
const toFolderIdOrNull = (relativePath: string | null) => (relativePath ? toFolderId(relativePath) : null);

/** The path of a folder, or null for no folder. */
export const toParentPath = (folder: string | null) => (folder?.startsWith(FOLDER_ID) ? folder.slice(FOLDER_ID.length) : null);

export function toFolderPath(folder: string) {
  const path = toParentPath(folder);
  if (path === null) throw new Error('That folder is not in the Local Vault.');
  return path;
}

export const toListedNote = ({ id, title, relativePath, parentPath, createdAtMillis, updatedAtMillis, revision }: VaultNote): ListedNote => (
  { id, title, path: relativePath, folder: toFolderIdOrNull(parentPath), createdAtMillis, updatedAtMillis, revision }
);

/** What HackDesk gets of a scan. */
export const toLists = ({ vaultId, notes, folders, skippedFiles }: VaultSnapshot): WorkspaceLists => ({
  workspace: vaultId,
  notes: notes.map(toListedNote),
  folders: folders.map(({ id, name, parentPath, createdAtMillis, updatedAtMillis }) => (
    { id, name, parent: toFolderIdOrNull(parentPath), createdAtMillis, updatedAtMillis }
  )),
  skippedFiles,
});
