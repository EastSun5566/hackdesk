import { useCallback, useEffect } from 'react';

import { toast } from '@/components/ui/toast';
import type { NoteSummary, TeamSummary } from '@/lib/electron-api';
import type { NoteIdentity } from '@/core/documents/document-key';
import { getRecentNoteIdentity, recentNoteMatches, type ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { FolderTree, FolderTreeNote } from '@/lib/hackmd-folders';

import { readFocusEditorOnOpen } from './note-focus-preference';
import type { InPlaceTarget, OpenNoteTargetOptions } from './useNoteLinkOpener';
import type { RevealNoteOptions } from './useWorkbenchNavigator';
import type { WorkspaceScope } from './types';
import { recentNoteTargetsScope, usePendingRecentNoteRestore } from './usePendingRecentNoteRestore';
import { useOpenRecentNote } from './useOpenRecentNote';

export type UseOpenNoteTargetOptions = {
  localVaultId?: string | null;
  /** Every note in the sidebar, also those of other Local Vault folders than the open one. */
  listedNotes: readonly NoteSummary[];
  expandNavigator: () => void;
  focusNavigator: () => void;
  isWorkspaceFetching: boolean;
  isWorkspaceLoading: boolean;
  removeRecentNoteEntry: (note: NoteIdentity) => void;
  requestSelectNote: (note: NoteSummary, options?: { focusEditor?: boolean; trackRecent?: boolean; inPlace?: InPlaceTarget }) => Promise<boolean>;
  revealNoteEntry: (entry: FolderTreeNote, options?: RevealNoteOptions) => Promise<boolean>;
  scope: WorkspaceScope;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
  teams: TeamSummary[];
  tree: FolderTree;
};

/** Opens notes and workspaces: from links, books, plugins such as Quick Open, and the switcher. */
export function useOpenNoteTarget({
  localVaultId,
  listedNotes,
  expandNavigator,
  focusNavigator,
  isWorkspaceFetching,
  isWorkspaceLoading,
  removeRecentNoteEntry,
  requestSelectNote,
  revealNoteEntry,
  scope,
  setWorkspaceScope,
  teams,
  tree,
}: UseOpenNoteTargetOptions) {
  const openNote = useCallback((note: NoteSummary, inPlace?: InPlaceTarget) => {
    void requestSelectNote(note, { focusEditor: readFocusEditorOnOpen(), trackRecent: true, inPlace });
  }, [requestSelectNote]);

  /**
   * A Local Vault lists all its notes, so one that it doesn't list is gone. A HackMD workspace doesn't list
   * someone else's note; reading it by ID tells whether it is still there.
   */
  const openUnlistedNote = useCallback((entry: ElectronRecentNote) => {
    if (entry.provider !== 'vault') {
      openNote(linkedNoteSummary(entry));
      return;
    }
    removeRecentNoteEntry(getRecentNoteIdentity(entry));
    toast.info(`“${entry.title || 'Untitled'}” is no longer available in this workspace.`);
  }, [openNote, removeRecentNoteEntry]);

  const {
    clearPendingRecentNote,
    queuePendingRecentNote,
  } = usePendingRecentNoteRestore({
    isWorkspaceFetching,
    isWorkspaceLoading,
    openUnlistedNote,
    revealNoteEntry,
    scope,
    tree,
  });

  useEffect(() => { clearPendingRecentNote(); }, [localVaultId, clearPendingRecentNote]);

  const switchWorkspaceScope = useCallback((nextScope: WorkspaceScope) => {
    clearPendingRecentNote();
    setWorkspaceScope(nextScope);
  }, [clearPendingRecentNote, setWorkspaceScope]);

  const openRecentNote = useOpenRecentNote({
    localVaultId,
    focusNavigator,
    isWorkspaceFetching,
    isWorkspaceLoading,
    clearPendingRecentNote,
    queuePendingRecentNote,
    openUnlistedNote,
    revealNoteEntry,
    scope,
    setWorkspaceScope,
    teams,
    tree,
  });

  /**
   * Opens the note a link points to. A linked HackMD note may be in no workspace list, such as
   * someone else's note, so one that is not loaded opens directly; HackDesk reads it by ID.
   * Following a link (or a book's chapter) keeps the sidebar as it is: a hidden one stays hidden.
   * With `reveal` it opens as from Quick Open: from its workspace, with the sidebar.
   */
  const openNoteTarget = useCallback((entry: ElectronRecentNote, options: OpenNoteTargetOptions = {}) => {
    const inTree = tree.allNotes.some(candidate => recentNoteMatches(candidate.note, entry));
    const inOtherFolder = inTree ? undefined : listedNotes.find(note => recentNoteMatches(note, entry));
    const isElsewhere = entry.provider === 'vault' ? !inOtherFolder : entry.provider !== 'hackmd' && !recentNoteTargetsScope(entry, scope);
    if (inTree || isElsewhere || (options.reveal && !inOtherFolder)) {
      openRecentNote(entry, { expandNavigator: options.reveal ?? false, inPlace: options.inPlace });
      return;
    }
    if (options.reveal) expandNavigator();
    openNote(inOtherFolder ?? linkedNoteSummary(entry), options.inPlace);
  }, [expandNavigator, openNote, openRecentNote, listedNotes, scope, tree.allNotes]);

  return { openNoteTarget, switchWorkspaceScope };
}

/** Enough of a note to open its tab; the full note arrives when it is read. */
function linkedNoteSummary(entry: ElectronRecentNote): NoteSummary {
  return {
    id: entry.noteId,
    title: entry.title,
    description: '',
    tags: [],
    updatedAtMillis: null,
    createdAtMillis: null,
    publishedAtMillis: null,
    tagsUpdatedAtMillis: null,
    titleUpdatedAtMillis: null,
    content: null,
    publishLink: '',
    shortId: entry.shortId,
    permalink: null,
    provider: entry.provider,
    workspace: entry.workspace,
    userPath: null,
    publishType: 'edit',
    readPermission: 'owner',
    writePermission: 'owner',
    lastChangeUser: null,
    folderPaths: [],
  };
}
