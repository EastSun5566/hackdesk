import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { isCancelledError, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { ElectronSafeSettings, HackDeskElectronAPI } from '@/lib/electron-api';
import type { LocalWorkspaceMutation } from '@/lib/local-vault';
import { confirmDialog } from '@/components/ConfirmDialogHost';
import { getActiveLocalVault, getActiveLocalVaultPath, getActiveLocalWorkspace } from '@/lib/settings';
import { vaultListsQuery } from './local-vault-query';
import { migrateLocalWorkspaceStorage } from './local-workspace-storage';

/**
 * Asks, in the app's own dialog, whether to use the picked folder, saying how much HackDesk would
 * read. Nothing is scanned, written or watched until it is confirmed.
 */
async function confirmVaultFolder(api: HackDeskElectronAPI, path: string) {
  const folder = await api.localVault.measure({ path });
  const notes = folder.notes === 1 ? '1 Markdown note' : `${folder.notes.toLocaleString()} Markdown notes`;
  const { confirmed } = await confirmDialog({
    message: `Use “${folder.name}” as a vault folder?`,
    detail: folder.exceedsLimit
      ? `${folder.path} holds more than ${folder.limit.toLocaleString()} files and folders. HackDesk reads and watches every Markdown file in it, which can be slow; a smaller folder is usually better.`
      : `HackDesk will read and watch the ${notes} in ${folder.path}. Your files stay where they are.`,
    confirmLabel: 'Use Folder',
  });
  return confirmed;
}

/** The folder that holds `path`, or `path` itself at a root. */
function parentDirectory(path: string) {
  const trimmed = path.replace(/[\\/]+$/, '');
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (index <= 0) return trimmed.slice(0, index + 1) || path;
  return /^[A-Za-z]:$/.test(trimmed.slice(0, index)) ? trimmed.slice(0, index + 1) : trimmed.slice(0, index);
}

/** The settings after a change, and what the folder that is open then holds. */
export type OpenedLocalVault = { settings: ElectronSafeSettings; lists: WorkspaceLists | null };

/** What can open another folder of the Local Vault in this window. */
export type LocalVaultFolders = {
  /** Resolves with null when the user declined. */
  choose: () => Promise<OpenedLocalVault | null>;
  /**
   * Adds a folder someone asked HackDesk to open from outside (the hackdesk command, Finder),
   * once the user confirms it as they would a picked one.
   */
  add: (path: string) => Promise<OpenedLocalVault | null>;
  switchTo: (vaultId: string) => Promise<OpenedLocalVault>;
  /** Opens a folder on its own, outside any working set. */
  openAlone: (vaultId: string) => Promise<OpenedLocalVault>;
  /**
   * Opens another folder of the open working set. Tabs belong to the set, so nothing is flushed
   * or cancelled: the tree swaps to the folder's cached lists and reading it only confirms them.
   */
  focus: (vaultId: string) => Promise<void>;
  forget: (vaultId: string) => Promise<OpenedLocalVault>;
  /** Forgets the folder that is open. */
  disconnect: () => Promise<ElectronSafeSettings>;
  updateWorkspace: (mutation: LocalWorkspaceMutation) => Promise<OpenedLocalVault>;
  /** Saves a new folder order for a working set without reloading the open folder. */
  reorderWorkspace: (id: string, vaultIds: string[]) => Promise<void>;
};

const settingsQueryKey = ['electron', 'settings'];

export function useLocalVaultSession(
  api: HackDeskElectronAPI | undefined,
  settings: ElectronSafeSettings | undefined,
  beforeChange: MutableRefObject<() => void>,
  /** Opens the in-app folder picker; falls back to the native dialog when absent. */
  pickFolder?: (startPath?: string | null, addedPaths?: readonly string[]) => Promise<string | null>,
) {
  const queryClient = useQueryClient();
  const folderId = getActiveLocalVault(settings)?.id ?? null;
  const [changing, setChanging] = useState(false);
  const isChanging = useRef(false);
  const listsQuery = useQuery({ ...vaultListsQuery(api, folderId), enabled: !!api && !!folderId && !changing });
  const loaded = folderId ? listsQuery.data ?? null : null;
  const [migration, setMigration] = useState<{ vaultId: string | null; error: string | null }>({ vaultId: null, error: null });
  // Before paint: a folder opened from its cached lists must not render one empty frame.
  useLayoutEffect(() => {
    if (!loaded) return;
    try {
      migrateLocalWorkspaceStorage(window.localStorage, loaded);
      setMigration({ vaultId: loaded.workspace, error: null });
    } catch {
      setMigration({ vaultId: loaded.workspace, error: 'Local Vault state could not be restored. Free storage space and refresh the vault.' });
    }
  }, [loaded, listsQuery.dataUpdatedAt]);
  const lists = loaded?.workspace === migration.vaultId && !migration.error ? loaded : null;

  const focusSequence = useRef(0);
  const folders = useMemo((): LocalVaultFolders | undefined => {
    if (!api) return undefined;
    const readSettings = () => queryClient.getQueryData<ElectronSafeSettings>(settingsQueryKey);
    const readFolder = (folderId: string) => queryClient.fetchQuery({ ...vaultListsQuery(api, folderId), staleTime: 0 });
    const transition = async <T,>(operation: () => Promise<T>) => {
      if (isChanging.current) throw new Error('Local Vault is already changing. Try again when it is ready.');
      beforeChange.current();
      isChanging.current = true;
      setChanging(true);
      try {
        await queryClient.cancelQueries({ queryKey: ['electron', 'local-vault'] });
        return await operation();
      } finally {
        isChanging.current = false;
        setChanging(false);
      }
    };
    /** Shows the folder that is open in `settings`, once it has been read. `read` is what it holds when it already was. */
    const show = async (settings: ElectronSafeSettings, read?: WorkspaceLists): Promise<OpenedLocalVault> => {
      const folder = getActiveLocalVault(settings);
      if (folder && read) queryClient.setQueryData(vaultListsQuery(api, folder.id).queryKey, read);
      const lists = folder ? read ?? await readFolder(folder.id) : null;
      queryClient.setQueryData(settingsQueryKey, settings);
      return { settings, lists };
    };
    /** Asks the user to confirm the folder, then adds and opens it. */
    const addConfirmedFolder = async (path: string) => {
      if (!(await confirmVaultFolder(api, path))) return null;
      const { settings, lists } = await api.localVault.choosePath({ path });
      return settings ? show(settings, lists) : null;
    };
    const activate = async (vaultId: string, leavesWorkspace: boolean) => {
      if (leavesWorkspace) {
        queryClient.setQueryData(settingsQueryKey, await api.localVault.updateWorkspace({ type: 'activate', id: null }));
      }
      return show(await api.localVault.activate({ vaultId }));
    };
    return {
      add: (path) => transition(() => addConfirmedFolder(path)),
      choose: () => transition(async () => {
        if (pickFolder) {
          // Start beside the current vault, among its siblings: the folder to add is usually a
          // neighbour, and starting inside the vault offered to add it again.
          const current = readSettings();
          const activePath = getActiveLocalVaultPath(current);
          const path = await pickFolder(
            activePath ? parentDirectory(activePath) : undefined,
            current?.localVault.vaults.map((vault) => vault.path) ?? [],
          );
          return path ? addConfirmedFolder(path) : null;
        }
        const { settings, lists } = await api.localVault.choose();
        return settings ? show(settings, lists) : null;
      }),
      disconnect: () => transition(async () => {
        const next = await api.localVault.disconnect();
        queryClient.setQueryData(settingsQueryKey, next);
        return next;
      }),
      switchTo: (vaultId) => transition(() => {
        // Opening a folder outside the working set leaves the set, so the sidebar never shows
        // roots the open folder does not belong to.
        const workspace = getActiveLocalWorkspace(readSettings());
        return activate(vaultId, workspace !== null && !workspace.vaultIds.includes(vaultId));
      }),
      openAlone: (vaultId) => transition(() => activate(vaultId, getActiveLocalWorkspace(readSettings()) !== null)),
      updateWorkspace: (mutation) => transition(async () => show(await api.localVault.updateWorkspace(mutation))),
      focus: async (vaultId) => {
        if (isChanging.current) throw new Error('Local Vault is already changing. Try again when it is ready.');
        const current = readSettings();
        if (!current?.localVault.vaults.some((vault) => vault.id === vaultId) || !getActiveLocalWorkspace(current)?.vaultIds.includes(vaultId)) {
          throw new Error('That folder is not in the open workspace.');
        }
        const sequence = ++focusSequence.current;
        const showFolder = (activeVaultId: string | null) => {
          queryClient.setQueryData<ElectronSafeSettings>(settingsQueryKey, (latest) => latest && { ...latest, localVault: { ...latest.localVault, activeVaultId } });
        };
        // Shows what the sidebar already has of the folder, while it is read again.
        showFolder(vaultId);
        try {
          const [saved] = await Promise.all([api.localVault.activate({ vaultId }), readFolder(vaultId)]);
          // The latest focus says which folder the main process opened, even when a settings refetch
          // replaced the id shown meanwhile; an older one leaves it to the newer focus.
          if (sequence === focusSequence.current) showFolder(saved.localVault.activeVaultId);
        } catch (error) {
          // Something else opens instead.
          if (isCancelledError(error)) return;
          // Only the latest focus may put the folder back. What it puts back may itself not have
          // been confirmed, so the main process's settings then confirm it.
          if (sequence === focusSequence.current) {
            if (readSettings()?.localVault.activeVaultId === vaultId) showFolder(current.localVault.activeVaultId);
            void queryClient.invalidateQueries({ queryKey: settingsQueryKey, exact: true });
          }
          throw error;
        }
      },
      reorderWorkspace: async (id, vaultIds) => {
        const current = readSettings();
        const workspace = current?.localVault.workspaces.find((candidate) => candidate.id === id);
        // Only a pure reorder skips the transition; adding or removing folders can move the
        // active folder, which must cancel reads like any other switch.
        if (!current || !workspace || workspace.vaultIds.length !== vaultIds.length
          || !workspace.vaultIds.every((vaultId) => vaultIds.includes(vaultId))) {
          throw new Error('That folder order no longer matches the workspace.');
        }
        // Show the new order at once; the write only confirms it.
        queryClient.setQueryData<ElectronSafeSettings>(settingsQueryKey, {
          ...current,
          localVault: {
            ...current.localVault,
            workspaces: current.localVault.workspaces.map((candidate) => (
              candidate.id === id ? { ...candidate, vaultIds } : candidate
            )),
          },
        });
        try {
          const saved = await api.localVault.updateWorkspace({ type: 'setVaults', id, vaultIds });
          queryClient.setQueryData<ElectronSafeSettings>(settingsQueryKey, (latest) => latest ? {
            ...latest, localVault: { ...latest.localVault, workspaces: latest.localVault.workspaces.map((candidate) => candidate.id === id && candidate.vaultIds.join() === vaultIds.join() ? saved.localVault.workspaces.find((other) => other.id === id) ?? candidate : candidate) },
          } : saved);
        } catch (error) {
          queryClient.setQueryData<ElectronSafeSettings>(settingsQueryKey, (latest) => latest ? {
            ...latest,
            localVault: { ...latest.localVault, workspaces: latest.localVault.workspaces.map((candidate) => candidate.id === id && candidate.vaultIds.join() === vaultIds.join() ? { ...candidate, vaultIds: workspace.vaultIds } : candidate) },
          } : latest);
          throw error;
        }
      },
      forget: (vaultId) => transition(async () => show(await api.localVault.forget({ vaultId }))),
    };
  }, [api, beforeChange, pickFolder, queryClient]);

  const error = migration.vaultId === loaded?.workspace ? migration.error : null;
  return {
    folders,
    lists,
    listsQuery,
    vaultId: lists?.workspace ?? null,
    isChanging: changing,
    isLoading: !!folderId && !lists && !listsQuery.isError && !error,
    error,
  };
}
