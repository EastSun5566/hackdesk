import { useCallback } from 'react';
import { confirmDialog } from '@/components/ConfirmDialogHost';
import type { QueryClient } from '@tanstack/react-query';

import { toast } from '@/components/ui/toast';
import { toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import type { ElectronSafeSettings, HackDeskElectronAPI } from '@/lib/electron-api';
import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { LocalWorkspaceMutation } from '@/lib/local-vault';
import { getActiveLocalVaultPath, getActiveLocalWorkspace } from '@/lib/settings';

import type { WorkspaceScope } from './types';
import { localVaultFolderName } from './workspace-root-labels';
import type { LocalVaultFolders, OpenedLocalVault } from './useLocalVaultSession';

function vaultLabel(settings: ElectronSafeSettings | undefined, vaultId: string) {
  const vault = settings?.localVault.vaults.find((candidate) => candidate.id === vaultId);
  return vault ? vault.path.split(/[\\/]/).filter(Boolean).at(-1) ?? vault.path : null;
}

/** The scope label: the workspace's name when the folder belongs to the open working set. */
function localScopeLabel(settings: ElectronSafeSettings | undefined, vaultId?: string | null) {
  const workspace = getActiveLocalWorkspace(settings);
  if (workspace && (!vaultId || workspace.vaultIds.includes(vaultId))) {
    return workspace.name;
  }
  const activePath = getActiveLocalVaultPath(settings);
  return activePath ? localVaultFolderName(activePath) : 'Local Vault';
}

export type HomeLocalVaultActions = {
  chooseLocalVault: () => Promise<boolean>;
  /**
   * Adds and opens a folder asked for from outside, once the user confirms it; resolves with what
   * it holds, or null when the user declined.
   */
  addLocalVaultFolder: (path: string) => Promise<WorkspaceLists | null>;
  switchLocalVault: (vaultId: string) => Promise<void>;
  openStandaloneLocalVault: (vaultId: string) => Promise<void>;
  forgetLocalVault: (vaultId?: string) => Promise<void>;
  /** Creates a named working set and opens it. */
  createLocalWorkspace: (name: string, vaultIds: string[]) => Promise<void>;
  renameLocalWorkspace: (id: string, name: string) => Promise<void>;
  deleteLocalWorkspace: (id: string) => Promise<void>;
  /** Opens a named working set, or returns to the single-folder view with null. */
  activateLocalWorkspace: (id: string | null) => Promise<void>;
  setLocalWorkspaceFolders: (id: string, vaultIds: string[]) => Promise<void>;
  /** Changes only the order of a set's folders; the open folder and its tabs stay as they are. */
  reorderLocalWorkspaceFolders: (id: string, vaultIds: string[]) => Promise<void>;
  openLocalVault: () => Promise<void>;
  refreshLocalVault: () => Promise<void>;
  revealLocalFolder: (folderId: string) => void;
  revealLocalNote: (note: NoteIdentity) => void;
  /** Put a folder or a note on the clipboard as a file. */
  copyLocalFolder: (folderId: string) => void;
  copyLocalNote: (note: NoteIdentity) => void;
};

export function useHomeLocalVaultActions({
  api,
  folders,
  localVaultId,
  queryClient,
  refetchLocalVault,
  scopeType,
  setWorkspaceScope,
}: {
  api: HackDeskElectronAPI | undefined;
  folders: LocalVaultFolders | undefined;
  /** The folder this window shows, null while it is read. */
  localVaultId: string | null;
  queryClient: QueryClient;
  refetchLocalVault: () => Promise<unknown>;
  /** The scope on screen, so edits to a set never pull the user out of another workspace. */
  scopeType?: WorkspaceScope['type'];
  setWorkspaceScope: (scope: WorkspaceScope) => void;
}): HomeLocalVaultActions {
  const showOpened = useCallback(({ settings, lists }: OpenedLocalVault) => {
    setWorkspaceScope({ type: 'local', label: localScopeLabel(settings, lists?.workspace), vaultId: lists?.workspace });
  }, [setWorkspaceScope]);

  const chooseLocalVault = useCallback(async () => {
    if (!folders) {
      throw new Error('Electron API is unavailable.');
    }

    const opened = await folders.choose();
    if (!opened) {
      return false;
    }
    showOpened(opened);
    return true;
  }, [folders, showOpened]);

  const addLocalVaultFolder = useCallback(async (path: string) => {
    if (!folders) throw new Error('Electron API is unavailable.');
    const opened = await folders.add(path);
    if (opened) showOpened(opened);
    return opened?.lists ?? null;
  }, [folders, showOpened]);

  const switchLocalVault = useCallback(async (vaultId: string) => {
    if (!folders) {
      throw new Error('Electron API is unavailable.');
    }

    // Another folder of the open set is a focus change: the set keeps its tabs and scope.
    const settings = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
    const workspace = getActiveLocalWorkspace(settings);
    if ((scopeType === undefined || scopeType === 'local') && workspace
      && settings?.localVault.activeVaultId && workspace.vaultIds.includes(settings.localVault.activeVaultId)
      && workspace.vaultIds.includes(vaultId)) {
      if (vaultId !== settings.localVault.activeVaultId) await folders.focus(vaultId);
      return;
    }
    showOpened(await folders.switchTo(vaultId));
  }, [folders, queryClient, scopeType, showOpened]);

  const openStandaloneLocalVault = useCallback(async (vaultId: string) => {
    if (!folders) throw new Error('Electron API is unavailable.');
    showOpened(await folders.openAlone(vaultId));
  }, [folders, showOpened]);

  const revealFolder = useCallback(async (folderId: string | null) => {
    if (!api) {
      throw new Error('Electron API is unavailable.');
    }
    // By its id: the folder opened last may be another window's.
    if (!localVaultId) throw new Error('Local Vault is still loading. Try again when it is ready.');
    await api.providers.call('vault', 'revealFolder', localVaultId, folderId);
  }, [api, localVaultId]);

  const openLocalVault = useCallback(() => revealFolder(null), [revealFolder]);

  const revealLocalNote = useCallback((note: NoteIdentity) => {
    if (!api || note.provider !== 'vault') {
      return;
    }

    void api.providers.call('vault', 'revealNote', toNoteIdentity(note)).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to reveal local note.');
    });
  }, [api]);

  const revealLocalFolder = useCallback((folderId: string) => {
    void revealFolder(folderId).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to reveal local folder.');
    });
  }, [revealFolder]);

  const copyLocalNote = useCallback((note: NoteIdentity) => {
    api?.providers.call('vault', 'copyNote', toNoteIdentity(note)).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to copy the file.');
    });
  }, [api]);

  const copyLocalFolder = useCallback((folderId: string) => {
    if (!localVaultId) return;
    api?.providers.call('vault', 'copyFolder', localVaultId, folderId).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to copy the folder.');
    });
  }, [api, localVaultId]);

  const forgetLocalVault = useCallback(async (vaultId?: string) => {
    if (!folders) {
      throw new Error('Electron API is unavailable.');
    }

    const targetLabel = vaultId
      ? vaultLabel(queryClient.getQueryData(['electron', 'settings']), vaultId)
      : null;
    const { confirmed } = await confirmDialog({
      title: 'Forget Local Vault',
      message: targetLabel ? `Forget “${targetLabel}”?` : 'Forget this local vault?',
      detail: 'HackDesk will stop opening this folder automatically. Your Markdown files will not be deleted.',
      confirmLabel: 'Forget Vault',
      cancelLabel: 'Cancel',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }

    if (vaultId) {
      const before = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
      const wasActive = (before ? getActiveLocalVaultPath(before) : null) !== null
        && before?.localVault.activeVaultId === vaultId;
      const opened = await folders.forget(vaultId);
      // A forgotten active vault leaves the scope pointing at a vault that no
      // longer exists; move it onto the fallback so tabs and folders reload.
      if (wasActive) {
        showOpened(opened);
      }
    } else {
      const before = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
      const nextSettings = await folders.disconnect();
      if (before?.localVault.activeVaultId) {
        setWorkspaceScope({
          type: 'local',
          label: localScopeLabel(nextSettings, nextSettings.localVault.activeVaultId),
          vaultId: nextSettings.localVault.activeVaultId ?? undefined,
        });
      }
    }
    toast.success('Local vault forgotten.', { description: 'Markdown files were not deleted.' });
  }, [folders, queryClient, setWorkspaceScope, showOpened]);

  const refreshLocalVault = useCallback(async () => {
    await refetchLocalVault();
  }, [refetchLocalVault]);

  const applyWorkspaceMutation = useCallback(async (
    mutation: LocalWorkspaceMutation,
    options: { opensWorkspace?: boolean } = {},
  ) => {
    if (!folders) {
      throw new Error('Electron API is unavailable.');
    }
    const opened = await folders.updateWorkspace(mutation);
    // Creating or opening a set shows it; renaming or re-scoping one leaves a user who is
    // reading another workspace where they are.
    const shown = options.opensWorkspace || scopeType === undefined || scopeType === 'local';
    if (shown) showOpened(opened);
  }, [folders, scopeType, showOpened]);

  const createLocalWorkspaceAction = useCallback(async (name: string, vaultIds: string[]) => {
    // The main process opens the new set as it creates it.
    await applyWorkspaceMutation({ type: 'create', name, vaultIds }, { opensWorkspace: true });
  }, [applyWorkspaceMutation]);

  const renameLocalWorkspaceAction = useCallback(async (id: string, name: string) => {
    await applyWorkspaceMutation({ type: 'rename', id, name });
  }, [applyWorkspaceMutation]);

  const deleteLocalWorkspaceAction = useCallback(async (id: string) => {
    await applyWorkspaceMutation({ type: 'delete', id });
    if (scopeType !== undefined && scopeType !== 'local') {
      return;
    }
    // The deleted set's name no longer applies to the root.
    const settings = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
    const activePath = getActiveLocalVaultPath(settings);
    setWorkspaceScope({
      type: 'local',
      label: activePath ? localVaultFolderName(activePath) : 'Local Vault',
      vaultId: settings?.localVault.activeVaultId ?? undefined,
    });
  }, [applyWorkspaceMutation, queryClient, scopeType, setWorkspaceScope]);

  const activateLocalWorkspaceAction = useCallback(async (id: string | null) => {
    await applyWorkspaceMutation({ type: 'activate', id }, { opensWorkspace: true });
  }, [applyWorkspaceMutation]);

  const setLocalWorkspaceFoldersAction = useCallback(async (id: string, vaultIds: string[]) => {
    await applyWorkspaceMutation({ type: 'setVaults', id, vaultIds });
  }, [applyWorkspaceMutation]);

  const reorderLocalWorkspaceFolders = useCallback(async (id: string, vaultIds: string[]) => {
    if (!folders) {
      throw new Error('Electron API is unavailable.');
    }
    await folders.reorderWorkspace(id, vaultIds);
  }, [folders]);

  return {
    chooseLocalVault,
    reorderLocalWorkspaceFolders,
    addLocalVaultFolder,
    switchLocalVault,
    openStandaloneLocalVault,
    createLocalWorkspace: createLocalWorkspaceAction,
    renameLocalWorkspace: renameLocalWorkspaceAction,
    deleteLocalWorkspace: deleteLocalWorkspaceAction,
    activateLocalWorkspace: activateLocalWorkspaceAction,
    setLocalWorkspaceFolders: setLocalWorkspaceFoldersAction,
    forgetLocalVault,
    openLocalVault,
    refreshLocalVault,
    revealLocalFolder,
    revealLocalNote,
    copyLocalFolder,
    copyLocalNote,
  };
}
