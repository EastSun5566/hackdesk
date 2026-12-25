import { readStoredLayout } from '@/core/documents/earlier-note-names';
import type { WorkspaceLists } from '@/core/providers/note-provider';
import { ELECTRON_RECENT_NOTES_STORAGE_KEY, normalizeRecentNotes } from '@/lib/electron-recent-notes';
import type { UnsavedNotesConnection } from './unsaved-notes-connection';
import { withKeptDrafts } from './workspace-storage';

export const LOCAL_WORKSPACE_MIGRATION_KEY = 'hackdesk_local_workspace_migration_v1';
export const LOCAL_WORKSPACE_BACKUP_KEY = 'hackdesk_local_workspace_backup_v1';
const prefixes = ['hackdesk_note_workspace:', 'hackdesk_note_finder:', 'hackdesk_folder_collapsed:', 'hackdesk_folder_expanded:'];

export function migrateLocalWorkspaceStorage(storage: Storage, { workspace, notes }: Pick<WorkspaceLists, 'workspace' | 'notes'>) {
  if (storage.getItem(LOCAL_WORKSPACE_MIGRATION_KEY)) return;
  const scopeKey = `local:${workspace}`;
  // Keep the original bytes, including malformed or unidentifiable old records.
  if (!storage.getItem(LOCAL_WORKSPACE_BACKUP_KEY)) {
    storage.setItem(LOCAL_WORKSPACE_BACKUP_KEY, JSON.stringify(Object.fromEntries(
      [...prefixes.map((prefix) => `${prefix}local`), ELECTRON_RECENT_NOTES_STORAGE_KEY]
        .map((key) => [key, storage.getItem(key)]),
    )));
  }
  for (const prefix of prefixes) {
    const target = `${prefix}${scopeKey}`;
    const old = storage.getItem(`${prefix}local`);
    if (old === null || storage.getItem(target) !== null) continue;
    if (prefix === prefixes[0]) {
      try {
        const layout = JSON.parse(old);
        if (!layout || layout.scopeKey !== 'local' || ![1, 2, 3].includes(layout.version)) continue;
        storage.setItem(target, JSON.stringify({ ...layout, scopeKey }));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    } else {
      storage.setItem(target, old);
    }
  }
  const recent = storage.getItem(ELECTRON_RECENT_NOTES_STORAGE_KEY);
  if (recent !== null) {
    let parsed: unknown;
    try { parsed = JSON.parse(recent); } catch { parsed = []; }
    const ids = new Set(notes.map((note) => note.id));
    storage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify(normalizeRecentNotes(parsed).map((note) => (
      note.provider === 'vault' && !note.vaultId && ids.has(note.noteId)
        ? { ...note, vaultId: workspace }
        : note
    ))));
  }
  storage.setItem(LOCAL_WORKSPACE_MIGRATION_KEY, workspace);
}

/**
 * The first time a named set opens, it starts with the tabs and search of the folder it opened
 * on, which until now kept them on its own. Later visits keep whatever the set saved.
 */
export function seedLocalWorkspaceStorage(storage: Storage, workspaceKey: string, folderKey: string, notes: UnsavedNotesConnection | null = null) {
  try {
    const tabsKey = `hackdesk_note_workspace:${workspaceKey}`;
    if (storage.getItem(tabsKey) !== null) return;
    const folderTabs = storage.getItem(`hackdesk_note_workspace:${folderKey}`);
    if (folderTabs !== null) {
      const layout = readStoredLayout(folderTabs);
      if (layout && typeof layout === 'object') storage.setItem(tabsKey, JSON.stringify({ ...withKeptDrafts(notes, folderKey, layout), scopeKey: workspaceKey }));
    }
    const finderKey = `hackdesk_note_finder:${workspaceKey}`;
    const folderFinder = storage.getItem(`hackdesk_note_finder:${folderKey}`);
    if (folderFinder !== null && storage.getItem(finderKey) === null) storage.setItem(finderKey, folderFinder);
  } catch {
    // Storage that cannot be read or written leaves the set starting empty.
  }
}
