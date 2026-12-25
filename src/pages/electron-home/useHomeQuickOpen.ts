import { useCallback, useEffect } from 'react';

import type { NoteSummary, TeamSummary } from '@/lib/electron-api';
import type { NoteIdentity } from '@/core/documents/document-key';
import { recentNoteMatches, type ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { FolderTree, FolderTreeNote } from '@/lib/hackmd-folders';

import { readFocusEditorOnOpen } from './note-focus-preference';
import type { InPlaceTarget, OpenNoteTargetOptions } from './useNoteLinkOpener';
import type { RevealNoteOptions } from './useWorkbenchNavigator';
import type { WorkspaceScope } from './types';
import { recentNoteTargetsScope, usePendingRecentNoteRestore } from './usePendingRecentNoteRestore';
import { useWorkbenchQuickOpen } from './useWorkbenchQuickOpen';
import type { OverlayControls } from './workbench-overlays';

export type HomeQuickOpenOptions = {
  localVaultId?: string | null;
  /** Every note in the sidebar, also those of other Local Vault folders than the open one. */
  listedNotes: readonly NoteSummary[];
  displayScope: WorkspaceScope;
  expandNavigator: () => void;
  focusNavigator: () => void;
  isWorkspaceFetching: boolean;
  isWorkspaceLoading: boolean;
  recentNotes: ElectronRecentNote[];
  removeRecentNoteEntry: (note: NoteIdentity) => void;
  requestSelectNote: (note: NoteSummary, options?: { focusEditor?: boolean; trackRecent?: boolean; inPlace?: InPlaceTarget }) => Promise<boolean>;
  revealFolderIds: (folderIds: string[]) => void;
  revealNoteEntry: (entry: FolderTreeNote, options?: RevealNoteOptions) => Promise<boolean>;
  scope: WorkspaceScope;
  selectedFolderId: string | null;
  selectedNoteId: string | null;
  overlayControls: OverlayControls;
  setSelectedFolderId: (folderId: string | null) => void;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
  teams: TeamSummary[];
  tree: FolderTree;
};

/** Quick Open, and opening notes and workspaces from elsewhere: links, books, recent notes. */
export function useHomeQuickOpen({
  localVaultId,
  listedNotes,
  displayScope,
  expandNavigator,
  focusNavigator,
  isWorkspaceFetching,
  isWorkspaceLoading,
  recentNotes,
  removeRecentNoteEntry,
  requestSelectNote,
  revealFolderIds,
  revealNoteEntry,
  scope,
  selectedFolderId,
  selectedNoteId,
  overlayControls,
  setSelectedFolderId,
  setWorkspaceScope,
  teams,
  tree,
}: HomeQuickOpenOptions) {
  const openQuickOpen = useCallback((openedFrom?: 'commands') => {
    overlayControls.set('picker', { mode: 'quick-open', search: '', openedFrom });
  }, [overlayControls]);

  const {
    clearPendingRecentNote,
    queuePendingRecentNote,
  } = usePendingRecentNoteRestore({
    isWorkspaceFetching,
    isWorkspaceLoading,
    removeRecentNoteEntry,
    revealNoteEntry,
    scope,
    tree,
  });

  useEffect(() => { clearPendingRecentNote(); }, [localVaultId, clearPendingRecentNote]);

  const switchWorkspaceScope = useCallback((nextScope: WorkspaceScope) => {
    clearPendingRecentNote();
    setWorkspaceScope(nextScope);
  }, [clearPendingRecentNote, setWorkspaceScope]);

  const {
    handleQuickOpenFolder,
    handleQuickOpenNote,
    handleQuickOpenRecentNote,
  } = useWorkbenchQuickOpen({
    localVaultId,
    expandNavigator,
    focusNavigator,
    isWorkspaceFetching,
    isWorkspaceLoading,
    clearPendingRecentNote,
    queuePendingRecentNote,
    removeRecentNoteEntry,
    revealFolderIds,
    revealNoteEntry,
    scope,
    setSelectedFolderId,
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
      handleQuickOpenRecentNote(entry, { expandNavigator: options.reveal ?? false, inPlace: options.inPlace });
      return;
    }
    if (options.reveal) expandNavigator();
    void requestSelectNote(inOtherFolder ?? linkedNoteSummary(entry), { focusEditor: readFocusEditorOnOpen(), trackRecent: true, inPlace: options.inPlace });
  }, [expandNavigator, handleQuickOpenRecentNote, listedNotes, requestSelectNote, scope, tree.allNotes]);

  return {
    quickOpenProps: {
      folderTree: tree,
      onSelectFolder: handleQuickOpenFolder,
      onSelectNote: handleQuickOpenNote,
      onSelectRecentNote: handleQuickOpenRecentNote,
      recentNotes,
      scope: displayScope,
      selectedFolderId,
      selectedNoteId,
    },
    openQuickOpen,
    openNoteTarget,
    switchWorkspaceScope,
  };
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
