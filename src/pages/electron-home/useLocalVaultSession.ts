import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ElectronSafeSettings, HackDeskElectronAPI } from '@/lib/electron-api';
import type {
  ChooseLocalVaultResult,
  LocalVaultActivateResult,
  LocalVaultSnapshot,
  LocalVaultForgetResult,
  LocalWorkspaceMutation,
  LocalWorkspaceMutationResult,
} from '@/lib/local-vault';
import { confirmDialog } from '@/components/ConfirmDialogHost';
import { getActiveLocalVaultPath, getActiveLocalWorkspace } from '@/lib/settings';
import {
  cacheLocalVaultSnapshot,
  getLocalVaultSnapshotQueryKey,
  getLocalVaultVaultSnapshotQueryKey,
  guardLocalVaultApi,
  type VaultAccess,
} from './local-vault-query';
import { migrateLocalWorkspaceStorage } from './local-workspace-storage';

/**
 * The workspace session API: the raw Electron API with vault-changing writes
 * routed through the change transition (like choose/disconnect), so concurrent
 * vault reads are cancelled instead of racing the switch.
 */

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

export type LocalVaultSessionApi = Omit<HackDeskElectronAPI, 'localVault'> & {
  localVault: HackDeskElectronAPI['localVault'] & {
    switchVault: (vaultId: string) => Promise<LocalVaultActivateResult>;
    /**
     * Adds a folder someone asked HackDesk to open from outside (the hackdesk command, Finder),
     * once the user confirms it as they would a picked one.
     */
    addFolder: (path: string) => Promise<ChooseLocalVaultResult>;
    openStandaloneVault: (vaultId: string) => Promise<LocalVaultActivateResult>;
    forgetVault: (vaultId: string) => Promise<LocalVaultForgetResult>;
    updateWorkspace: (mutation: LocalWorkspaceMutation) => Promise<LocalWorkspaceMutationResult>;
    /** Saves a new folder order for a working set without reloading the open folder. */
    reorderWorkspace: (id: string, vaultIds: string[]) => Promise<void>;
    /**
     * Opens another folder of the open working set. Tabs belong to the set, so nothing is flushed
     * or cancelled: the tree swaps to the folder's cached snapshot and the scan only confirms it.
     */
    focusVault: (vaultId: string) => Promise<LocalVaultActivateResult>;
  };
};

