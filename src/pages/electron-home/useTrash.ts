import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { callCancellable } from '@/lib/cancellable-requests';
import { getHackDeskAPI, type RestoreTrashFailureReason, type RestoreTrashResult, type TrashedNoteSummary } from '@/lib/electron-api';
import { stripIpcErrorPrefix } from '@/lib/note-errors';

import type { WorkspaceScope } from './types';

/** The most note ids one restore request carries. A larger selection is sent in batches. */
export const RESTORE_BATCH_SIZE = 100;

export const RESTORE_FAILURE_MESSAGES: Record<RestoreTrashFailureReason, string> = {
  NOT_FOUND: 'Already removed or restored.',
  PERMISSION_DENIED: 'You can’t restore this note.',
  INTERNAL_ERROR: 'HackMD couldn’t restore it. Try again.',
  UNKNOWN: 'HackMD didn’t restore it. Try again.',
};

export const trashKeys = {
  list: ['electron', 'hackmd', 'trash'] as const,
};

export function trashListQueryKey(teamPath: string | null) {
  return [...trashKeys.list, teamPath] as const;
}

export function trashTeamPathForScope(scope: WorkspaceScope): string | null | undefined {
  if (scope.type === 'personal') return null;
  if (scope.type === 'team') return scope.teamPath;
  return undefined;
}

function requireApi() {
  const api = getHackDeskAPI();
  if (!api) throw new Error('The trash needs the HackDesk desktop app.');
  return api;
}

export function getTrashErrorMessage(error: unknown) {
  return error instanceof Error ? stripIpcErrorPrefix(error.message) : 'Could not load the trash.';
}

export function useTrashList(enabled: boolean, teamPath: string | null) {
  return useQuery({
    queryKey: trashListQueryKey(teamPath),
    enabled,
    queryFn: ({ signal }) => callCancellable(requireApi(), signal, 'hackmd', 'listTrash', teamPath),
  });
}

export function getRestoredIds(result: RestoreTrashResult) {
  return Object.entries(result).flatMap(([noteId, outcome]) => (outcome.status === 'success' ? [noteId] : []));
}

/** Restores notes. */
export function useRestoreNotes(scope: WorkspaceScope) {
  const queryClient = useQueryClient();
  const teamPath = trashTeamPathForScope(scope);
  const listKey = teamPath === undefined ? null : trashListQueryKey(teamPath);
  return useMutation({
    mutationFn: async (noteIds: string[]) => {
      const { providers } = requireApi();
      const result: RestoreTrashResult = {};
      for (let start = 0; start < noteIds.length; start += RESTORE_BATCH_SIZE) {
        try {
          Object.assign(result, await providers.call('hackmd', 'restoreNotes', teamPath ?? null, noteIds.slice(start, start + RESTORE_BATCH_SIZE)));
        } catch (error) {
          if (start === 0) throw error;
          // Earlier batches went through, so report the rest as failed instead of losing those results.
          for (const noteId of noteIds.slice(start)) result[noteId] = { status: 'failure', reason: 'UNKNOWN' };
          break;
        }
      }
      return result;
    },
    onSuccess: (result) => {
      const restored = new Set(getRestoredIds(result));
      if (restored.size === 0) return;
      if (listKey) {
        queryClient.setQueryData<TrashedNoteSummary[]>(
          listKey,
          (notes) => notes?.filter((note) => !restored.has(note.id)),
        );
      }
    },
  });
}
