import { readStoredLayout } from '@/core/documents/earlier-note-names';
import { trySetStorageItem } from '@/lib/storage';

import { getDraftKey, NOTE_WORKSPACE_LAYOUT_PREFIX, type NotePane, type OpenNoteTab, type PersistedNoteWorkspaceLayout } from './note-workspace';

/** What the tabs of History were stored as, once for each account. */
export const HISTORY_WORKSPACE_BACKUP_PREFIX = 'hackdesk_history_workspace_backup_v1:';

type StoredLayout = Omit<PersistedNoteWorkspaceLayout, 'version'> & { version: number };

function parseLayout(stored: string | null, scopeKey: string): StoredLayout | null {
  try {
    const layout = readStoredLayout(stored) as StoredLayout | null;
    return layout?.scopeKey === scopeKey && layout.tabs && Array.isArray(layout.panes) && layout.panes.length > 0 ? layout : null;
  } catch {
    return null;
  }
}

/** Unsaved text that differs from what `target` has of the same note becomes a new draft once they are read (`shareTabDrafts`). */
function addTabs(target: StoredLayout, source: StoredLayout): StoredLayout {
  const open = new Set(Object.values(target.tabs).map(getDraftKey));
  const isWanted = (tabId: string, tab: OpenNoteTab | undefined) => tab && !target.tabs[tabId] && (source.drafts?.[tabId] || !open.has(getDraftKey(tab)));
  const tabIds = source.panes.flatMap((pane) => pane.tabIds).filter((tabId) => isWanted(tabId, source.tabs[tabId]));
  const pick = <T>(all: Record<string, T> | undefined) => Object.fromEntries(tabIds.flatMap((tabId) => (all?.[tabId] ? [[tabId, all[tabId]]] : [])));
  const active: NotePane = target.panes.find((pane) => pane.paneId === target.activePaneId) ?? target.panes[0];
  return {
    ...target,
    version: Math.max(target.version, source.version),
    tabs: { ...target.tabs, ...pick(source.tabs) },
    drafts: { ...target.drafts, ...pick(source.drafts) },
    panes: target.panes.map((pane) => (pane === active ? { ...pane, tabIds: [...pane.tabIds, ...tabIds] } : pane)),
  };
}

/**
 * History was a workspace with tabs of its own before it became a panel in the sidebar. Those tabs go to
 * My Workspace, with the unsaved text that earlier versions stored with them. The main process does the same for
 * the text it keeps (`src/core/documents/unsaved-history-notes.ts`).
 */
export function moveHistoryWorkspace(storage: Storage, hackmdAccountId: string) {
  const [historyKey, homeKey] = ['history', 'personal'].map((name) => `${name}@${hackmdAccountId}`);
  try {
    const stored = storage.getItem(`${NOTE_WORKSPACE_LAYOUT_PREFIX}${historyKey}`);
    if (stored === null) return;
    const history = parseLayout(stored, historyKey);
    if (history) {
      const homeStorageKey = `${NOTE_WORKSPACE_LAYOUT_PREFIX}${homeKey}`;
      const home = parseLayout(storage.getItem(homeStorageKey), homeKey);
      const moved = home && Object.keys(home.tabs).length > 0 ? addTabs(home, history) : history;
      storage.setItem(homeStorageKey, JSON.stringify({ ...moved, scopeKey: homeKey }));
    }
    storage.removeItem(`${NOTE_WORKSPACE_LAYOUT_PREFIX}${historyKey}`);
    trySetStorageItem(storage, `${HISTORY_WORKSPACE_BACKUP_PREFIX}${hackmdAccountId}`, stored);
  } catch {
    // Storage that can't be written keeps the tabs where they are, for the next time.
  }
}
