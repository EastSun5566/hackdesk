import type { Mutation, QueryClient } from '@tanstack/react-query';

import type { WorkspaceChange } from '@/core/providers/note-provider';
import type { HackDeskElectronAPI, NoteSummary, RepositoryValue } from '@/lib/electron-api';

import { cacheVaultLists } from './local-vault-query';
import { getFoldersQueryKey, getNoteQueryKey, getPluginNotesQueryKey, getWorkspaceQueryKey, historyQueryKey } from './repository';
import type { WorkspaceScope } from './types';
import { cacheSavedNote } from './useElectronNoteMutations';
import { trashListQueryKey } from './useTrash';

/**
 * A folder move is two changes, and several notes can be moved at once, to read the lists once for. While a note is
 * deleted, it is still open here.
 */
const HOLDS_CHANGES = new Set<unknown>(['move-folder', 'move-note', 'delete-note']);
const holdsChanges = ({ options: { mutationKey } }: Mutation) => mutationKey?.[1] === 'workspace-mutation' && HOLDS_CHANGES.has(mutationKey[2]);

/** Shows the changed note, and returns what to read again. */
function applyChange(queryClient: QueryClient, provider: string, { workspace, note, lists = [], noteIds = [] }: WorkspaceChange): (readonly unknown[])[] {
  const scope: WorkspaceScope = workspace === null ? { type: 'personal', label: '' } : { type: 'team', label: '', teamPath: workspace };
  const notesKey = getWorkspaceQueryKey(scope);
  let readsNotes = lists.includes('notes');
  if (note) {
    const list = queryClient.getQueryState<RepositoryValue<NoteSummary[]>>(notesKey);
    cacheSavedNote(queryClient, list?.data ? scope : null, note, { provider, workspace, id: note.id });
    // A list on its way may have been read before the change.
    readsNotes ||= list?.fetchStatus === 'fetching';
  }
  return [
    ...(readsNotes ? [notesKey] : []),
    ...(lists.includes('folders') ? [getFoldersQueryKey(scope)] : []),
    ...(lists.includes('trash') ? [trashListQueryKey(workspace), historyQueryKey] : []),
    ...noteIds.map((id) => getNoteQueryKey({ provider, workspace, id })),
  ];
}

/**
 * Shows what this window, another one or another program changed in HackMD, a Local Vault or a plugin's notes. The main process tells every window, so nothing
 * that makes a change needs to know which lists show it. Returns the unsubscribe.
 */
export function watchNoteChanges(queryClient: QueryClient, { providers }: Pick<HackDeskElectronAPI, 'providers'>): () => void {
  let waiting: (() => (readonly unknown[])[])[] = [];
  const apply = () => {
    if (waiting.length === 0 || queryClient.isMutating({ predicate: holdsChanges }) > 0) return;
    const changes = waiting;
    waiting = [];
    const queryKeys = new Map(changes.flatMap((apply) => apply()).map((key) => [JSON.stringify(key), key]));
    for (const queryKey of queryKeys.values()) void queryClient.invalidateQueries({ queryKey });
  };
  const stopChanges = providers?.onDidChange?.((scheme, change) => {
    if (change && 'notes' in change) {
      cacheVaultLists(queryClient, change);
      return;
    }
    waiting.push(() => (change ? applyChange(queryClient, scheme, change) : [getPluginNotesQueryKey(scheme)]));
    apply();
  });
  const stopMutations = queryClient.getMutationCache().subscribe(apply);
  return () => {
    stopChanges?.();
    stopMutations();
  };
}