export function useLocalVaultSession(
  api: HackDeskElectronAPI | undefined,
  settings: ElectronSafeSettings | undefined,
  beforeChange: MutableRefObject<() => void>,
  /** Opens the in-app folder picker; falls back to the native dialog when absent. */
  pickFolder?: (startPath?: string | null, addedPaths?: readonly string[]) => Promise<string | null>,
) {
  const queryClient = useQueryClient();
  const path = getActiveLocalVaultPath(settings);
  const [changing, setChanging] = useState(false);
  const access = useRef<VaultAccess>({ generation: 0, transitions: 0, vaultId: null, changing: false });
  const [transitions, setTransitions] = useState(0);
  const [context, setContext] = useState({ path, vaultId: null as string | null, generation: 0 });
  /** The folder focus in flight, if any: the main process has not opened that folder yet. */
  const pendingFocus = useRef<Promise<unknown> | null>(null);
  // The refs are read when the query runs, to wait for a folder switch; the folder's path is the key.
  // oxlint-disable-next-line @tanstack/query/exhaustive-deps
  const snapshotQuery = useQuery({
    queryKey: getLocalVaultSnapshotQueryKey(path),
    networkMode: 'always',
    queryFn: async ({ signal }) => {
      // While another folder of the set opens, the main process still has the previous one open:
      // wait for the focus, then read only if this key still names the folder that is open.
      for (let pending = pendingFocus.current; pending; pending = pendingFocus.current) {
        await pending.catch(() => {});
        signal.throwIfAborted();
        if (pendingFocus.current === pending) break;
      }
      const settings = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
      if (getActiveLocalVaultPath(settings) !== path) {
        throw new Error('The active Local Vault changed during loading.');
      }
      const generation = access.current.generation;
      // A refresh reads the folder this key already holds, by its id: the app-wide active folder
      // follows whichever window last opened one, and may be another window's by now.
      const known = queryClient.getQueryData<LocalVaultSnapshot | null>(getLocalVaultSnapshotQueryKey(path));
      const snapshot = await api?.localVault.getSnapshot(known ? { vaultId: known.vaultId } : undefined) ?? null;
      signal.throwIfAborted();
      if (generation !== access.current.generation) throw new Error('The active Local Vault changed during loading.');
      return snapshot;
    },
    enabled: !!api && !!path && !changing,
  });
  const loaded = path ? snapshotQuery.data ?? null : null;
  const [migration, setMigration] = useState<{ vaultId: string | null; error: string | null }>({ vaultId: null, error: null });
  // Before paint: a folder opened from its cached snapshot must not render one empty frame.
  useLayoutEffect(() => {
    if (!loaded) return;
    try {
      migrateLocalWorkspaceStorage(window.localStorage, loaded);
      setMigration({ vaultId: loaded.vaultId, error: null });
    } catch {
      setMigration({ vaultId: loaded.vaultId, error: 'Local Vault state could not be restored. Free storage space and refresh the vault.' });
    }
  }, [loaded, snapshotQuery.dataUpdatedAt]);
  const snapshot = loaded?.vaultId === migration.vaultId && !migration.error ? loaded : null;
  const vaultId = snapshot?.vaultId ?? null;
  if (context.path !== path || context.vaultId !== vaultId) {
    setContext({ path, vaultId, generation: context.generation + 1 });
  }
  const generation = context.generation;
  useLayoutEffect(() => {
    access.current = { generation, transitions, vaultId, changing };
  }, [generation, transitions, vaultId, changing]);

  useEffect(() => {
    if (!api || !path || changing) return;
    const generation = access.current.generation;
    return api.localVault.onDidChange(({ snapshot: next }) => {
      if (access.current.generation !== generation || access.current.changing) return;
      if (!next) return;
      // Another folder's event refreshes only that folder's cache; it never selects the folder.
      // While a folder of the set opens, an event may still come from the previous one.
      if (next.vaultId !== access.current.vaultId || pendingFocus.current) {
        cacheLocalVaultSnapshot(queryClient, next);
        return;
      }
      queryClient.setQueryData(getLocalVaultSnapshotQueryKey(path), next);
    });
  }, [api, path, changing, vaultId, queryClient]);

  const focusSequence = useRef(0);
  const sessionApi = useMemo(() => {
    if (!api) return undefined;
    // The guard reads the live access only when a call runs (the bound state is passed here).
    // oxlint-disable-next-line react/refs
    const guarded = guardLocalVaultApi(api, () => access.current, { generation, transitions, vaultId, changing });
    const transition = async <T,>(operation: () => Promise<T>) => {
      if (access.current.changing) throw new Error('Local Vault is already changing. Try again when it is ready.');
      beforeChange.current();
      access.current.changing = true;
      access.current.generation += 1;
      access.current.transitions = (access.current.transitions ?? 0) + 1;
      setContext((current) => ({ ...current, generation: current.generation + 1 }));
      setTransitions((current) => current + 1);
      setChanging(true);
      try {
        await queryClient.cancelQueries({ queryKey: ['electron', 'local-vault'] });
        return await operation();
      } finally {
        access.current.changing = false;
        setChanging(false);
      }
    };
    /** Asks the user to confirm the folder, then adds and opens it. */
    const addConfirmedFolder = async (path: string): Promise<ChooseLocalVaultResult> => {
      if (!(await confirmVaultFolder(api, path))) return { canceled: true };
      const picked = await api.localVault.choosePath({ path });
      if (picked.settings) {
        queryClient.setQueryData(['electron', 'settings'], picked.settings);
      }
      if (picked.snapshot) queryClient.setQueryData(getLocalVaultSnapshotQueryKey(getActiveLocalVaultPath(picked.settings)), picked.snapshot);
      return picked;
    };
    return {
      ...guarded,
      localVault: {
        ...guarded.localVault,
        addFolder: (path: string) => transition(() => addConfirmedFolder(path)),
        choose: () => transition(async () => {
          if (pickFolder) {
            // Start beside the current vault, among its siblings: the folder to add is usually a
            // neighbour, and starting inside the vault offered to add it again.
            const current = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
            const activePath = getActiveLocalVaultPath(current);
            const path = await pickFolder(
              activePath ? parentDirectory(activePath) : undefined,
              current?.localVault.vaults.map((vault) => vault.path) ?? [],
            );
            return path ? addConfirmedFolder(path) : { canceled: true };
          }
          const result = await api.localVault.choose();
          if (!result.canceled && result.settings) {
            if (result.snapshot) queryClient.setQueryData(getLocalVaultSnapshotQueryKey(getActiveLocalVaultPath(result.settings)), result.snapshot);
            queryClient.setQueryData(['electron', 'settings'], result.settings);
          }
          return result;
        }),
        disconnect: () => transition(async () => {
          const next = await api.localVault.disconnect();
          queryClient.setQueryData(['electron', 'settings'], next);
          return next;
        }),
        switchVault: (vaultId: string) => transition(async () => {
          // Opening a folder outside the working set leaves the set, so the sidebar never shows
          // roots the open folder does not belong to.
          const current = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
          const workspace = getActiveLocalWorkspace(current);
          if (workspace && !workspace.vaultIds.includes(vaultId)) {
            const cleared = await api.localVault.updateWorkspace({ type: 'activate', id: null });
            queryClient.setQueryData(['electron', 'settings'], cleared.settings);
          }
          const result = await api.localVault.activate({ vaultId });
          queryClient.setQueryData(['electron', 'settings'], result.settings);
          if (result.snapshot) {
            queryClient.setQueryData(getLocalVaultSnapshotQueryKey(getActiveLocalVaultPath(result.settings)), result.snapshot);
          }
          return result;
        }),
        openStandaloneVault: (vaultId: string) => transition(async () => {
          const current = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
          if (getActiveLocalWorkspace(current)) {
            const cleared = await api.localVault.updateWorkspace({ type: 'activate', id: null });
            queryClient.setQueryData(['electron', 'settings'], cleared.settings);
          }
          const result = await api.localVault.activate({ vaultId });
          queryClient.setQueryData(['electron', 'settings'], result.settings);
          if (result.snapshot) queryClient.setQueryData(getLocalVaultSnapshotQueryKey(getActiveLocalVaultPath(result.settings)), result.snapshot);
          return result;
        }),
        updateWorkspace: (mutation: LocalWorkspaceMutation) => transition(async () => {
          const result = await api.localVault.updateWorkspace(mutation);
          queryClient.setQueryData(['electron', 'settings'], result.settings);
          if (result.snapshot) {
            queryClient.setQueryData(getLocalVaultSnapshotQueryKey(getActiveLocalVaultPath(result.settings)), result.snapshot);
          }
          return result;
        }),
        focusVault: async (vaultId: string) => {
          if (access.current.changing) throw new Error('Local Vault is already changing. Try again when it is ready.');
          const current = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
          const workspace = getActiveLocalWorkspace(current);
          const target = current?.localVault.vaults.find((vault) => vault.id === vaultId);
          if (!current || !target || !workspace?.vaultIds.includes(vaultId)) {
            throw new Error('That folder is not in the open workspace.');
          }
          const sequence = ++focusSequence.current;
          // Reads of the new folder wait for this, so none can take the previous folder's answer.
          const activation = api.localVault.activate({ vaultId });
          pendingFocus.current = activation;
          // Show the folder from what the sidebar already holds, then let the scan confirm it.
          const cached = queryClient.getQueryData<LocalVaultSnapshot>(getLocalVaultVaultSnapshotQueryKey(vaultId));
          if (cached) queryClient.setQueryData(getLocalVaultSnapshotQueryKey(target.path), cached);
          queryClient.setQueryData<ElectronSafeSettings>(['electron', 'settings'], {
            ...current,
            localVault: { ...current.localVault, activeVaultId: vaultId },
          });
          try {
            const result = await activation;
            if (result.snapshot) {
              queryClient.setQueryData(getLocalVaultSnapshotQueryKey(getActiveLocalVaultPath(result.settings)), result.snapshot);
            }
            // The latest focus says which folder the main process opened, even when a settings refetch
            // replaced the optimistic id meanwhile; an older one leaves the cache to the newer focus.
            if (sequence === focusSequence.current) {
              queryClient.setQueryData<ElectronSafeSettings>(['electron', 'settings'], (latest) => latest ? {
                ...latest,
                localVault: { ...latest.localVault, activeVaultId: result.settings.localVault.activeVaultId },
              } : result.settings);
            }
            return result;
          } catch (error) {
            // A later focus owns the optimistic folder now; only the latest one may put it back. What
            // it puts back may itself be optimistic, so the main process's settings then confirm it.
            if (sequence === focusSequence.current) {
              queryClient.setQueryData<ElectronSafeSettings>(['electron', 'settings'], (latest) => latest && latest.localVault.activeVaultId === vaultId ? {
                ...latest, localVault: { ...latest.localVault, activeVaultId: current.localVault.activeVaultId },
              } : latest);
              void queryClient.invalidateQueries({ queryKey: ['electron', 'settings'], exact: true });
            }
            throw error;
          } finally {
            if (pendingFocus.current === activation) pendingFocus.current = null;
          }
        },
        reorderWorkspace: async (id: string, vaultIds: string[]) => {
          const current = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
          const workspace = current?.localVault.workspaces.find((candidate) => candidate.id === id);
          // Only a pure reorder skips the transition; adding or removing folders can move the
          // active folder, which must cancel reads like any other switch.
          if (!current || !workspace || workspace.vaultIds.length !== vaultIds.length
            || !workspace.vaultIds.every((vaultId) => vaultIds.includes(vaultId))) {
            throw new Error('That folder order no longer matches the workspace.');
          }
          // Show the new order at once; the write only confirms it.
          queryClient.setQueryData<ElectronSafeSettings>(['electron', 'settings'], {
            ...current,
            localVault: {
              ...current.localVault,
              workspaces: current.localVault.workspaces.map((candidate) => (
                candidate.id === id ? { ...candidate, vaultIds } : candidate
              )),
            },
          });
          try {
            const result = await api.localVault.updateWorkspace({ type: 'setVaults', id, vaultIds });
            queryClient.setQueryData<ElectronSafeSettings>(['electron', 'settings'], (latest) => latest ? {
              ...latest, localVault: { ...latest.localVault, workspaces: latest.localVault.workspaces.map((candidate) => candidate.id === id && candidate.vaultIds.join() === vaultIds.join() ? result.settings.localVault.workspaces.find((saved) => saved.id === id) ?? candidate : candidate) },
            } : result.settings);
          } catch (error) {
            queryClient.setQueryData<ElectronSafeSettings>(['electron', 'settings'], (latest) => latest ? {
              ...latest,
              localVault: { ...latest.localVault, workspaces: latest.localVault.workspaces.map((candidate) => candidate.id === id && candidate.vaultIds.join() === vaultIds.join() ? { ...candidate, vaultIds: workspace.vaultIds } : candidate) },
            } : latest);
            throw error;
          }
        },
        forgetVault: (vaultId: string) => transition(async () => {
          const result = await api.localVault.forget({ vaultId });
          queryClient.setQueryData(['electron', 'settings'], result.settings);
          if (result.snapshot) {
            queryClient.setQueryData(getLocalVaultSnapshotQueryKey(getActiveLocalVaultPath(result.settings)), result.snapshot);
          } else {
            queryClient.setQueryData(getLocalVaultSnapshotQueryKey(), null);
          }
          return result;
        }),
      },
    };
  }, [api, beforeChange, pickFolder, queryClient, generation, transitions, vaultId, changing]);

  const error = migration.vaultId === loaded?.vaultId ? migration.error : null;
  return {
    api: sessionApi,
    snapshot,
    /** The stored path of the folder the snapshot belongs to (its root path is the resolved one). */
    snapshotPath: snapshot ? path : null,
    snapshotQuery,
    vaultId,
    isChanging: changing,
    isLoading: !!path && !snapshot && !snapshotQuery.isError && !error,
    error,
  };
}
