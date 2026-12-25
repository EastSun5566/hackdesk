import { queryOptions, type Query, type QueryClient } from '@tanstack/react-query';

import type { WorkspaceLists } from '@/core/providers/note-provider';
import { withSavedNote, type LocalDocumentSummary } from '@/core/providers/vault-lists';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

const vaultListsQueryKey = ['electron', 'local-vault', 'lists'] as const;

/** `folderId` is the folder's id in the settings, which is known before the folder is read. */
export function getVaultListsQueryKey(folderId: string | null) {
  return [...vaultListsQueryKey, folderId] as const;
}

/** What a folder of the Local Vault holds. The main process tells of every change after it has read it once. */
export function vaultListsQuery(api: HackDeskElectronAPI | undefined, folderId: string | null) {
  return queryOptions({
    queryKey: getVaultListsQueryKey(folderId),
    networkMode: 'always',
    queryFn: async ({ client }): Promise<WorkspaceLists> => {
      if (!api || folderId === null) throw new Error('Electron API is unavailable.');
      const getCached = () => client.getQueryData<WorkspaceLists>(getVaultListsQueryKey(folderId));
      const before = getCached();
      const lists = await api.providers.call('vault', 'list', folderId);
      // What the main process told of meanwhile is newer.
      const now = getCached();
      return now && now !== before ? now : lists;
    },
  });
}

export function getLocalVaultDocumentQueryKey(noteId: string, vaultId?: string) {
  return ['electron', 'local-vault', 'note', vaultId ?? null, noteId] as const;
}

const ofFolder = (workspace: string) => ({
  queryKey: vaultListsQueryKey,
  predicate: ({ state }: Query) => (state.data as WorkspaceLists | undefined)?.workspace === workspace,
});

/** Shows what a folder holds now, wherever this window shows that folder. */
export function cacheVaultLists(queryClient: QueryClient, lists: WorkspaceLists) {
  queryClient.setQueriesData<WorkspaceLists>(ofFolder(lists.workspace), lists);
}

/** Shows a note as it was saved, also in the lists of its folder: a newer file there is another program's change. */
export function cacheSavedVaultNote(queryClient: QueryClient, note: LocalDocumentSummary) {
  queryClient.setQueryData(getLocalVaultDocumentQueryKey(note.id, note.localVaultId), note);
  queryClient.setQueriesData<WorkspaceLists>(ofFolder(note.localVaultId), (lists) => lists && withSavedNote(lists, note));
}

async function readMovedNotesAgain(queryClient: QueryClient, lists: WorkspaceLists, before?: WorkspaceLists) {
  const notes = new Map(lists.notes.map((note) => [note.id, note]));
  const previousPaths = new Map(before?.notes.map((note) => [note.id, note.path]));
  const queries = queryClient.getQueryCache().findAll({ queryKey: ['electron', 'local-vault', 'note', lists.workspace] });
  await Promise.all(queries.map(async (query) => {
    const id = String(query.queryKey[4]);
    const note = notes.get(id);
    const oldPath = (query.state.data as LocalDocumentSummary | undefined)?.localRelativePath || previousPaths.get(id);
    // A note that left the folder is read again so a deletion is reported instead of showing stale content.
    const removed = !note && previousPaths.has(id);
    if (!removed && (!note || !oldPath || note.path === oldPath)) return;
    await queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
    await queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
  }));
}

/**
 * Reads a note again once it moved or left its folder, wherever the folder's new lists come from. Lists
 * already cached are taken in when it starts. Returns the unsubscribe.
 */
export function watchVaultLists(queryClient: QueryClient): () => void {
  const last = new Map<string, WorkspaceLists>();
  const take = (query: Query) => {
    const lists = query.state.data as WorkspaceLists | undefined;
    if (!lists) return;
    const before = last.get(lists.workspace);
    if (before === lists) return;
    last.set(lists.workspace, lists);
    void readMovedNotesAgain(queryClient, lists, before);
  };
  const cache = queryClient.getQueryCache();
  const isLists = ({ queryKey }: Query) => vaultListsQueryKey.every((part, index) => queryKey[index] === part);
  for (const query of cache.getAll()) if (isLists(query)) take(query);
  return cache.subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success' && isLists(event.query)) take(event.query);
  });
}
