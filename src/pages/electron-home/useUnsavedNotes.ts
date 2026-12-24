import { useCallback, useLayoutEffect } from 'react';

import { parseDocumentKey, toDocumentKey } from '@/core/documents/document-key';
import type { SavedText } from '@/core/documents/unsaved-notes';
import type { NoteSummary } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';
import { useLatest } from '@/lib/use-latest';

import {
  clearSharedDraft,
  getDraftKey,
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
import { toDocumentSummary } from './local-vault-adapter';
import type { UnsavedNotesConnection } from './unsaved-notes-connection';

/** A saved note, as a workspace knows it. `draftId` names the new note it was until then. */
export type SavedInWorkspace = {
  scopeKey: string;
  note: NoteSummary;
  /** The Local Vault the note is in, as it is now. */
  snapshot?: LocalVaultSnapshot;
  submittedDraft: NoteDocumentDraft;
} & ({ identity: NoteIdentity; draftId?: undefined } | { identity?: undefined; draftId: string });

export function toSavedInWorkspace({ key, nextKey, title, text, note: saved }: SavedText): SavedInWorkspace {
  const [scopeKey, draftKey] = parseDocumentKey(key);
  const [note, snapshot] = saved.kind === 'vault' ? [toDocumentSummary(saved.document, saved.snapshot), saved.snapshot] : [saved.document];
  const submittedDraft = { title, content: text };
  return {
    scopeKey, note, submittedDraft, ...(snapshot ? { snapshot } : {}),
    ...(key === nextKey ? { identity: { id: note.id, workspace: note.workspace } } : { draftId: draftKey.slice('draft:'.length) }),
  };
}

/** Names a tab's note in every window. The same note in another workspace has a text of its own. */
export function getDocumentKey(scopeKey: string, tab: OpenNoteTab | null | undefined) {
  const draftKey = getDraftKey(tab);
  return draftKey && toDocumentKey(scopeKey, draftKey);
}

/**
 * Shares the unsaved text of notes with the other windows. It follows the workspaces this window has loaded,
 * and changes them when another window edits or discards a note, and once a note is saved.
 */
export function useUnsavedNotes({ notes, workspaces, updateWorkspace, onSaved, onDiscardedElsewhere }: {
  notes: UnsavedNotesConnection | null;
  workspaces: NoteWorkspaceState[];
  updateWorkspace: (scopeKey: string, update: (current: NoteWorkspaceState) => NoteWorkspaceState) => void;
  /** A note was saved, here or in another window. */
  onSaved?: (saved: SavedInWorkspace) => void;
  /** `content` is the text that was discarded. */
  onDiscardedElsewhere?: (note: NoteIdentity, content: string) => void;
}) {
  const latest = useLatest({ workspaces, updateWorkspace, onSaved, onDiscardedElsewhere });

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
      saved(text) {
        const saved = toSavedInWorkspace(text);
        change(saved.scopeKey, (current) => (saved.draftId === undefined
          ? reconcileSavedNote(current, saved)
          : syncNoteTabSummary(materializeDraftNoteTab(current, saved.draftId, saved.note, saved.submittedDraft), saved.note)));
        latest.current.onSaved?.(saved);
      },
    });
  }, [latest, notes]);

  // Once the editors have the new text, which they take in first.
  useLayoutEffect(follow, [follow, workspaces]);

  const shareDiscard = useCallback((scopeKey: string, tab: OpenNoteTab | undefined) => {
    const key = getDocumentKey(scopeKey, tab);
    if (key) notes?.copy.discard(key);
  }, [notes]);

  const isOpenElsewhere = useCallback((scopeKey: string, tab: OpenNoteTab) => {
    const key = getDocumentKey(scopeKey, tab);
    return key !== null && notes?.copy.isOpenElsewhere(key) === true;
  }, [notes]);

  return { shareDiscard, isOpenElsewhere };
}
