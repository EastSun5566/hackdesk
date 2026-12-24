import type {
  ElectronSafeSettings,
  FolderOrder,
  FolderSummary,
  NoteSummary,
  RepositoryValue,
  TeamSummary,
} from '@/lib/electron-api';

import type { WorkspaceScope } from './types';

export const EMPTY_NOTES: NoteSummary[] = [];
export const EMPTY_TEAMS: TeamSummary[] = [];
export const EMPTY_FOLDERS: FolderSummary[] = [];
export const EMPTY_FOLDER_ORDER: FolderOrder = {};

export function unwrapRepositoryValue<T>(value?: RepositoryValue<T>) {
  if (!value || value.source === 'error') {
    return value?.data;
  }

  return value.data;
}

export function getRepositoryError<T>(value?: RepositoryValue<T>) {
  return value?.source === 'error' ? value.error : null;
}

export function isShowingCachedFallback<T>(value?: RepositoryValue<T>) {
  return value?.source === 'error' && value.data !== undefined;
}

export function getWorkspaceQueryKey(scope: WorkspaceScope) {
  if (scope.type === 'local') {
    return ['electron', 'local-vault', 'notes'] as const;
  }

  if (scope.type === 'team') {
    return ['electron', 'hackmd', 'team-notes', scope.teamPath] as const;
  }

  return ['electron', 'hackmd', 'notes'] as const;
}

/** The notes of the History panel. */
export const historyQueryKey = ['electron', 'hackmd', 'history'] as const;

export function getFoldersQueryKey(scope: WorkspaceScope) {
  if (scope.type === 'local') {
    return ['electron', 'local-vault', 'folders'] as const;
  }

  if (scope.type === 'team') {
    return ['electron', 'hackmd', 'team-folders', scope.teamPath] as const;
  }

  return ['electron', 'hackmd', 'folders'] as const;
}

export function getFolderOrderQueryKey(scope: WorkspaceScope) {
  if (scope.type === 'local') {
    return ['electron', 'local-vault', 'folder-order'] as const;
  }

  if (scope.type === 'team') {
    return ['electron', 'hackmd', 'team-folder-order', scope.teamPath] as const;
  }

  return ['electron', 'hackmd', 'folder-order'] as const;
}

/**
 * Where a scope keeps its tabs, drafts, search and tree state. HackMD scopes belong to the account
 * that opened them (`personal@<account>`, `team:<path>@<account>`), so another account never
 * reopens their tabs or drafts; local folders are the same for every account.
 */
export function getScopeStorageKey(scope: WorkspaceScope, hackmdAccountId?: string | null) {
  if (scope.type === 'local') {
    if (!scope.vaultId) return null;
    // Every folder of a named set shares its tabs, search and pending edits.
    return scope.workspaceId ? `local-workspace:${scope.workspaceId}` : `local:${scope.vaultId}`;
  }
  const key = scope.type === 'team' ? `team:${scope.teamPath}` : scope.type;
  return hackmdAccountId ? `${key}@${hackmdAccountId}` : key;
}

export function isTokenConfigured(settings?: ElectronSafeSettings) {
  return settings?.hasHackmdApiToken === true;
}

/**
 * Where one folder keeps its own tree state (expanded folders), even inside a named set: folder
 * ids are paths, so two folders of a set would otherwise share them.
 */
export function getFolderStateStorageKey(scope: WorkspaceScope, hackmdAccountId?: string | null) {
  return scope.type === 'local' && scope.vaultId ? `local:${scope.vaultId}` : getScopeStorageKey(scope, hackmdAccountId);
}
