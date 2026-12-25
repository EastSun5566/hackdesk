import { keepPreviousData, useQueries } from '@tanstack/react-query';
import { useMemo, useRef } from 'react';

import type { HackDeskElectronAPI } from '@/lib/electron-api';
import { buildHackmdFolderTree, type FolderTree } from '@/lib/hackmd-folders';

import { toShownVaultLists } from './local-vault-adapter';
import { vaultListsQuery } from './local-vault-query';
import type { WorkspaceFolderTree } from './FolderNavigator';
import { localVaultFolderName } from './workspace-root-labels';
import { useShowHiddenFiles } from './hidden-files-preference';

const EMPTY_TREE: FolderTree = buildHackmdFolderTree([], []);

/**
 * Lists every folder in the open working set, in the set's stored order, so opening one never moves
 * it. The active folder is a placeholder: the navigator shows the live session tree there. The rest
 * are read without becoming active.
 */
export function useWorkspaceFolderTrees({
  api,
  openVaultId,
  activeVaultId,
  enabled,
  vaultIds,
  vaults,
}: {
  api: HackDeskElectronAPI | undefined;
  /** The open folder's own id, null until it is read. */
  openVaultId: string | null;
  /** Its id in the settings. */
  activeVaultId: string | null;
  enabled: boolean;
  vaultIds: string[];
  vaults: { id: string; path: string }[];
}): WorkspaceFolderTree[] {
  const showHidden = useShowHiddenFiles();

  const folders = useMemo(
    () => vaultIds
      .map((vaultId) => vaults.find((vault) => vault.id === vaultId))
      .filter((vault): vault is { id: string; path: string } => Boolean(vault)),
    [vaultIds, vaults],
  );
  const results = useQueries({
    queries: folders.map((vault) => ({
      ...vaultListsQuery(api, vault.id),
      // The active folder is read by the session.
      enabled: enabled && !!api && vault.id !== activeVaultId,
      placeholderData: keepPreviousData,
      staleTime: 10_000,
      retry: 1,
    })),
  });

  // The query results array is new on every render, but its state is not. Rebuild the trees only
  // when a scan changes, so typing in the editor does not rebuild the sidebar.
  const resultsRef = useRef(results);
  resultsRef.current = results;
  const resultsSignature = results.map((result) => (
    `${result?.dataUpdatedAt ?? 0}:${result?.status ?? ''}:${result?.fetchStatus ?? ''}:${result?.error instanceof Error ? result.error.message : ''}`
  )).join('|');
  return useMemo(() => folders.map((vault, index) => {
    const active = vault.id === activeVaultId;
    const result = resultsRef.current[index];
    const lists = active ? null : result?.data ?? null;
    const { folders: listedFolders, notes } = toShownVaultLists(lists, showHidden);
    return {
      id: vault.id,
      label: localVaultFolderName(vault.path),
      path: vault.path,
      active,
      vaultId: active ? openVaultId : lists?.workspace ?? null,
      lists,
      tree: lists ? buildHackmdFolderTree(notes, listedFolders) : EMPTY_TREE,
      isLoading: !active && !lists && !!result && result.fetchStatus !== 'idle',
      // A failed refresh keeps the last good tree instead of replacing it with an error.
      error: !active && !lists && result?.error instanceof Error ? result.error.message : null,
    };
    // The signature stands in for the results read through the ref above; it is the cache key.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }), [openVaultId, activeVaultId, folders, resultsSignature, showHidden]);
}
