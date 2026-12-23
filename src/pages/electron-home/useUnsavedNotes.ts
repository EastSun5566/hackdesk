import { useCallback, useLayoutEffect, useRef } from 'react';

import type { SavedText } from '@/core/documents/unsaved-notes';
import { createUnsavedNotesCopy } from '@/core/documents/unsaved-notes-copy';
import type { HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';
import { useLatest } from '@/lib/use-latest';

import { INITIAL_DRAFT_SCOPE_KEY } from './initial-draft-workspace';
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

/** A note one of the windows saved. `draftId` names the new note it was until then. */
export type SavedInWindow = {
  scopeKey: string;
  note: NoteSummary;
  submittedDraft: NoteDocumentDraft;
} & ({ identity: NoteIdentity; draftId?: undefined } | { identity?: undefined; draftId: string });

/** Names a tab's note in every window. The same note in another workspace has a text of its own. */
export function getDocumentKey(scopeKey: string, tab: OpenNoteTab | null | undefined) {
  const draftKey = getDraftKey(tab);
  return draftKey && JSON.stringify([scopeKey, draftKey]);
}

/**
 * Shares the unsaved text of notes with the other windows. It follows the workspaces this window has loaded,
 * and changes them when another window edits, saves or discards a note.
 */
export function useUnsavedNotes({ api, workspaces, updateWorkspace, onSavedElsewhere, onDiscardedElsewhere }: {
  api: HackDeskElectronAPI | undefined;
  workspaces: NoteWorkspaceState[];
  updateWorkspace: (scopeKey: string, update: (current: NoteWorkspaceState) => NoteWorkspaceState) => void;
  onSavedElsewhere?: (saved: SavedInWindow) => void;
  /** `content` is the text that was discarded. */
  onDiscardedElsewhere?: (note: NoteIdentity, content: string) => void;
}) {
  const channel = api?.unsavedNotes;
  const latest = useLatest({ workspaces, updateWorkspace, onSavedElsewhere, onDiscardedElsewhere });
  const copyRef = useRef<ReturnType<typeof createUnsavedNotesCopy> | null>(null);

  const follow = useCallback(() => {
    copyRef.current?.update(new Map(latest.current.workspaces
      .filter(({ scopeKey }) => scopeKey && scopeKey !== INITIAL_DRAFT_SCOPE_KEY)
      .flatMap((workspace) => Object.values(workspace.tabs).flatMap((tab) => {
        const key = getDocumentKey(workspace.scopeKey, tab);
        return key ? [[key, getTabDraft(workspace, tab)] as const] : [];
      }))));
  }, [latest]);

  useLayoutEffect(() => {
    if (!channel) return undefined;
    /** Changes a workspace this window has loaded. The others are read from what is kept once they open. */
    const change = (scopeKey: string, update: (current: NoteWorkspaceState) => NoteWorkspaceState) => {
      if (latest.current.workspaces.some((workspace) => workspace.scopeKey === scopeKey)) latest.current.updateWorkspace(scopeKey, update);
    };
    const parse = (key: string) => JSON.parse(key) as [scopeKey: string, draftKey: string];

    const copy = createUnsavedNotesCopy({
      windowId: crypto.randomUUID(),
      send(request) {
        channel.send(request).catch((error: unknown) => {
          console.error('The main process refused a change to an unsaved note:', error);
          if (request.type !== 'start') copy.restart();
        });
      },
      host: {
        show(key, draft) {
          const [scopeKey, draftKey] = parse(key);
          change(scopeKey, (current) => showSharedDraft(current, draftKey, draft));
        },
        clear(key, content) {
          const [scopeKey, draftKey] = parse(key);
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
      },
    });
    copyRef.current = copy;
    const unsubscribe = channel.onMessage(copy.receive);
    copy.start();
    follow();
    return () => {
      unsubscribe();
      copyRef.current = null;
      copy.stop();
    };
  }, [channel, follow, latest]);

  // Once the editors have the new text, which they take in first.
  useLayoutEffect(follow, [follow, workspaces]);

  /** Tells the other windows that this one saved a note. */
  const shareSave = useCallback((saved: SavedInWindow) => {
    const { scopeKey, note, submittedDraft } = saved;
    const isNew = saved.draftId !== undefined;
    const nextKey = JSON.stringify([scopeKey, `note:${getNoteIdentityKey(note)}`]);
    const message: SavedText = {
      key: JSON.stringify([scopeKey, isNew ? `draft:${saved.draftId}` : `note:${getNoteIdentityKey(saved.identity)}`]),
      nextKey,
      title: submittedDraft.title,
      text: submittedDraft.content,
      details: getSavedDraftBase(note, submittedDraft, isNew),
      note: saved,
    };
    copyRef.current?.saved(message);
  }, []);

  const shareDiscard = useCallback((scopeKey: string, tab: OpenNoteTab | undefined) => {
    const key = getDocumentKey(scopeKey, tab);
    if (key) copyRef.current?.discard(key);
  }, []);

  const isOpenElsewhere = useCallback((scopeKey: string, tab: OpenNoteTab) => {
    const key = getDocumentKey(scopeKey, tab);
    return key !== null && copyRef.current?.isOpenElsewhere(key) === true;
  }, []);

  return { shareSave, shareDiscard, isOpenElsewhere };
}
