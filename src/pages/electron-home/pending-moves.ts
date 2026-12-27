import { useMemo } from 'react';
import { useMutationState, type QueryClient } from '@tanstack/react-query';

import { moveListedFolder } from '@/core/providers/folder-order';
import type { FolderPathSummary, FolderSummary, NoteSummary, RepositoryValue } from '@/lib/electron-api';
import type { FolderDropOperation } from '@/lib/hackmd-folder-dnd';

import { getFoldersQueryKey, getScopeStorageKey, getWorkspaceQueryKey } from './repository';
import type { WorkspaceScope } from './types';

/** `title` is what the note is called there, when that isn't what it is called now. */
export type NoteMove = { note: NoteSummary; targetFolderId: string | null; title?: string };

/** A move of this window that is on its way to HackMD. */
export type PendingMove = { name: 'move-note'; variables: NoteMove } | { name: 'move-folder'; variables: FolderDropOperation };

type Lists = {
  notes?: RepositoryValue<NoteSummary[]>;
  folders?: RepositoryValue<FolderSummary[]>;
};

function withData<T>(value: RepositoryValue<T> | undefined, change: (data: T) => T) {
  return value?.data ? { ...value, data: change(value.data) } : value;
}

/** The folders from the top to `folderId`, or null when it is not in the list. */
function getFolderPaths(folders: FolderPathSummary[], folderId: string | null) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  if (folderId !== null && !byId.has(folderId)) return null;
  const path: FolderPathSummary[] = [];
  for (let folder = byId.get(folderId ?? ''); folder && !path.includes(folder); folder = byId.get(folder.parentId ?? '')) path.unshift(folder);
  return path;
}

/** The lists as they are once `move` is done. They can have it already. */
function applyMove(lists: Lists, move: PendingMove): Lists {
  if (move.name === 'move-folder') {
    const { folderId, ...place } = move.variables;
    return { ...lists, folders: withData(lists.folders, (folders) => moveListedFolder(folders, folderId, place)) };
  }
  const { note: { id }, targetFolderId } = move.variables;
  const folderPaths = getFolderPaths(lists.folders?.data ?? [], targetFolderId);
  return folderPaths ? { ...lists, notes: withData(lists.notes, (notes) => notes.map((note) => (note.id === id ? { ...note, folderPaths } : note))) } : lists;
}

/** The lists HackMD gave, with this window's moves that aren't done yet. A move that fails just stops being shown. */
export function useListsWithMoves(scope: WorkspaceScope, { notes, folders }: Lists): Lists {
  const moves = useMutationState({
    filters: { status: 'pending', predicate: ({ options: { mutationKey } }) => mutationKey?.[1] === 'workspace-mutation' && (mutationKey[2] === 'move-note' || mutationKey[2] === 'move-folder') },
    select: ({ options: { mutationKey }, state }) => ({
      scopeKey: mutationKey?.[3],
      move: { name: mutationKey?.[2], variables: (state.variables as { variables: unknown }).variables } as PendingMove,
    }),
  });
  const scopeKey = getScopeStorageKey(scope);
  return useMemo(() => (
    moves.filter((entry) => entry.scopeKey === scopeKey).reduce<Lists>((lists, { move }) => applyMove(lists, move), { notes, folders })
  ), [moves, scopeKey, notes, folders]);
}

/** Keeps a finished move in the lists until HackMD gives newer ones. */
export function keepMove(queryClient: QueryClient, scope: WorkspaceScope, move: PendingMove) {
  const keys = { notes: getWorkspaceQueryKey(scope), folders: getFoldersQueryKey(scope) };
  const before: Lists = { notes: queryClient.getQueryData(keys.notes), folders: queryClient.getQueryData(keys.folders) };
  const after = applyMove(before, move);
  for (const name of ['notes', 'folders'] as const) {
    if (after[name] !== before[name]) queryClient.setQueryData(keys[name], after[name]);
  }
}
