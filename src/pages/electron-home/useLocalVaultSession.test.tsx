import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ElectronSafeSettings, HackDeskElectronAPI } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';
import { defaultSettings, getActiveLocalVaultPath } from '@/lib/settings';
import { confirmDialog } from '@/components/ConfirmDialogHost';
import { useLocalVaultSession } from './useLocalVaultSession';
import { useElectronSettings } from './useElectronSettings';

vi.mock('@/components/ConfirmDialogHost', () => ({ confirmDialog: vi.fn(async () => ({ confirmed: true })) }));
import { useNoteWorkspaceTabs } from './useNoteWorkspaceTabs';
import { getLocalVaultDocumentQueryKey, getLocalVaultSnapshotQueryKey, getLocalVaultVaultSnapshotQueryKey, guardLocalVaultApi, type VaultAccess } from './local-vault-query';

const snapshot = (id: string): LocalVaultSnapshot => ({ vaultId: id, rootPath: `/tmp/${id}`, folders: [], notes: [] });
const settings = (path: string | null): ElectronSafeSettings => ({
  ...defaultSettings,
  localVault: path
    ? { vaults: [{ id: `vault-${path}`, path }], activeVaultId: `vault-${path}`, workspaces: [], activeWorkspaceId: null }
    : { vaults: [], activeVaultId: null, workspaces: [], activeWorkspaceId: null },
  hasHackmdApiToken: false,
  hackmdAccounts: { accounts: [], activeAccountId: null },
  hasLocalVault: !!path,
  hackmdCliConfig: { hasAccessToken: false, hasCustomEndpoint: false },
  shouldShowHackmdOnboarding: false,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(pickFolder?: () => Promise<string | null>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const changed = vi.fn();
  const api = {
    settings: { get: vi.fn(async () => settings('/tmp/A')) },
    localVault: {
      getSnapshot: vi.fn(async () => {
        const path = getActiveLocalVaultPath(client.getQueryData<ElectronSafeSettings>(['electron', 'settings']));
        return snapshot(path ? path.split('/').at(-1) ?? 'A' : 'A');
      }),
      choose: vi.fn(async () => ({ canceled: false, settings: settings('/tmp/B'), snapshot: snapshot('B') })),
      measure: vi.fn(async ({ path }: { path: string }) => ({ path, name: path.split('/').at(-1), notes: 2, exceedsLimit: false, limit: 20_000 })),
      choosePath: vi.fn(async ({ path }: { path: string }) => ({
        canceled: false as const,
        settings: settings(path),
        snapshot: snapshot(path.split('/').at(-1) ?? path),
      })),
      disconnect: vi.fn(async () => settings(null)),
      activate: vi.fn(async () => ({ settings: settings('/tmp/B'), snapshot: snapshot('B') })),
      forget: vi.fn(async () => ({ settings: settings(null), snapshot: null })),
      getVaultSnapshot: vi.fn(async ({ vaultId }: { vaultId: string }) => snapshot(vaultId)),
      updateWorkspace: vi.fn(async (mutation: { id: string; vaultIds: string[] }) => {
        const current = client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!;
        return {
          settings: {
            ...current,
            localVault: {
              ...current.localVault,
              workspaces: current.localVault.workspaces.map((workspace) => (
                workspace.id === mutation.id ? { ...workspace, vaultIds: mutation.vaultIds } : workspace
              )),
            },
          },
          snapshot: snapshot('A'),
        };
      }),
      readNote: vi.fn(async () => ({ content: 'A' })),
      onDidChange: vi.fn((callback) => { changed.mockImplementation(callback); return () => {}; }),
    },
  } as unknown as HackDeskElectronAPI;
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  function useFixture() {
    const beforeChange = useRef(() => {});
    const currentSettings = useElectronSettings(api);
    const session = useLocalVaultSession(api, currentSettings.data, beforeChange, pickFolder);
    const tabs = useNoteWorkspaceTabs(session.vaultId ? `local:${session.vaultId}` : null);
    const flush = tabs.flush;
    useLayoutEffect(() => { beforeChange.current = flush; }, [flush]);
    return { session, tabs };
  }
  return { api, client, changed, ...renderHook(useFixture, { wrapper }) };
}
afterEach(() => { cleanup(); localStorage.clear(); onlineManager.setOnline(true); vi.restoreAllMocks(); });

describe('Local Vault session', () => {
  it('leaves the current workspace before opening a member as a standalone folder', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const current = settings('/tmp/A');
    current.localVault.workspaces = [{ id: 'work', name: 'Work', vaultIds: [current.localVault.activeVaultId!] }];
    current.localVault.activeWorkspaceId = 'work';
    f.client.setQueryData(['electron', 'settings'], current);
    vi.mocked(f.api.localVault.updateWorkspace).mockResolvedValueOnce({ settings: settings('/tmp/A'), snapshot: snapshot('A') });
    await act(async () => { await f.result.current.session.api!.localVault.openStandaloneVault('vault-B'); });
    expect(f.api.localVault.updateWorkspace).toHaveBeenCalledWith({ type: 'activate', id: null });
    expect(f.api.localVault.activate).toHaveBeenCalledWith({ vaultId: 'vault-B' });
    expect(vi.mocked(f.api.localVault.updateWorkspace).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(f.api.localVault.activate).mock.invocationCallOrder[0]);
  });
  it('loads settings and the vault while offline', async () => {
    onlineManager.setOnline(false);
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    expect(f.api.settings.get).toHaveBeenCalled();
    expect(f.api.localVault.getSnapshot).toHaveBeenCalled();
  });

  it('waits for snapshot identity and rejects operations before it is ready', async () => {
    const f = fixture();
    expect(f.result.current.session.vaultId).toBeNull();
    await expect(f.result.current.session.api!.localVault.readNote('note')).rejects.toThrow('still loading');
    expect(f.api.localVault.readNote).not.toHaveBeenCalled();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
  });

  it('flushes immediately, cancels old requests and ignores late responses and watcher events', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    act(() => { void f.result.current.tabs.openRecoverableDraftNote({ content: 'Last A input' }); });
    const delayed = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['readNote']>>>();
    vi.mocked(f.api.localVault.readNote).mockReturnValueOnce(delayed.promise);
    const oldApi = f.result.current.session.api!;
    const read = oldApi.localVault.readNote('same-note');
    const rejection = expect(read).rejects.toThrow('changed');
    const oldEvent = f.changed.getMockImplementation()!;
    await act(async () => { await f.result.current.session.api!.localVault.choose(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('B'));
    delayed.resolve({ content: 'late A' } as Awaited<ReturnType<HackDeskElectronAPI['localVault']['readNote']>>);
    await rejection;
    await expect(oldApi.localVault.readNote('same-note')).rejects.toThrow('still loading');
    act(() => { oldEvent({ snapshot: snapshot('A') }); });
    expect(f.result.current.session.vaultId).toBe('B');
    expect(f.client.getQueryData(getLocalVaultSnapshotQueryKey('/tmp/B'))).toEqual(snapshot('B'));
    expect(localStorage.getItem('hackdesk_note_workspace:local:A')).toContain('Last A input');
    expect(f.result.current.tabs.state.tabs).toEqual({});
    expect(getLocalVaultDocumentQueryKey('same-note', 'A')).not.toEqual(getLocalVaultDocumentQueryKey('same-note', 'B'));
  });

  it('reads another folder of the set even while the open folder is changing', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const pending = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['activate']>>>();
    vi.mocked(f.api.localVault.activate).mockReturnValueOnce(pending.promise);
    const sessionApi = f.result.current.session.api!;
    let switching!: Promise<unknown>;
    act(() => { switching = sessionApi.localVault.switchVault('vault-B'); });
    await waitFor(() => expect(f.result.current.session.isChanging).toBe(true));

    await expect(f.result.current.session.api!.localVault.getVaultSnapshot({ vaultId: 'vault-C' }))
      .resolves.toEqual(snapshot('vault-C'));

    pending.resolve({ settings: settings('/tmp/B'), snapshot: snapshot('B') });
    await act(async () => { await switching; });
  });

  it('opens another folder of the set without a transition, from the folder it already scanned', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const base = f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!;
    act(() => {
      f.client.setQueryData<ElectronSafeSettings>(['electron', 'settings'], {
        ...base,
        localVault: {
          ...base.localVault,
          vaults: [...base.localVault.vaults, { id: 'vault-/tmp/B', path: '/tmp/B' }],
          workspaces: [{ id: 'work', name: 'Work', vaultIds: ['vault-/tmp/A', 'vault-/tmp/B'] }],
          activeWorkspaceId: 'work',
        },
      });
      f.client.setQueryData(getLocalVaultVaultSnapshotQueryKey('vault-/tmp/B'), snapshot('B'));
    });
    const scan = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['activate']>>>();
    vi.mocked(f.api.localVault.activate).mockReturnValueOnce(scan.promise);
    const sessionApi = f.result.current.session.api!;
    const changing: boolean[] = [];
    let focusing!: Promise<unknown>;
    act(() => { focusing = sessionApi.localVault.focusVault('vault-/tmp/B'); });

    // B shows from its cached scan before the main process answers.
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('B'));
    changing.push(f.result.current.session.isChanging);
    const settled = f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!;
    scan.resolve({ settings: settled, snapshot: snapshot('B') });
    await act(async () => { await focusing; });

    expect(changing).toEqual([false]);
    expect(f.result.current.session.isChanging).toBe(false);
    await expect(f.result.current.session.api!.localVault.focusVault('vault-elsewhere')).rejects.toThrow('not in the open workspace');
  });

  function openWorkingSet(f: ReturnType<typeof fixture>) {
    const base = f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!;
    const next: ElectronSafeSettings = {
      ...base,
      localVault: {
        ...base.localVault,
        vaults: [...base.localVault.vaults, { id: 'vault-/tmp/B', path: '/tmp/B' }, { id: 'vault-/tmp/C', path: '/tmp/C' }],
        workspaces: [{ id: 'work', name: 'Work', vaultIds: ['vault-/tmp/A', 'vault-/tmp/B', 'vault-/tmp/C'] }],
        activeWorkspaceId: 'work',
      },
    };
    act(() => { f.client.setQueryData(['electron', 'settings'], next); });
    return next;
  }

  it('loads a folder whose scan reports its resolved path, not the stored one', async () => {
    const f = fixture();
    // macOS resolves /tmp to /private/tmp; the main process reports the resolved root.
    vi.mocked(f.api.localVault.getSnapshot).mockImplementation(async () => ({ ...snapshot('A'), rootPath: '/private/tmp/A' }));
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    expect(f.result.current.session.snapshotPath).toBe('/tmp/A');
  });

  it('never files the folder the main process still has open under the folder being opened', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    openWorkingSet(f);
    // The main process answers with A until the focus lands; B was never scanned in this window.
    let mainFolder = 'A';
    vi.mocked(f.api.localVault.getSnapshot).mockImplementation(async () => snapshot(mainFolder));
    const scan = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['activate']>>>();
    vi.mocked(f.api.localVault.activate).mockReturnValueOnce(scan.promise);
    let focusing!: Promise<unknown>;
    act(() => { focusing = f.result.current.session.api!.localVault.focusVault('vault-/tmp/B'); });

    // A read of B's key waits for the focus instead of taking A's answer.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(f.client.getQueryData(getLocalVaultSnapshotQueryKey('/tmp/B'))).toBeUndefined();
    // A watcher event from A during the focus refreshes A, never B's key.
    act(() => { f.changed({ snapshot: snapshot('A') }); });
    expect(f.client.getQueryData(getLocalVaultSnapshotQueryKey('/tmp/B'))).toBeUndefined();

    mainFolder = 'B';
    const opened = { ...f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])! };
    await act(async () => { scan.resolve({ settings: opened, snapshot: snapshot('B') }); await focusing; });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('B'));
    expect(f.client.getQueryData(getLocalVaultSnapshotQueryKey('/tmp/B'))).toEqual(snapshot('B'));
  });

  it('leaves the folder the main process has open after overlapping focuses both fail', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const stored = openWorkingSet(f);
    vi.mocked(f.api.settings.get).mockResolvedValue(stored);
    const toB = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['activate']>>>();
    const toC = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['activate']>>>();
    vi.mocked(f.api.localVault.activate).mockReturnValueOnce(toB.promise).mockReturnValueOnce(toC.promise);
    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    act(() => { first = f.result.current.session.api!.localVault.focusVault('vault-/tmp/B'); });
    act(() => { second = f.result.current.session.api!.localVault.focusVault('vault-/tmp/C'); });
    const firstFailed = expect(first).rejects.toThrow('B failed');
    const secondFailed = expect(second).rejects.toThrow('C failed');

    await act(async () => { toB.reject(new Error('B failed')); await firstFailed; });
    await act(async () => { toC.reject(new Error('C failed')); await secondFailed; });

    // The second focus captured B's optimistic id; the main process still has A open.
    await waitFor(() => expect(f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!.localVault.activeVaultId).toBe('vault-/tmp/A'));
  });

  it('ends on the folder the latest focus opened even when an earlier failure refetches settings', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const stored = openWorkingSet(f);
    // The failed focus re-reads settings; that read answers late, with the folder open before.
    const staleRead = deferred<ElectronSafeSettings>();
    vi.mocked(f.api.settings.get).mockReturnValueOnce(staleRead.promise);
    const toC = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['activate']>>>();
    vi.mocked(f.api.localVault.activate)
      .mockRejectedValueOnce(new Error('B failed'))
      .mockReturnValueOnce(toC.promise);
    await act(async () => {
      await expect(f.result.current.session.api!.localVault.focusVault('vault-/tmp/B')).rejects.toThrow('B failed');
    });
    let focusing!: Promise<unknown>;
    act(() => { focusing = f.result.current.session.api!.localVault.focusVault('vault-/tmp/C'); });

    await act(async () => { staleRead.resolve(stored); await staleRead.promise; });
    const opened = { ...stored, localVault: { ...stored.localVault, activeVaultId: 'vault-/tmp/C' } };
    await act(async () => { toC.resolve({ settings: opened, snapshot: { ...snapshot('C'), rootPath: '/tmp/C' } }); await focusing; });

    expect(f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!.localVault.activeVaultId).toBe('vault-/tmp/C');
  });

  it('reorders a working set without reloading the open folder', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const base = f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!;
    act(() => {
      f.client.setQueryData<ElectronSafeSettings>(['electron', 'settings'], {
        ...base,
        localVault: {
          ...base.localVault,
          vaults: [...base.localVault.vaults, { id: 'vault-/tmp/B', path: '/tmp/B' }],
          workspaces: [{ id: 'work', name: 'Work', vaultIds: ['vault-/tmp/A', 'vault-/tmp/B'] }],
          activeWorkspaceId: 'work',
        },
      });
    });
    const beforeReorder = f.result.current.session.api!;
    const reorder = beforeReorder.localVault.reorderWorkspace('work', ['vault-/tmp/B', 'vault-/tmp/A']);
    // The new order shows before the write returns.
    expect(f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])?.localVault.workspaces[0].vaultIds)
      .toEqual(['vault-/tmp/B', 'vault-/tmp/A']);
    await act(async () => { await reorder; });

    expect(f.result.current.session.isChanging).toBe(false);
    expect(f.result.current.session.vaultId).toBe('A');
    // Calls made before the reorder still apply: the open folder did not change.
    await expect(beforeReorder.localVault.readNote('note')).resolves.toEqual({ content: 'A' });
    await expect(beforeReorder.localVault.reorderWorkspace('work', ['vault-/tmp/A'])).rejects.toThrow('no longer matches');
  });

  it('keeps the workspace on cancel; blocks Quick Hack-style submission while choosing', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    act(() => { void f.result.current.tabs.openRecoverableDraftNote({ content: 'Keep A' }); });
    const state = f.result.current.tabs.state;
    const pending = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['choose']>>>();
    vi.mocked(f.api.localVault.choose).mockReturnValueOnce(pending.promise);
    let choice!: Promise<unknown>;
    act(() => { choice = f.result.current.session.api!.localVault.choose(); });
    await waitFor(() => expect(f.result.current.session.isChanging).toBe(true));
    expect(f.result.current.session.vaultId).toBe('A');
    await expect(f.result.current.session.api!.localVault.readNote('note')).rejects.toThrow('still loading');
    await act(async () => { pending.resolve({ canceled: true }); await choice; });
    expect(f.result.current.session.isChanging).toBe(false);
    expect(f.result.current.tabs.state).toEqual(state);
  });

  it('preserves saved workspace after Forget and reconnecting to the same vault', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    act(() => { void f.result.current.tabs.openRecoverableDraftNote({ content: 'Return to A' }); });
    await act(async () => { await f.result.current.session.api!.localVault.disconnect(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBeNull());
    vi.mocked(f.api.localVault.choose).mockResolvedValueOnce({ canceled: false, settings: settings('/tmp/A'), snapshot: snapshot('A') });
    await act(async () => { await f.result.current.session.api!.localVault.choose(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    expect(Object.values(f.result.current.tabs.state.drafts)[0].content).toBe('Return to A');
  });

  it('keeps the Local workspace unresolved after a snapshot failure', async () => {
    const f = fixture();
    vi.mocked(f.api.localVault.getSnapshot).mockRejectedValue(new Error('Cannot scan vault'));
    await waitFor(() => expect(f.result.current.session.snapshotQuery.isError).toBe(true));
    expect(f.result.current.session.vaultId).toBeNull();
    expect(localStorage.getItem('hackdesk_note_workspace:local:A')).toBeNull();
  });

  it('chooses a vault from the in-app picker without the native dialog', async () => {
    const f = fixture(() => Promise.resolve('/tmp/C'));
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));

    await act(async () => {
      await f.result.current.session.api!.localVault.choose();
    });

    expect(f.api.localVault.choose).not.toHaveBeenCalled();
    // The app's own dialog asks first, saying how much it will read.
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Use “C” as a vault folder?',
      detail: expect.stringContaining('2 Markdown notes in /tmp/C'),
    }));
    expect(f.api.localVault.choosePath).toHaveBeenCalledWith({ path: '/tmp/C' });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('C'));
    expect(f.client.getQueryData(getLocalVaultSnapshotQueryKey('/tmp/C'))).toEqual(snapshot('C'));
  });

  it('adds nothing when the folder is not confirmed', async () => {
    vi.mocked(confirmDialog).mockResolvedValueOnce({ confirmed: false });
    const f = fixture(() => Promise.resolve('/tmp/C'));
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));

    await act(async () => {
      await f.result.current.session.api!.localVault.choose();
    });

    expect(f.api.localVault.measure).toHaveBeenCalledWith({ path: '/tmp/C' });
    expect(f.api.localVault.choosePath).not.toHaveBeenCalled();
    expect(f.result.current.session.vaultId).toBe('A');
  });

  it('keeps the vault when the in-app picker is cancelled', async () => {
    const f = fixture(() => Promise.resolve(null));
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));

    await act(async () => {
      await f.result.current.session.api!.localVault.choose();
    });

    expect(f.api.localVault.choose).not.toHaveBeenCalled();
    expect(f.api.localVault.choosePath).not.toHaveBeenCalled();
    expect(f.result.current.session.vaultId).toBe('A');
  });

  it('ignores an old snapshot that arrives after switching to another vault', async () => {    const f = fixture();
    const oldScan = deferred<LocalVaultSnapshot>();
    vi.mocked(f.api.localVault.getSnapshot).mockReturnValueOnce(oldScan.promise);
    await waitFor(() => expect(f.api.localVault.getSnapshot).toHaveBeenCalledOnce());
    expect(f.result.current.session.vaultId).toBeNull();
    await act(async () => { await f.result.current.session.api!.localVault.choose(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('B'));
    await act(async () => { oldScan.resolve(snapshot('A')); await oldScan.promise; });
    expect(f.result.current.session.vaultId).toBe('B');
    expect(f.client.getQueryData(getLocalVaultSnapshotQueryKey('/tmp/B'))).toEqual(snapshot('B'));
  });

  it('retries migration after freeing storage and refreshing an unchanged snapshot', async () => {
    const write = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'hackdesk_local_workspace_backup_v1') throw new Error('Storage full');
      write.call(this, key, value);
    });
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.error).toContain('Free storage space'));
    expect(f.result.current.session.vaultId).toBeNull();
    spy.mockRestore();
    await act(async () => { await f.result.current.session.snapshotQuery.refetch(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    expect(f.result.current.session.error).toBeNull();
  });

  it('rejects an open-folder operation that completes after A → B → A, even with the same vault ID', async () => {
    const pending = deferred<unknown>();
    const api = { localVault: { createFolder: vi.fn(() => pending.promise) } } as unknown as HackDeskElectronAPI;
    const access: VaultAccess = { vaultId: 'A', generation: 1, transitions: 0, changing: false };
    const guarded = guardLocalVaultApi(api, () => access);
    const operation = guarded.localVault.createFolder({ name: 'New', parentPath: null });
    const rejection = expect(operation).rejects.toThrow('changed');
    access.generation = 3;
    pending.resolve({});
    await rejection;
  });

  it("names this window's folder on folder calls, so another window's active folder is never used", async () => {
    const api = { localVault: {
      createNote: vi.fn(async () => ({})),
      createFolder: vi.fn(async () => ({})),
      revealRoot: vi.fn(async () => undefined),
      readNote: vi.fn(async () => ({})),
    } } as unknown as HackDeskElectronAPI;
    const access: VaultAccess = { vaultId: 'A', generation: 1, transitions: 0, changing: false };
    const guarded = guardLocalVaultApi(api, () => access);

    await guarded.localVault.createNote({ title: 'Plan' });
    await guarded.localVault.createFolder({ name: 'Projects', parentPath: null });
    await guarded.localVault.revealRoot();
    await guarded.localVault.readNote('note');

    expect(api.localVault.createNote).toHaveBeenCalledWith({ title: 'Plan', vaultId: 'A' });
    expect(api.localVault.createFolder).toHaveBeenCalledWith({ name: 'Projects', parentPath: null, vaultId: 'A' });
    expect(api.localVault.revealRoot).toHaveBeenCalledWith({ vaultId: 'A' });
    // A note call finds its folder by the note itself.
    expect(api.localVault.readNote).toHaveBeenCalledWith('note');
  });

  it('refreshes the folder its key already holds, whichever folder is active now', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    vi.mocked(f.api.localVault.getSnapshot).mockClear();
    await act(async () => { await f.result.current.session.snapshotQuery.refetch(); });
    expect(f.api.localVault.getSnapshot).toHaveBeenCalledWith({ vaultId: 'A' });
  });

  it('keeps a note read across another folder of the set opening, but not across a transition', async () => {
    const api = { localVault: { readNote: vi.fn() } } as unknown as HackDeskElectronAPI;
    const access: VaultAccess = { vaultId: 'A', generation: 1, transitions: 0, changing: false };
    const guarded = guardLocalVaultApi(api, () => access);

    const focused = deferred<string>();
    vi.mocked(api.localVault.readNote).mockReturnValueOnce(focused.promise as never);
    const read = guarded.localVault.readNote('note');
    // Opening folder B of the set changes the open folder, not the note's own folder.
    access.vaultId = 'B';
    access.generation = 2;
    focused.resolve('note text');
    await expect(read).resolves.toBe('note text');

    const moved = deferred<string>();
    vi.mocked(api.localVault.readNote).mockReturnValueOnce(moved.promise as never);
    const stale = guardLocalVaultApi(api, () => access).localVault.readNote('note');
    access.transitions = 1;
    moved.resolve('late');
    await expect(stale).rejects.toThrow('changed');
  });

});
