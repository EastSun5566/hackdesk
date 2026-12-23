import { trySetStorageItem } from '@/lib/storage';

import type { UnsavedNotesConnection } from './unsaved-notes-connection';
import {
  getDraftKey,
  hydrateNoteWorkspaceLayout,
  NOTE_WORKSPACE_LAYOUT_PREFIX,
  toPersistedNoteWorkspaceLayout,
  type KeptDraft,
  type NoteWorkspaceState,
  type OpenNoteTab,
} from './note-workspace';

/**
 * Where a window's workspaces are between two runs. localStorage has their tabs. The main process has the
 * unsaved text (`unsaved-notes-connection.ts`), except for text that earlier versions left with the tabs, and
 * for a window that lost the main process: that keeps its text with the tabs, too.
 */

/** What the tabs were stored as before their unsaved text moved to the main process. */
const MOVED_PREFIX = 'hackdesk_note_workspace_before_move_v1:';

export const toDocumentKey = (scopeKey: string, draftKey: string) => JSON.stringify([scopeKey, draftKey]);
export const parseDocumentKey = (key: string) => JSON.parse(key) as [scopeKey: string, draftKey: string];

const isSharing = (notes: UnsavedNotesConnection | null) => notes?.copy.isSharing === true;

function readStorage(scopeKey: string): string | null {
  try {
    return window.localStorage.getItem(`${NOTE_WORKSPACE_LAYOUT_PREFIX}${scopeKey}`);
  } catch {
    return null;
  }
}

function getKeptDrafts(notes: UnsavedNotesConnection | null, scopeKey: string) {
  return new Map<string, KeptDraft>((isSharing(notes) ? notes!.copy.list() : []).flatMap(({ key, draft, windows }) => {
    const [scope, draftKey] = parseDocumentKey(key);
    return scope === scopeKey ? [[draftKey, { draft, isOpen: windows > 0 }] as const] : [];
  }));
}

function readLayout(scopeKey: string): unknown {
  try {
    return JSON.parse(readStorage(scopeKey) ?? 'null');
  } catch {
    // Tabs that can't be read are none.
    return null;
  }
}

/** Reads a workspace with its unsaved text. Null when nothing was stored of it. */
export function peekWorkspace(notes: UnsavedNotesConnection | null, scopeKey: string): NoteWorkspaceState | null {
  const kept = getKeptDrafts(notes, scopeKey);
  if (readStorage(scopeKey) === null && kept.size === 0) return null;
  return hydrateNoteWorkspaceLayout(scopeKey, readLayout(scopeKey), kept);
}

/** Opens a workspace. Unsaved text that was stored with its tabs moves to the main process from here on. */
export function readWorkspace(notes: UnsavedNotesConnection | null, scopeKey: string) {
  const workspace = peekWorkspace(notes, scopeKey);
  if (workspace && isSharing(notes)) {
    const kept = getKeptDrafts(notes, scopeKey);
    // The main process can have a text already that is not on disk yet, from another window that moves it.
    const layout = readLayout(scopeKey) as { tabs?: Record<string, OpenNoteTab>; drafts?: object } | null;
    const stored = new Set(Object.keys(layout?.drafts ?? {}).map((tabId) => {
      const tab = layout?.tabs?.[tabId];
      return tab && getDraftKey(tab);
    }));
    for (const draftKey of Object.keys(workspace.drafts)) if (stored.has(draftKey) || !kept.has(draftKey)) notes!.toMove.add(toDocumentKey(scopeKey, draftKey));
  }
  return workspace;
}

/** Stores a workspace. Gives false when unsaved text that belongs in it could not be written. */
export function writeWorkspace(notes: UnsavedNotesConnection | null, state: NoteWorkspaceState) {
  const layout = toPersistedNoteWorkspaceLayout(state, (draftKey) => !isSharing(notes) || notes!.toMove.has(toDocumentKey(state.scopeKey, draftKey)));
  const isWritten = trySetStorageItem(window.localStorage, `${NOTE_WORKSPACE_LAYOUT_PREFIX}${state.scopeKey}`, JSON.stringify(layout));
  return isWritten || (isSharing(notes) && Object.keys(layout.drafts).length === 0);
}

/**
 * Takes the unsaved text out of the stored tabs once the main process has it on disk. What was stored is kept
 * once under another name. Gives the workspaces to store again.
 */
export async function finishMove(notes: UnsavedNotesConnection): Promise<string[]> {
  if (!notes.copy.isInSync) return [];
  const keys = notes.copy.list().map(({ key }) => key).filter((key) => notes.toMove.has(key));
  if (keys.length === 0 || !(await notes.flush()) || !notes.copy.isInSync) return [];
  const scopeKeys = [...new Set(keys.map((key) => parseDocumentKey(key)[0]))];
  for (const scopeKey of scopeKeys) {
    const stored = readStorage(scopeKey);
    try {
      if (stored !== null && window.localStorage.getItem(`${MOVED_PREFIX}${scopeKey}`) === null) window.localStorage.setItem(`${MOVED_PREFIX}${scopeKey}`, stored);
    } catch { /* The text is on disk by now, so this copy is only for safety. */ }
  }
  for (const key of keys) notes.toMove.delete(key);
  return scopeKeys;
}

/** The stored tabs of a workspace with their unsaved text, for tabs that are to be stored as those of another one. */
export function withKeptDrafts<T extends { tabs?: Record<string, OpenNoteTab>; drafts?: object }>(notes: UnsavedNotesConnection | null, scopeKey: string, layout: T): T {
  const kept = getKeptDrafts(notes, scopeKey);
  const drafts = Object.entries(layout.tabs ?? {}).flatMap(([tabId, tab]) => {
    const draft = kept.get(getDraftKey(tab) ?? '')?.draft;
    return draft ? [[tabId, draft] as const] : [];
  });
  return drafts.length === 0 ? layout : { ...layout, drafts: { ...layout.drafts, ...Object.fromEntries(drafts) } };
}
