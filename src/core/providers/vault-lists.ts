import type { DocumentSummary, FolderSummary, NoteSummary } from '@/lib/electron-api';
import { compareFolderNames } from '@/lib/hackmd-folders';
import type { LocalDocument, LocalVaultSnapshot } from '@/lib/local-vault';

import type { ListedFolder, ListedNote, WorkspaceLists } from './note-provider';

export type LocalNoteListSummary = NoteSummary & {
  localVaultId: string;
  localRelativePath: string;
  localRevision: string;
};

export type LocalDocumentSummary = DocumentSummary & Pick<LocalNoteListSummary, 'localVaultId' | 'localRelativePath' | 'localRevision'>;

/** The version of a Local Vault's note, which a note of another place has none of. */
export function getLocalRevision(note: object | null | undefined): string | undefined {
  const revision = (note as Partial<LocalNoteListSummary> | null | undefined)?.localRevision;
  return typeof revision === 'string' ? revision : undefined;
}

const getFolderId = (relativePath: string) => `local-folder:${relativePath}`;
const toFolderIdOrNone = (relativePath: string | null) => (relativePath ? getFolderId(relativePath) : null);

/** The path in a Local Vault folder's id, or null for any other id. */
export function getLocalFolderPathFromFolderId(folderId: string | null | undefined) {
  const prefix = getFolderId('');
  return folderId?.startsWith(prefix) ? folderId.slice(prefix.length) : null;
}

/** What a scan of a folder found, as windows get it. */
export function toVaultLists({ vaultId, notes, folders, skippedFiles = [] }: LocalVaultSnapshot): WorkspaceLists {
  return {
    workspace: vaultId,
    notes: notes.map(({ id, title, relativePath, parentPath, createdAtMillis, updatedAtMillis, revision }) => (
      { id, title, path: relativePath, folder: toFolderIdOrNone(parentPath), createdAtMillis, updatedAtMillis, revision }
    )),
    folders: folders.map(({ id, name, parentPath, createdAtMillis, updatedAtMillis }) => (
      { id, name, parent: toFolderIdOrNone(parentPath), createdAtMillis, updatedAtMillis }
    )),
    skippedFiles,
  };
}

function toFolderSummary({ id, name, parent, createdAtMillis, updatedAtMillis }: ListedFolder): FolderSummary {
  return { id, name, description: null, icon: null, color: null, parentId: parent, clientId: null, createdAtMillis, updatedAtMillis };
}

/** Finds the folders from the top to one, each only once however many notes are in it. */
function createFolderPaths(folders: readonly ListedFolder[]) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const paths = new Map<string, FolderSummary[]>();
  const find = (id: string | null): FolderSummary[] => {
    const known = id === null ? [] : paths.get(id);
    if (known || id === null) return known ?? [];
    const relativePath = getLocalFolderPathFromFolderId(id) ?? '';
    const end = relativePath.lastIndexOf('/');
    // A folder can be made after its parent was listed.
    const folder = byId.get(id) ?? {
      id, name: relativePath.slice(end + 1), parent: toFolderIdOrNone(relativePath.slice(0, Math.max(0, end))), createdAtMillis: null, updatedAtMillis: null,
    };
    const path = [...find(folder.parent), toFolderSummary(folder)];
    paths.set(id, path);
    return path;
  };
  return find;
}

function toNoteSummary(note: ListedNote, workspace: string, folderPaths: FolderSummary[]): LocalNoteListSummary {
  return {
    id: note.id,
    title: note.title,
    description: note.path,
    tags: [],
    updatedAtMillis: note.updatedAtMillis,
    createdAtMillis: note.createdAtMillis,
    publishedAtMillis: null,
    tagsUpdatedAtMillis: null,
    titleUpdatedAtMillis: null,
    content: null,
    publishLink: '',
    shortId: note.path,
    permalink: null,
    provider: 'vault',
    // The id is enough: HackDesk looks for it in every folder.
    workspace: null,
    userPath: null,
    publishType: 'view',
    readPermission: 'owner',
    writePermission: 'owner',
    lastChangeUser: null,
    folderPaths,
    localVaultId: workspace,
    localRelativePath: note.path,
    localRevision: note.revision,
  };
}

/** The note with this id, as its folder lists it now. */
export function findVaultNote(lists: WorkspaceLists, id: string): LocalNoteListSummary | null {
  const note = lists.notes.find((candidate) => candidate.id === id);
  return note ? toNoteSummary(note, lists.workspace, createFolderPaths(lists.folders)(note.folder)) : null;
}

/** A note HackDesk has just written, with the lists of its folder from after that. */
export function toDocumentSummary({ content, ...document }: LocalDocument, lists: WorkspaceLists): LocalDocumentSummary {
  const note = {
    id: document.id, title: document.title, path: document.relativePath, folder: toFolderIdOrNone(document.parentPath),
    createdAtMillis: document.createdAtMillis, updatedAtMillis: document.updatedAtMillis, revision: document.revision,
  };
  return { ...toNoteSummary(note, lists.workspace, createFolderPaths(lists.folders)(note.folder)), content };
}

/** The lists once a note in them was saved, which its folder's next lists confirm. */
export const withSavedNote = (lists: WorkspaceLists, note: LocalDocumentSummary): WorkspaceLists => ({
  ...lists,
  notes: lists.notes.map((listed) => (listed.id === note.id ? {
    ...listed, title: note.title, path: note.localRelativePath, folder: note.folderPaths.at(-1)?.id ?? null,
    revision: note.localRevision ?? listed.revision, updatedAtMillis: note.updatedAtMillis,
  } : listed)),
});

type IsShown = (relativePath: string) => boolean;

export function listVaultNotes({ workspace, notes, folders }: WorkspaceLists, isShown: IsShown = () => true) {
  const getFolderPath = createFolderPaths(folders);
  return notes.filter(({ path }) => isShown(path)).map((note) => toNoteSummary(note, workspace, getFolderPath(note.folder)));
}

/** By name. */
export const listVaultFolders = ({ folders }: WorkspaceLists, isShown: IsShown = () => true) => (
  folders.filter(({ id }) => isShown(getLocalFolderPathFromFolderId(id) ?? '')).map(toFolderSummary).sort(compareFolderNames)
);
