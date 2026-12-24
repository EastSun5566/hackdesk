import { useCallback } from 'react';
import { toast } from '@/components/ui/toast';

import type { QuickOpenFolderResult } from '@/lib/electron-quick-open';
import type { NoteIdentity } from '@/core/documents/document-key';
import { getProviderName } from '@/core/providers/features';
import { getRecentNoteIdentity, recentNoteMatches, type ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { TeamSummary } from '@/lib/electron-api';
import type { FolderTree, FolderTreeNote } from '@/lib/hackmd-folders';

import type { WorkspaceScope } from './types';
import type { RevealNoteOptions } from './useWorkbenchNavigator';
import { recentNoteTargetsScope } from './usePendingRecentNoteRestore';

export type WorkbenchQuickOpenOptions = {
  /** The open vault's snapshot id, which recent local notes carry. */
  localVaultId?: string | null;
  /** The open vault's stored id, which workspace results name. */
  expandNavigator: () => void;
  focusNavigator: () => void;
  isWorkspaceFetching: boolean;
  isWorkspaceLoading: boolean;
  clearPendingRecentNote: () => void;
  queuePendingRecentNote: (note: ElectronRecentNote) => void;
  removeRecentNoteEntry: (note: NoteIdentity) => void;
  revealFolderIds: (folderIds: string[]) => void;
  revealNoteEntry: (entry: FolderTreeNote, options?: RevealNoteOptions) => Promise<boolean>;
  scope: WorkspaceScope;
  setSelectedFolderId: (folderId: string | null) => void;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
  teams: TeamSummary[];
  tree: FolderTree;
};

export function useWorkbenchQuickOpen({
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
}: WorkbenchQuickOpenOptions) {
  const handleQuickOpenNote = useCallback((entry: FolderTreeNote) => {
    void revealNoteEntry(entry);
  }, [revealNoteEntry]);

  const handleQuickOpenRecentNote = useCallback((entry: ElectronRecentNote, options?: RevealNoteOptions) => {
    if (entry.provider === 'vault' && (!localVaultId || entry.vaultId !== localVaultId)) return;
    const loadedEntry = tree.allNotes.find((candidate) => (
      recentNoteMatches(candidate.note, entry)
    ));

    if (loadedEntry) {
      clearPendingRecentNote();
      void revealNoteEntry(loadedEntry, options);
      return;
    }

    if (recentNoteTargetsScope(entry, scope) && !isWorkspaceLoading && !isWorkspaceFetching) {
      removeRecentNoteEntry(getRecentNoteIdentity(entry));
      toast.info(`“${entry.title || 'Untitled'}” is no longer available in this workspace.`);
      return;
    }

    if (entry.provider === 'vault') {
      queuePendingRecentNote(entry);
      setWorkspaceScope({ type: 'local', label: 'Local Vault' });
      toast.info(`Loading Local Vault before opening “${entry.title || 'Untitled'}”.`);
      focusNavigator();
      return;
    }

    if (entry.provider !== 'hackmd') {
      const label = getProviderName(entry.provider);
      queuePendingRecentNote(entry);
      setWorkspaceScope({ type: 'plugin', label, provider: entry.provider });
      toast.info(`Loading ${label} before opening “${entry.title || 'Untitled'}”.`);
      focusNavigator();
      return;
    }

    if (entry.workspace) {
      const team = teams.find((candidate) => candidate.path === entry.workspace);
      queuePendingRecentNote(entry);
      setWorkspaceScope({
        type: 'team',
        label: team?.name ?? entry.workspace,
        teamPath: entry.workspace,
      });
      toast.info(`Loading ${team?.name ?? entry.workspace} before opening “${entry.title || 'Untitled'}”.`);
      focusNavigator();
      return;
    }

    queuePendingRecentNote(entry);
    setWorkspaceScope({ type: 'personal', label: 'My Workspace' });
    toast.info(`Loading My Workspace before opening “${entry.title || 'Untitled'}”.`);
    focusNavigator();
  }, [
    clearPendingRecentNote,
    localVaultId,
    focusNavigator,
    isWorkspaceFetching,
    isWorkspaceLoading,
    queuePendingRecentNote,
    removeRecentNoteEntry,
    revealNoteEntry,
    scope,
    setWorkspaceScope,
    teams,
    tree.allNotes,
  ]);

  const handleQuickOpenFolder = useCallback((folder: QuickOpenFolderResult) => {
    expandNavigator();
    revealFolderIds([...folder.ancestorIds, folder.id]);
    setSelectedFolderId(folder.id);
    focusNavigator();
  }, [expandNavigator, focusNavigator, revealFolderIds, setSelectedFolderId]);

  return {
    handleQuickOpenFolder,
    handleQuickOpenNote,
    handleQuickOpenRecentNote,
  };
}
