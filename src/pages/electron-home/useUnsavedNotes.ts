import { useCallback, useLayoutEffect } from 'react';

import type { SavedText } from '@/core/documents/unsaved-notes';
import type { NoteSummary } from '@/lib/electron-api';
import { useLatest } from '@/lib/use-latest';

import {
  clearSharedDraft,
  getDraftKey,
  getNoteIdentityKey,
  getSavedDraftBase,
  getSavedTabNoteIdentity,
  getTabDraft,
  materializeDraftNoteTab,
  reconcileSavedNote,
  showSharedDraft,
  syncNoteTabSummary,
  type NoteDocumentDraft,
  type NoteIdentity,
  type NoteWorkspaceState,
  type OpenNoteTab,
} from './note-workspace';
import type { UnsavedNotesConnection } from './unsaved-notes-connection';
import { parseDocumentKey, toDocumentKey } from './workspace-storage';

/** A note one of the windows saved. `draftId` names the new note it was until then. */
export type SavedInWindow = {
  scopeKey: string;
  note: NoteSummary;
  submittedDraft: NoteDocumentDraft;
} & ({ identity: NoteIdentity; draftId?: undefined } | { identity?: undefined; draftId: string });

/** Names a tab's note in every window. The same note in another workspace has a text of its own. */
export function getDocumentKey(scopeKey: string, tab: OpenNoteTab | null | undefined) {
  const draftKey = getDraftKey(tab);
  return draftKey && toDocumentKey(scopeKey, draftKey);
}

/**
 * Shares the unsaved text of notes with the other windows. It follows the workspaces this window has loaded,
 * and changes them when another window edits, saves or discards a note.
 */
export function useUnsavedNotes({ notes, workspaces, updateWorkspace, onSavedElsewhere, onDiscardedElsewhere }: {
  notes: UnsavedNotesConnection | null;
  workspaces: NoteWorkspaceState[];
  updateWorkspace: (scopeKey: string, update: (current: NoteWorkspaceState) => NoteWorkspaceState) => void;
  onSavedElsewhere?: (saved: SavedInWindow) => void;
  /** `content` is the text that was discarded. */
  onDiscardedElsewhere?: (note: NoteIdentity, content: string) => void;
}) {
  const latest = useLatest({ workspaces, updateWorkspace, onSavedElsewhere, onDiscardedElsewhere });

  const follow = useCallback(() => {
    notes?.copy.update(new Map(latest.current.workspaces
      .filter(({ scopeKey }) => scopeKey)
      .flatMap((workspace) => Object.values(workspace.tabs).flatMap((tab) => {
        const key = getDocumentKey(workspace.scopeKey, tab);
        return key ? [[key, getTabDraft(workspace, tab)] as const] : [];
      }))));
  }, [latest, notes]);

  useLayoutEffect(() => {
    if (!notes) return undefined;
    /** Changes a workspace this window has loaded. The others are read from what is kept once they open. */
    const change = (scopeKey: string, update: (current: NoteWorkspaceState) => NoteWorkspaceState) => {
      if (latest.current.workspaces.some((workspace) => workspace.scopeKey === scopeKey)) latest.current.updateWorkspace(scopeKey, update);
    };
    return notes.attach({
      show(key, draft) {
        const [scopeKey, draftKey] = parseDocumentKey(key);
        change(scopeKey, (current) => showSharedDraft(current, draftKey, draft));
      },
      clear(key, content) {
        const [scopeKey, draftKey] = parseDocumentKey(key);
        const tab = latest.current.workspaces.filter((workspace) => workspace.scopeKey === scopeKey)
          .flatMap(({ tabs }) => Object.values(tabs)).find((candidate) => getDraftKey(candidate) === draftKey);
        change(scopeKey, (current) => clearSharedDraft(current, draftKey));
        const identity = getSavedTabNoteIdentity(tab);
        if (identity) latest.current.onDiscardedElsewhere?.(identity, content);
      },
      saved({ note }) {
        const saved = note as SavedInWindow;
        change(saved.scopeKey, (current) => (saved.draftId === undefined
          ? reconcileSavedNote(current, saved)
          : syncNoteTabSummary(materializeDraftNoteTab(current, saved.draftId, saved.note, saved.submittedDraft), saved.note)));
        latest.current.onSavedElsewhere?.(saved);
      },
    });
  }, [latest, notes]);

  // Once the editors have the new text, which they take in first.
  useLayoutEffect(follow, [follow, workspaces]);

  /** Tells the other windows that this one saved a note. */
  const shareSave = useCallback((saved: SavedInWindow) => {
    const { scopeKey, note, submittedDraft } = saved;
    const isNew = saved.draftId !== undefined;
    const nextKey = toDocumentKey(scopeKey, `note:${getNoteIdentityKey(note)}`);
    const message: SavedText = {
      key: toDocumentKey(scopeKey, isNew ? `draft:${saved.draftId}` : `note:${getNoteIdentityKey(saved.identity)}`),
      nextKey,
      title: submittedDraft.title,
      text: submittedDraft.content,
      details: getSavedDraftBase(note, submittedDraft, isNew),
      note: saved,
    };
    notes?.copy.saved(message);
  }, [notes]);

  const shareDiscard = useCallback((scopeKey: string, tab: OpenNoteTab | undefined) => {
    const key = getDocumentKey(scopeKey, tab);
    if (key) notes?.copy.discard(key);
  }, [notes]);

  const isOpenElsewhere = useCallback((scopeKey: string, tab: OpenNoteTab) => {
    const key = getDocumentKey(scopeKey, tab);
    return key !== null && notes?.copy.isOpenElsewhere(key) === true;
  }, [notes]);

  return { shareSave, shareDiscard, isOpenElsewhere };
}
