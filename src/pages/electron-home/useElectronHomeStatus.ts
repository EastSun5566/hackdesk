import { useMemo } from 'react';

import type { ProviderFeature } from '@/core/providers/features';
import type { FolderTreeNode } from '@/lib/hackmd-folders';
import type { LocalVaultSkippedFile } from '@/lib/local-vault';

import {
  getRepositoryError,
  isShowingCachedFallback,
} from './repository';
import type { WorkspaceScope } from './types';
import type { useElectronHackmdQueries } from './useElectronHackmdQueries';
import type { useElectronNoteMutations } from './useElectronNoteMutations';

export type ElectronHomeStatusOptions = {
  canCreate: boolean;
  features: readonly ProviderFeature[];
  finderActive: boolean;
  hasLocalVault: boolean;
  hasToken: boolean;
  localVaultError?: string | null;
  localVaultSkippedFiles?: LocalVaultSkippedFile[];
  isLocalVaultLoading?: boolean;
  isLocalVaultFetching?: boolean;
  mutations: ReturnType<typeof useElectronNoteMutations>;
  queries: ReturnType<typeof useElectronHackmdQueries>['queries'];
  scope: WorkspaceScope;
  selectedFolder: FolderTreeNode | null;
  /** The workspace itself is still opening, before its notes load. */
  isWorkspaceLoading?: boolean;
  /** Why nothing in this workspace works now, if so. */
  workspaceProblem?: string | null;
};

export function useElectronHomeStatus({
  canCreate,
  features,
  finderActive,
  hasLocalVault,
  hasToken,
  localVaultError,
  localVaultSkippedFiles,
  isLocalVaultLoading = false,
  isLocalVaultFetching = false,
  mutations,
  queries,
  scope,
  selectedFolder,
  isWorkspaceLoading = false,
  workspaceProblem = null,
}: ElectronHomeStatusOptions) {
  // Turned off, or its plugin is.
  const pluginProblem = scope.type === 'plugin' && !isWorkspaceLoading ? workspaceProblem : null;
  return useMemo(() => {
    const notesError = getRepositoryError(queries.notesQuery.data);
    const foldersError = getRepositoryError(queries.foldersQuery.data);
    const userError = getRepositoryError(queries.userQuery.data);
    const teamsError = getRepositoryError(queries.teamsQuery.data);
    const activeError = scope.type === 'local'
      ? localVaultError ?? null
      : notesError ?? foldersError;
    const showingCachedFallback =
      isShowingCachedFallback(queries.notesQuery.data)
      || isShowingCachedFallback(queries.foldersQuery.data);
    // Not the same as a workspace without notes.
    const couldNotLoad = scope.type !== 'local' && !!notesError && !isShowingCachedFallback(queries.notesQuery.data);
    const accountError = userError ?? teamsError;
    const accountShowingCachedFallback =
      isShowingCachedFallback(queries.userQuery.data)
      || isShowingCachedFallback(queries.teamsQuery.data);
    const emptyTitle = scope.type === 'local' && !hasLocalVault
      ? 'Open a local folder'
      : pluginProblem
      ? pluginProblem.replace(/\.$/, '')
      : scope.type !== 'plugin' && !hasToken
      ? 'Connect HackMD'
      : couldNotLoad
      ? 'Could not load notes'
      : finderActive
        ? 'No matching notes'
        : selectedFolder
          ? 'No notes in this folder'
          : 'No notes in this workspace';
    const emptyDescription = scope.type === 'local' && !hasLocalVault
      ? 'Choose a folder to store plain Markdown notes on this device.'
      : pluginProblem
      ? 'Turn it on in Settings.'
      : scope.type !== 'plugin' && !hasToken
      ? 'Add an API token to load your notes and teams.'
      : couldNotLoad
      ? ''
      : finderActive
        ? 'Try a different search, sort, or filter.'
        : selectedFolder
          ? 'Create a note here or choose another folder.'
          : scope.type === 'plugin'
            ? ''
            : 'Create a note or refresh after another client changes HackMD.';

    return {
      emptyState: {
        title: emptyTitle,
        description: emptyDescription,
      },
      navigatorStatus: {
        activeError,
        canCreate,
        couldNotLoad,
        features,
        hasLocalVault,
        isTurnedOff: !!pluginProblem,
        hasToken: scope.type === 'local' || scope.type === 'plugin' ? true : hasToken,
        isCreating: mutations.createNoteMutation.isPending || mutations.createFolderMutation.isPending,
        isFetching: scope.type === 'local' ? isLocalVaultFetching : queries.notesQuery.isFetching || queries.foldersQuery.isFetching,
        isLoading: scope.type === 'local' ? isLocalVaultLoading : isWorkspaceLoading || queries.notesQuery.isLoading || queries.foldersQuery.isLoading,
        isMovingFolder: mutations.moveFolderMutation.isPending,
        isMovingNote: mutations.moveNoteMutation.isPending,
        showingCachedFallback,
        skippedFiles: scope.type === 'local' ? localVaultSkippedFiles : undefined,
      },
      accountStatus: {
        activeError: accountError,
        isFetching: queries.userQuery.isFetching || queries.teamsQuery.isFetching,
        isLoading: queries.userQuery.isLoading || queries.teamsQuery.isLoading,
        showingCachedFallback: accountShowingCachedFallback,
      },
    };
  }, [
    canCreate,
    features,
    isWorkspaceLoading,
    pluginProblem,
    finderActive,
    hasLocalVault,
    hasToken,
    localVaultError,
    localVaultSkippedFiles,
    isLocalVaultLoading,
    isLocalVaultFetching,
    mutations.createFolderMutation.isPending,
    mutations.createNoteMutation.isPending,
    mutations.moveFolderMutation.isPending,
    mutations.moveNoteMutation.isPending,
    queries.foldersQuery.data,
    queries.foldersQuery.isFetching,
    queries.foldersQuery.isLoading,
    queries.notesQuery.data,
    queries.notesQuery.isFetching,
    queries.notesQuery.isLoading,
    queries.teamsQuery.data,
    queries.teamsQuery.isFetching,
    queries.teamsQuery.isLoading,
    queries.userQuery.data,
    queries.userQuery.isFetching,
    queries.userQuery.isLoading,
    scope.type,
    selectedFolder,
  ]);
}
