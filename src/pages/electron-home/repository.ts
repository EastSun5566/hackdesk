import type { NoteIdentity } from '@/core/documents/document-key';
import type {
  ElectronSafeSettings,
  FolderSummary,
  NoteSummary,
  RepositoryValue,
  TeamSummary,
} from '@/lib/electron-api';

import type { WorkspaceScope } from './types';

export const EMPTY_NOTES: NoteSummary[] = [];
export const EMPTY_TEAMS: TeamSummary[] = [];
export const EMPTY_FOLDERS: FolderSummary[] = [];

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

/** Everything of a plugin's provider. Not under HackMD's key, which is cleared on sign-out. */
export const getPluginNotesQueryKey = (provider: string) => ['electron', 'plugin-notes', provider] as const;

/** A note with its text. Those of the Local Vault are elsewhere (`getLocalVaultDocumentQueryKey`). */
export const getNoteQueryKey = ({ provider, workspace, id }: NoteIdentity) => (
  provider === 'hackmd' ? ['electron', 'hackmd', 'note', workspace, id] as const : [...getPluginNotesQueryKey(provider), 'note', id] as const
);

export function getWorkspaceQueryKey(scope: WorkspaceScope) {
  if (scope.type === 'local') {
    return ['electron', 'local-vault', 'notes'] as const;
  }

  if (scope.type === 'plugin') return [...getPluginNotesQueryKey(scope.provider), 'notes'] as const;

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

  if (scope.type === 'plugin') return [...getPluginNotesQueryKey(scope.provider), 'folders'] as const;

  if (scope.type === 'team') {
    return ['electron', 'hackmd', 'team-folders', scope.teamPath] as const;
  }

  return ['electron', 'hackmd', 'folders'] as const;
}

/**
 * Where a scope keeps its tabs, drafts, search and tree state. HackMD scopes belong to the account
 * that opened them (`personal@<account>`, `team:<path>@<account>`), so another account never
 * reopens their tabs or drafts; local folders and plugins are the same for every account.
 */
export function getScopeStorageKey(scope: WorkspaceScope, hackmdAccountId?: string | null) {
  if (scope.type === 'local') {
    if (!scope.vaultId) return null;
    // Every folder of a named set shares its tabs, search and pending edits.
    return scope.workspaceId ? `local-workspace:${scope.workspaceId}` : `local:${scope.vaultId}`;
  }
  if (scope.type === 'plugin') return `plugin:${scope.provider}`;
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
