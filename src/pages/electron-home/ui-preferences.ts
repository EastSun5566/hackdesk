import { isPluginScheme } from '@/core/resource-uri';
import { trySetStorageItem } from '@/lib/storage';

import type { WorkspaceScope } from './types';

export const NAVIGATOR_COLLAPSED_KEY = 'hackdesk_sidebar_collapsed';
export const NAVIGATOR_WIDTH_KEY = 'hackdesk_navigator_width';
// The widths the sidebar was dragged to, from which it learns one to snap to.
export const NAVIGATOR_WIDTH_SNAP_KEY = 'hackdesk_navigator_width_snap';
// Folders start collapsed; the sidebar remembers the ones you open, per workspace.
export const FOLDER_EXPANDED_PREFIX = 'hackdesk_folder_expanded:';
export const LAST_WORKSPACE_SCOPE_KEY = 'hackdesk_last_workspace_scope';

export const NAVIGATOR_WIDTH_DEFAULT = 400;
export const NAVIGATOR_WIDTH_MIN = 300;
export const NAVIGATOR_WIDTH_MAX = 560;
export const INSPECTOR_WIDTH_DEFAULT = 340;

export function clampPanelWidth(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function readBooleanStorage(key: string, fallback: boolean) {
  if (typeof window === 'undefined') {
    return fallback;
  }

  return window.localStorage.getItem(key) === null
    ? fallback
    : window.localStorage.getItem(key) === 'true';
}

// Kept only to carry the layout over from when the workspace rail sat beside the navigator.
const LEGACY_NAVIGATOR_COLLAPSED_KEY = 'hackdesk_navigator_collapsed';
const LEGACY_RAIL_COLLAPSED_KEY = 'hackdesk_rail_collapsed';
const LEGACY_RAIL_WIDTH_KEY = 'hackdesk_rail_width';

/**
 * Reads whether the sidebar is hidden. The first time, it is hidden only if both the old rail
 * and navigator were, so someone who kept the rail open does not lose their workspaces.
 */
export function readSidebarCollapsed() {
  if (typeof window === 'undefined') {
    return false;
  }

  const storage = window.localStorage;
  if (storage.getItem(NAVIGATOR_COLLAPSED_KEY) === null && storage.getItem(LEGACY_NAVIGATOR_COLLAPSED_KEY) !== null) {
    writeBooleanStorage(
      NAVIGATOR_COLLAPSED_KEY,
      readBooleanStorage(LEGACY_NAVIGATOR_COLLAPSED_KEY, false) && readBooleanStorage(LEGACY_RAIL_COLLAPSED_KEY, false),
    );
  }
  for (const key of [LEGACY_NAVIGATOR_COLLAPSED_KEY, LEGACY_RAIL_COLLAPSED_KEY, LEGACY_RAIL_WIDTH_KEY]) {
    try {
      storage.removeItem(key);
    } catch {
      // Unavailable storage keeps the old keys; they are ignored.
    }
  }
  return readBooleanStorage(NAVIGATOR_COLLAPSED_KEY, false);
}

export function writeBooleanStorage(key: string, value: boolean) {
  if (typeof window !== 'undefined') {
    trySetStorageItem(window.localStorage, key, String(value));
  }
}

export function readNumberStorage(key: string, fallback: number, min: number, max: number) {
  if (typeof window === 'undefined') {
    return fallback;
  }

  const raw = window.localStorage.getItem(key);
  if (raw === null || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampPanelWidth(parsed, min, max) : fallback;
}

export function writeNumberStorage(key: string, value: number) {
  if (typeof window !== 'undefined') {
    trySetStorageItem(window.localStorage, key, String(Math.round(value)));
  }
}

export function readStringArrayStorage(key: string) {
  if (typeof window === 'undefined') {
    return new Set<string>();
  }

  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
  } catch {
    return new Set<string>();
  }
}

export function writeStringArrayStorage(key: string, value: Set<string>) {
  if (typeof window !== 'undefined') {
    trySetStorageItem(window.localStorage, key, JSON.stringify([...value]));
  }
}

export function readWorkspaceScopeStorage(key: string, fallback: WorkspaceScope): WorkspaceScope {
  if (typeof window === 'undefined') {
    return fallback;
  }

  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Partial<WorkspaceScope> | null;
    if (!value || typeof value !== 'object') {
      return fallback;
    }

    if (value.type === 'personal') {
      return { type: 'personal', label: typeof value.label === 'string' && value.label ? value.label : 'My Workspace' };
    }

    if (value.type === 'plugin') {
      const { provider, label } = value;
      return typeof provider === 'string' && isPluginScheme(provider)
        ? { type: 'plugin', label: typeof label === 'string' && label ? label : provider, provider } : fallback;
    }

    if (value.type === 'local') {
      const stored: WorkspaceScope = { type: 'local', label: typeof value.label === 'string' && value.label ? value.label : 'Local Vault' };
      if (typeof value.vaultId === 'string' && value.vaultId.trim()) {
        stored.vaultId = value.vaultId;
      }
      return stored;
    }

    // Earlier versions had History as a workspace. Its tabs are in My Workspace now (`moveHistoryWorkspace`).
    if ((value.type as string) === 'history') {
      return { type: 'personal', label: 'My Workspace' };
    }

    if (value.type === 'team' && typeof value.teamPath === 'string' && value.teamPath.trim()) {
      const teamPath = value.teamPath.trim();
      return {
        type: 'team',
        label: typeof value.label === 'string' && value.label ? value.label : teamPath,
        teamPath,
      };
    }
  } catch {
    return fallback;
  }

  return fallback;
}

export function writeWorkspaceScopeStorage(key: string, scope: WorkspaceScope) {
  if (typeof window !== 'undefined') {
    trySetStorageItem(window.localStorage, key, JSON.stringify(scope));
  }
}
