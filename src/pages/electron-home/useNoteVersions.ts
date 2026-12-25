import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import { callCancellable } from '@/lib/cancellable-requests';
import {
  getHackDeskAPI,
  type CreateNoteVersionInput,
  type NoteVersionPage,
  type UpdateNoteVersionInput,
} from '@/lib/electron-api';
import { isNoteVersionsUnavailableError, stripIpcErrorPrefix } from '@/lib/note-errors';

const VERSION_PAGE_SIZE = 20;

type Note = Pick<NoteIdentity, 'provider' | 'id'>;

/** Every version query of a note sits under one prefix, so one invalidation refreshes them all. */
export const noteVersionsKeys = {
  all: ({ provider, id }: Note) => ['electron', provider, 'note-versions', id] as const,
  list: (note: Note, namedOnly: boolean) => [...noteVersionsKeys.all(note), 'list', { namedOnly }] as const,
  detail: (note: Note, versionId: string) => [...noteVersionsKeys.all(note), 'detail', versionId] as const,
  diff: (note: Note, versionId: string) => [...noteVersionsKeys.all(note), 'diff', versionId] as const,
};

function requireApi() {
  const api = getHackDeskAPI();
  if (!api) throw new Error('Version history needs the HackDesk desktop app.');
  return api;
}

// "Unavailable" is HackMD's answer for this note, so retrying will not change it.
function retryUnlessUnavailable(failureCount: number, error: Error) {
  return failureCount < 1 && !isNoteVersionsUnavailableError(error.message);
}

export function getVersionErrorMessage(error: unknown) {
  return error instanceof Error ? stripIpcErrorPrefix(error.message) : 'Could not load version history.';
}

export function useNoteVersionList(note: NoteIdentity, namedOnly: boolean, enabled = true) {
  return useInfiniteQuery({
    queryKey: noteVersionsKeys.list(note, namedOnly),
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => (
      callCancellable(requireApi(), signal, note.provider, 'listVersions', toNoteIdentity(note), { namedOnly, page: pageParam, limit: VERSION_PAGE_SIZE })
    ),
    getNextPageParam: (page: NoteVersionPage) => (page.page < page.totalPages ? page.page + 1 : undefined),
    retry: retryUnlessUnavailable,
  });
}

export function useNoteVersionContent(note: NoteIdentity, versionId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: noteVersionsKeys.detail(note, versionId ?? ''),
    enabled: enabled && !!versionId,
    // A saved version never changes.
    staleTime: Infinity,
    queryFn: ({ signal }) => callCancellable(requireApi(), signal, note.provider, 'getVersion', toNoteIdentity(note), versionId!),
    retry: retryUnlessUnavailable,
  });
}

export function useNoteVersionDiff(note: NoteIdentity, versionId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: noteVersionsKeys.diff(note, versionId ?? ''),
    enabled: enabled && !!versionId,
    queryFn: ({ signal }) => (
      callCancellable(requireApi(), signal, note.provider, 'compareVersions', toNoteIdentity(note), `version:${versionId!}`, 'note_content')
    ),
    retry: retryUnlessUnavailable,
  });
}

export function useCreateNoteVersion(note: NoteIdentity) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateNoteVersionInput) => requireApi().providers.call(note.provider, 'createVersion', toNoteIdentity(note), input),
    onSuccess: (result) => {
      if (result.status === 'created') {
        void queryClient.invalidateQueries({ queryKey: noteVersionsKeys.all(note) });
      }
    },
  });
}

export function useUpdateNoteVersion(note: NoteIdentity) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ versionId, input }: { versionId: string; input: UpdateNoteVersionInput }) => (
      requireApi().providers.call(note.provider, 'updateVersion', toNoteIdentity(note), versionId, input)
    ),
    // Settled, not success: a 422 means the list is out of date too.
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteVersionsKeys.all(note) }),
  });
}
