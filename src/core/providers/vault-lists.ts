import type { FolderSummary, NoteSummary } from '@/lib/electron-api';
import { compareFolderNames } from '@/lib/hackmd-folders';
import type { LocalFolder, LocalNoteSummary, LocalVaultSnapshot } from '@/lib/local-vault';

export type LocalNoteListSummary = NoteSummary & {
  localVaultId: string;
  localRelativePath: string;
  localRevision: string;
};

/** The version of a Local Vault's note, which a note of another place has none of. */
export function getLocalRevision(note: object | null | undefined): string | undefined {
  const revision = (note as Partial<LocalNoteListSummary> | null | undefined)?.localRevision;
  return typeof revision === 'string' ? revision : undefined;
}

function getFolderId(relativePath: string) {
  return `local-folder:${relativePath}`;
}

function getFolderPath(snapshot: LocalVaultSnapshot, parentPath: string | null) {
  if (!parentPath) {
    return [];
  }

  const parts = parentPath.split('/');
  const paths: FolderSummary[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const relativePath = parts.slice(0, index + 1).join('/');
    const folder = snapshot.folders.find((candidate) => candidate.relativePath === relativePath);
    paths.push(toFolderSummary(folder ?? {
      id: getFolderId(relativePath),
      name: parts[index],
      relativePath,
      parentPath: index === 0 ? null : parts.slice(0, index).join('/'),
      createdAtMillis: null,
      updatedAtMillis: null,
    }));
  }

  return paths;
}

function toFolderSummary(folder: LocalFolder): FolderSummary {
  return {
    id: folder.id,
    name: folder.name,
    description: null,
    icon: null,
    color: null,
    parentId: folder.parentPath ? getFolderId(folder.parentPath) : null,
    clientId: null,
    createdAtMillis: folder.createdAtMillis,
    updatedAtMillis: folder.updatedAtMillis,
  };
}

export function toNoteSummary(note: LocalNoteSummary, snapshot: LocalVaultSnapshot): LocalNoteListSummary {
  const folderPaths = getFolderPath(snapshot, note.parentPath);

  return {
    id: note.id,
    title: note.title,
    description: note.relativePath,
    tags: [],
    updatedAtMillis: note.updatedAtMillis,
    createdAtMillis: note.createdAtMillis,
    publishedAtMillis: null,
    tagsUpdatedAtMillis: null,
    titleUpdatedAtMillis: null,
    content: null,
    publishLink: '',
    shortId: note.relativePath,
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
    localVaultId: snapshot.vaultId,
    localRelativePath: note.relativePath,
    localRevision: note.revision,
  };
}

type IsShown = (entry: { relativePath: string }) => boolean;

export const listVaultNotes = (snapshot: LocalVaultSnapshot, isShown: IsShown = () => true) => (
  snapshot.notes.filter(isShown).map((note) => toNoteSummary(note, snapshot))
);

/** By name. */
export const listVaultFolders = ({ folders }: LocalVaultSnapshot, isShown: IsShown = () => true) => (
  folders.filter(isShown).map(toFolderSummary).sort(compareFolderNames)
);
