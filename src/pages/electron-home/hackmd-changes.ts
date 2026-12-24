import type { Mutation, QueryClient } from '@tanstack/react-query';

import type { HackDeskElectronAPI, HackmdChange, NoteSummary, RepositoryValue } from '@/lib/electron-api';

import { getFolderOrderQueryKey, getFoldersQueryKey, getWorkspaceQueryKey, historyQueryKey } from './repository';
import type { WorkspaceScope } from './types';
import { cacheSavedNote } from './useElectronNoteMutations';
import { trashListQueryKey } from './useTrash';

/** While one of these runs, this window shows its result already, or still has the deleted note open. */
const HOLDS_CHANGES = new Set<unknown>(['move-note', 'move-folder', 'delete-note']);
const holdsChanges = ({ options: { mutationKey } }: Mutation) => mutationKey?.[1] === 'workspace-mutation' && HOLDS_CHANGES.has(mutationKey[2]);

/** Shows the changed note, and returns what to read again. */
function applyChange(queryClient: QueryClient, { workspace, note, lists = [], noteIds = [] }: HackmdChange): (readonly unknown[])[] {
  const scope: WorkspaceScope = workspace === null ? { type: 'personal', label: '' } : { type: 'team', label: '', teamPath: workspace };
  const notesKey = getWorkspaceQueryKey(scope);
  let readsNotes = lists.includes('notes');
  if (note) {
    const list = queryClient.getQueryState<RepositoryValue<NoteSummary[]>>(notesKey);
    cacheSavedNote(queryClient, list?.data ? scope : null, note, { id: note.id, teamPath: workspace });
    // A list on its way may have been read before the change.
    readsNotes ||= list?.fetchStatus === 'fetching';
  }
  return [
    ...(readsNotes ? [notesKey] : []),
    ...(lists.includes('folders') ? [getFoldersQueryKey(scope), getFolderOrderQueryKey(scope)] : []),
    ...(lists.includes('trash') ? [trashListQueryKey(workspace), historyQueryKey] : []),
    ...noteIds.map((id) => ['electron', 'hackmd', 'note', workspace, id]),
  ];
}

/**
 * Shows what this window or another one changed on HackMD. The main process tells every window, so nothing
 * that makes a change needs to know which lists show it. Returns the unsubscribe.
 */
export function watchHackmdChanges(queryClient: QueryClient, hackmd: HackDeskElectronAPI['hackmd']): () => void {
  let waiting: HackmdChange[] = [];
  const apply = () => {
    if (waiting.length === 0 || queryClient.isMutating({ predicate: holdsChanges }) > 0) return;
    const changes = waiting;
    waiting = [];
    const queryKeys = new Map(changes.flatMap((change) => applyChange(queryClient, change)).map((key) => [JSON.stringify(key), key]));
    for (const queryKey of queryKeys.values()) void queryClient.invalidateQueries({ queryKey });
  };
  const stopChanges = hackmd.onDidChange?.((change) => {
    waiting.push(change);
    apply();
  });
  const stopMutations = queryClient.getMutationCache().subscribe(apply);
  return () => {
    stopChanges?.();
    stopMutations();
  };
}
