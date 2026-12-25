import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { ElectronSafeSettings, HackDeskElectronAPI } from '@/lib/electron-api';
import { defaultSettings } from '@/lib/settings';
import { confirmDialog } from '@/components/ConfirmDialogHost';
import { useLocalVaultSession } from './useLocalVaultSession';
import { useElectronSettings } from './useElectronSettings';

vi.mock('@/components/ConfirmDialogHost', () => ({ confirmDialog: vi.fn(async () => ({ confirmed: true })) }));
import { useNoteWorkspaceTabs } from './useNoteWorkspaceTabs';
import { getVaultListsQueryKey } from './local-vault-query';

/** Folder A is `vault-/tmp/A` in the settings, and `A` in its own manifest. */
const listing = (id: string): WorkspaceLists => ({ workspace: id, folders: [], notes: [], skippedFiles: [] });
const storedId = (id: string) => `vault-/tmp/${id}`;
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
  // Fresh for a minute, as in App.tsx.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  const read = vi.fn(async (_scheme: string, _method: string, id: string) => listing(id.split('/').at(-1)!));
  const api = {
    settings: { get: vi.fn(async () => settings('/tmp/A')) },
    providers: { call: read },
    localVault: {
      choose: vi.fn(async () => ({ canceled: false, settings: settings('/tmp/B'), lists: listing('B') })),
      measure: vi.fn(async ({ path }: { path: string }) => ({ path, name: path.split('/').at(-1), notes: 2, exceedsLimit: false, limit: 20_000 })),
      choosePath: vi.fn(async ({ path }: { path: string }) => ({ canceled: false as const, settings: settings(path), lists: listing(path.split('/').at(-1)!) })),
      disconnect: vi.fn(async () => settings(null)),
      activate: vi.fn(async () => settings('/tmp/B')),
      forget: vi.fn(async () => settings(null)),
      updateWorkspace: vi.fn(async (mutation: { id: string; vaultIds: string[] }) => {
        const current = client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!;
        return {
          ...current,
          localVault: {
            ...current.localVault,
            workspaces: current.localVault.workspaces.map((workspace) => (
              workspace.id === mutation.id ? { ...workspace, vaultIds: mutation.vaultIds } : workspace
            )),
          },
        };
      }),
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
  return { api, client, read, ...renderHook(useFixture, { wrapper }) };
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
    vi.mocked(f.api.localVault.updateWorkspace).mockResolvedValueOnce(settings('/tmp/A'));
    await act(async () => { await f.result.current.session.folders!.openAlone('vault-B'); });
    expect(f.api.localVault.updateWorkspace).toHaveBeenCalledWith({ type: 'activate', id: null });
    expect(f.api.localVault.activate).toHaveBeenCalledWith({ vaultId: 'vault-B' });
    expect(vi.mocked(f.api.localVault.updateWorkspace).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(f.api.localVault.activate).mock.invocationCallOrder[0]);
  });
  it('loads settings and the vault while offline', async () => {
    onlineManager.setOnline(false);
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    expect(f.api.settings.get).toHaveBeenCalled();
    expect(f.read).toHaveBeenCalledExactlyOnceWith('vault', 'list', storedId('A'));
  });

  it("keeps the last text typed in the folder it leaves, and shows none of that folder's reads", async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    act(() => { f.result.current.tabs.openDraftNote({ content: 'Last A input' }); });
    const late = deferred<WorkspaceLists>();
    f.read.mockReturnValueOnce(late.promise);
    void f.result.current.session.listsQuery.refetch();
    const isKept = () => localStorage.getItem('hackdesk_note_workspace:local:A')?.includes('Last A input') ?? false;
    let keptBefore = false;
    vi.mocked(f.api.localVault.choose).mockImplementationOnce(async () => {
      keptBefore = isKept();
      return { canceled: false, settings: settings('/tmp/B') };
    });
    await act(async () => { await f.result.current.session.folders!.choose(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('B'));
    await act(async () => { late.resolve(listing('A')); await late.promise; });
    expect(f.result.current.session.lists).toEqual(listing('B'));
    expect([keptBefore, isKept()]).toEqual([true, true]);
    expect(f.result.current.tabs.state.tabs).toEqual({});
  });

  it('shows the folder that was open until the next one is read, and changes one at a time', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const pending = deferred<WorkspaceLists>();
    f.read.mockReturnValueOnce(pending.promise);
    let switching!: Promise<unknown>;
    act(() => { switching = f.result.current.session.folders!.switchTo(storedId('B')); });
    await waitFor(() => expect(f.read).toHaveBeenLastCalledWith('vault', 'list', storedId('B')));
    expect(f.result.current.session).toMatchObject({ vaultId: 'A', isChanging: true });
    await expect(f.result.current.session.folders!.choose()).rejects.toThrow('already changing');

    await act(async () => { pending.resolve(listing('B')); await switching; });
    expect(f.result.current.session).toMatchObject({ vaultId: 'B', isChanging: false });
  });

  it('stays in the folder that is open when the next one cannot be read', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    f.read.mockRejectedValueOnce(new Error('That local folder is no longer available.'));
    await act(async () => {
      await expect(f.result.current.session.folders!.switchTo(storedId('B'))).rejects.toThrow('no longer available');
    });
    expect(f.result.current.session).toMatchObject({ vaultId: 'A', isChanging: false });
  });

  it('opens another folder of the set without a transition, from what it already read', async () => {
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
      f.client.setQueryData(getVaultListsQueryKey(storedId('B')), listing('B'));
    });
    const scan = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['activate']>>>();
    vi.mocked(f.api.localVault.activate).mockReturnValueOnce(scan.promise);
    const { folders } = f.result.current.session;
    const changing: boolean[] = [];
    let focusing!: Promise<unknown>;
    act(() => { focusing = folders!.focus('vault-/tmp/B'); });

    // B shows before the main process answers.
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('B'));
    changing.push(f.result.current.session.isChanging);
    const settled = f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])!;
    scan.resolve(settled);
    await act(async () => { await focusing; });

    expect(changing).toEqual([false]);
    expect(f.result.current.session.isChanging).toBe(false);
    await expect(f.result.current.session.folders!.focus('vault-elsewhere')).rejects.toThrow('not in the open workspace');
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

  it('shows a folder it has not read yet only once it is read', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    const stored = openWorkingSet(f);
    vi.mocked(f.api.localVault.activate).mockResolvedValueOnce({ ...stored, localVault: { ...stored.localVault, activeVaultId: storedId('B') } });
    const pending = deferred<WorkspaceLists>();
    f.read.mockReturnValue(pending.promise);
    let focusing!: Promise<unknown>;
    act(() => { focusing = f.result.current.session.folders!.focus(storedId('B')); });
    await waitFor(() => expect(f.result.current.session.isLoading).toBe(true));
    // Nothing of A shows as B's.
    expect(f.result.current.session).toMatchObject({ vaultId: null, lists: null });
    await act(async () => { pending.resolve(listing('B')); await focusing; });
    await waitFor(() => expect(f.result.current.session.lists).toEqual(listing('B')));
  });

  it('says nothing when another folder is chosen while one of the set opens', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    openWorkingSet(f);
    f.read.mockReturnValueOnce(new Promise(() => {}));
    let focusing!: Promise<unknown>;
    act(() => { focusing = f.result.current.session.folders!.focus(storedId('C')); });
    await act(async () => { await Promise.all([f.result.current.session.folders!.choose(), focusing]); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('B'));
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
    act(() => { first = f.result.current.session.folders!.focus('vault-/tmp/B'); });
    act(() => { second = f.result.current.session.folders!.focus('vault-/tmp/C'); });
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
      await expect(f.result.current.session.folders!.focus('vault-/tmp/B')).rejects.toThrow('B failed');
    });
    let focusing!: Promise<unknown>;
    act(() => { focusing = f.result.current.session.folders!.focus('vault-/tmp/C'); });

    await act(async () => { staleRead.resolve(stored); await staleRead.promise; });
    const opened = { ...stored, localVault: { ...stored.localVault, activeVaultId: 'vault-/tmp/C' } };
    await act(async () => { toC.resolve(opened); await focusing; });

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
    f.read.mockClear();
    const folders = f.result.current.session.folders!;
    const reorder = folders.reorderWorkspace('work', ['vault-/tmp/B', 'vault-/tmp/A']);
    // The new order shows before the write returns.
    expect(f.client.getQueryData<ElectronSafeSettings>(['electron', 'settings'])?.localVault.workspaces[0].vaultIds)
      .toEqual(['vault-/tmp/B', 'vault-/tmp/A']);
    await act(async () => { await reorder; });

    expect(f.result.current.session.isChanging).toBe(false);
    expect(f.result.current.session.vaultId).toBe('A');
    expect(f.read).not.toHaveBeenCalled();
    await expect(folders.reorderWorkspace('work', ['vault-/tmp/A'])).rejects.toThrow('no longer matches');
  });

  it('keeps the workspace on cancel', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    act(() => { void f.result.current.tabs.openRecoverableDraftNote({ content: 'Keep A' }); });
    const state = f.result.current.tabs.state;
    const pending = deferred<Awaited<ReturnType<HackDeskElectronAPI['localVault']['choose']>>>();
    vi.mocked(f.api.localVault.choose).mockReturnValueOnce(pending.promise);
    let choice!: Promise<unknown>;
    act(() => { choice = f.result.current.session.folders!.choose(); });
    await waitFor(() => expect(f.result.current.session.isChanging).toBe(true));
    expect(f.result.current.session.vaultId).toBe('A');
    await act(async () => { pending.resolve({ canceled: true }); await choice; });
    expect(f.result.current.session.isChanging).toBe(false);
    expect(f.result.current.tabs.state).toEqual(state);
  });

  it('preserves saved workspace after Forget and reconnecting to the same vault', async () => {
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    act(() => { void f.result.current.tabs.openRecoverableDraftNote({ content: 'Return to A' }); });
    await act(async () => { await f.result.current.session.folders!.disconnect(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBeNull());
    vi.mocked(f.api.localVault.choose).mockResolvedValueOnce({ canceled: false, settings: settings('/tmp/A') });
    await act(async () => { await f.result.current.session.folders!.choose(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    expect(Object.values(f.result.current.tabs.state.drafts)[0].content).toBe('Return to A');
  });

  it('keeps the Local workspace unresolved when its folder cannot be read', async () => {
    const f = fixture();
    f.read.mockRejectedValue(new Error('Cannot read the folder'));
    await waitFor(() => expect(f.result.current.session.listsQuery.isError).toBe(true));
    expect(f.result.current.session.vaultId).toBeNull();
    expect(localStorage.getItem('hackdesk_note_workspace:local:A')).toBeNull();
  });

  it('chooses a vault from the in-app picker without the native dialog', async () => {
    const f = fixture(() => Promise.resolve('/tmp/C'));
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));

    await act(async () => {
      await f.result.current.session.folders!.choose();
    });

    expect(f.api.localVault.choose).not.toHaveBeenCalled();
    // The app's own dialog asks first, saying how much it will read.
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Use “C” as a vault folder?',
      detail: expect.stringContaining('2 Markdown notes in /tmp/C'),
    }));
    expect(f.api.localVault.choosePath).toHaveBeenCalledWith({ path: '/tmp/C' });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('C'));
    expect(f.result.current.session.lists?.workspace).toBe('C');
    // The main process read it to add it, so it isn't read again.
    expect(f.read).not.toHaveBeenCalledWith('vault', 'list', 'vault-/tmp/C');
  });

  it('adds nothing when the folder is not confirmed', async () => {
    vi.mocked(confirmDialog).mockResolvedValueOnce({ confirmed: false });
    const f = fixture(() => Promise.resolve('/tmp/C'));
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));

    await act(async () => {
      await f.result.current.session.folders!.choose();
    });

    expect(f.api.localVault.measure).toHaveBeenCalledWith({ path: '/tmp/C' });
    expect(f.api.localVault.choosePath).not.toHaveBeenCalled();
    expect(f.result.current.session.vaultId).toBe('A');
  });

  it('keeps the vault when the in-app picker is cancelled', async () => {
    const f = fixture(() => Promise.resolve(null));
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));

    await act(async () => {
      await f.result.current.session.folders!.choose();
    });

    expect(f.api.localVault.choose).not.toHaveBeenCalled();
    expect(f.api.localVault.choosePath).not.toHaveBeenCalled();
    expect(f.result.current.session.vaultId).toBe('A');
  });

  it('retries migration after freeing storage and refreshing an unchanged folder', async () => {
    const write = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'hackdesk_local_workspace_backup_v1') throw new Error('Storage full');
      write.call(this, key, value);
    });
    const f = fixture();
    await waitFor(() => expect(f.result.current.session.error).toContain('Free storage space'));
    expect(f.result.current.session.vaultId).toBeNull();
    spy.mockRestore();
    await act(async () => { await f.result.current.session.listsQuery.refetch(); });
    await waitFor(() => expect(f.result.current.session.vaultId).toBe('A'));
    expect(f.result.current.session.error).toBeNull();
  });
});
