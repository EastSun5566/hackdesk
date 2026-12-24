import { useMemo } from 'react';
import { useMutationState, type QueryClient } from '@tanstack/react-query';

import { placeFolder } from '@/core/providers/folder-order';
import type { FolderOrder, FolderPathSummary, FolderSummary, NoteSummary, RepositoryValue } from '@/lib/electron-api';
import type { FolderDropOperation } from '@/lib/hackmd-folder-dnd';

import { getFolderOrderQueryKey, getFoldersQueryKey, getScopeStorageKey, getWorkspaceQueryKey } from './repository';
import type { WorkspaceScope } from './types';

export type NoteMove = { note: NoteSummary; targetFolderId: string | null };

/** A move of this window that is on its way to HackMD. */
export type PendingMove = { name: 'move-note'; variables: NoteMove } | { name: 'move-folder'; variables: FolderDropOperation };

type Lists = {
  notes?: RepositoryValue<NoteSummary[]>;
  folders?: RepositoryValue<FolderSummary[]>;
  folderOrder?: RepositoryValue<FolderOrder>;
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
    return {
      ...lists,
      folders: withData(lists.folders, (folders) => folders.map((folder) => (folder.id === folderId ? { ...folder, parentId: place.to } : folder))),
      folderOrder: withData(lists.folderOrder, (order) => placeFolder(order, folderId, place)),
    };
  }
  const { note: { id }, targetFolderId } = move.variables;
  const folderPaths = getFolderPaths(lists.folders?.data ?? [], targetFolderId);
  return folderPaths ? { ...lists, notes: withData(lists.notes, (notes) => notes.map((note) => (note.id === id ? { ...note, folderPaths } : note))) } : lists;
}

/** The lists HackMD gave, with this window's moves that aren't done yet. A move that fails just stops being shown. */
export function useListsWithMoves(scope: WorkspaceScope, { notes, folders, folderOrder }: Lists): Lists {
  const moves = useMutationState({
    filters: { status: 'pending', predicate: ({ options: { mutationKey } }) => mutationKey?.[1] === 'workspace-mutation' && (mutationKey[2] === 'move-note' || mutationKey[2] === 'move-folder') },
    select: ({ options: { mutationKey }, state }) => ({
      scopeKey: mutationKey?.[3],
      move: { name: mutationKey?.[2], variables: (state.variables as { variables: unknown }).variables } as PendingMove,
    }),
  });
  const scopeKey = getScopeStorageKey(scope);
  return useMemo(() => (
    moves.filter((entry) => entry.scopeKey === scopeKey).reduce<Lists>((lists, { move }) => applyMove(lists, move), { notes, folders, folderOrder })
  ), [moves, scopeKey, notes, folders, folderOrder]);
}

/** Keeps a finished move in the lists until HackMD gives newer ones. */
export function keepMove(queryClient: QueryClient, scope: WorkspaceScope, move: PendingMove) {
  const keys = { notes: getWorkspaceQueryKey(scope), folders: getFoldersQueryKey(scope), folderOrder: getFolderOrderQueryKey(scope) };
  const before: Lists = {
    notes: queryClient.getQueryData(keys.notes), folders: queryClient.getQueryData(keys.folders), folderOrder: queryClient.getQueryData(keys.folderOrder),
  };
  const after = applyMove(before, move);
  for (const name of ['notes', 'folders', 'folderOrder'] as const) {
    if (after[name] !== before[name]) queryClient.setQueryData(keys[name], after[name]);
  }
}
