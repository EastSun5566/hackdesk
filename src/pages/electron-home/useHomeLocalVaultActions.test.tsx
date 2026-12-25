import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ElectronSafeSettings, HackDeskElectronAPI } from '@/lib/electron-api';
import { defaultSettings } from '@/lib/settings';

import type { LocalVaultFolders, OpenedLocalVault } from './useLocalVaultSession';
import type { WorkspaceScope } from './types';
import { useHomeLocalVaultActions } from './useHomeLocalVaultActions';

const { toastErrorMock, toastSuccessMock, confirmDialogMock } = vi.hoisted(() => ({
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  confirmDialogMock: vi.fn(),
}));

vi.mock('@/components/ConfirmDialogHost', () => ({
  confirmDialog: confirmDialogMock,
}));

vi.mock('@/components/ui/toast', () => ({
  toast: {
    error: toastErrorMock,
    success: toastSuccessMock,
  },
}));

function safeSettings(overrides: Partial<ElectronSafeSettings> = {}): ElectronSafeSettings {
  return {
    title: 'HackDesk',
    workspaceNavigation: defaultSettings.workspaceNavigation,
    appearance: defaultSettings.appearance,
    editor: defaultSettings.editor,
    hasHackmdApiToken: false,
    hackmdAccounts: { accounts: [], activeAccountId: null },
    hackmdCliConfig: { hasAccessToken: false, hasCustomEndpoint: false },
    hasLocalVault: true,
    localVault: { vaults: [{ id: 'vault-notes', path: '/Users/michael/Notes' }], activeVaultId: 'vault-notes', workspaces: [], activeWorkspaceId: null },
    onboarding: defaultSettings.onboarding,
    shouldShowHackmdOnboarding: false,
    ...overrides,
  };
}

const noVault = () => safeSettings({ localVault: { vaults: [], activeVaultId: null, workspaces: [], activeWorkspaceId: null }, hasLocalVault: false });
const opened = (): OpenedLocalVault => ({ settings: safeSettings(), lists: { workspace: 'vault-1', folders: [], notes: [], skippedFiles: [] } });

const createFolders = (overrides: Partial<LocalVaultFolders> = {}): LocalVaultFolders => ({
  choose: vi.fn(async () => null),
  add: vi.fn(async () => null),
  switchTo: vi.fn(async () => opened()),
  openAlone: vi.fn(async () => opened()),
  focus: vi.fn(async () => undefined),
  forget: vi.fn(async () => ({ settings: noVault(), lists: null })),
  disconnect: vi.fn(async () => noVault()),
  updateWorkspace: vi.fn(async () => opened()),
  reorderWorkspace: vi.fn(async () => undefined),
  ...overrides,
});

function renderLocalVaultActions(folders = createFolders(), { queryClient = new QueryClient(), scopeType, localVaultId = 'vault-1' }: {
  queryClient?: QueryClient; scopeType?: WorkspaceScope['type']; localVaultId?: string | null;
} = {}) {
  const setWorkspaceScope = vi.fn();
  const refetchLocalVault = vi.fn(async () => undefined);
  const call = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
  const result = renderHook(() => useHomeLocalVaultActions({
    api: { providers: { call } } as unknown as HackDeskElectronAPI,
    folders,
    localVaultId,
    queryClient,
    refetchLocalVault,
    scopeType,
    setWorkspaceScope,
  }));

  return { ...result, call, folders, refetchLocalVault, setWorkspaceScope };
}

describe('useHomeLocalVaultActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    confirmDialogMock.mockResolvedValue({ confirmed: false });
  });

  it('shows the folder that was chosen, and stays where it is when none was', async () => {
    const chosen = renderLocalVaultActions(createFolders({ choose: vi.fn(async () => opened()) }));
    await act(async () => { expect(await chosen.result.current.chooseLocalVault()).toBe(true); });
    expect(chosen.setWorkspaceScope).toHaveBeenCalledExactlyOnceWith({ type: 'local', label: 'Notes', vaultId: 'vault-1' });

    const declined = renderLocalVaultActions();
    await act(async () => { expect(await declined.result.current.chooseLocalVault()).toBe(false); });
    expect(declined.setWorkspaceScope).not.toHaveBeenCalled();
  });

  it("shows the window's own folder, its folders and its notes in Finder", async () => {
    const { call, result } = renderLocalVaultActions();
    await act(async () => { await result.current.openLocalVault(); });
    result.current.revealLocalNote({ provider: 'vault', workspace: null, id: 'note-1' });
    result.current.revealLocalFolder('local-folder:Projects/Archive');
    result.current.revealLocalNote({ provider: 'hackmd', workspace: null, id: 'remote-note' });
    expect(call.mock.calls).toEqual([
      ['vault', 'revealFolder', 'vault-1', null],
      ['vault', 'revealNote', { provider: 'vault', workspace: null, id: 'note-1' }],
      ['vault', 'revealFolder', 'vault-1', 'local-folder:Projects/Archive'],
    ]);
  });

  it('shows no folder in Finder before it is read', async () => {
    const { call, result } = renderLocalVaultActions(createFolders(), { localVaultId: null });
    await expect(result.current.openLocalVault()).rejects.toThrow('still loading');
    expect(call).not.toHaveBeenCalled();
  });

  it('forgets the local vault only after confirmation', async () => {
    confirmDialogMock.mockResolvedValue({ confirmed: true });
    const { folders, result } = renderLocalVaultActions();

    await act(async () => {
      await result.current.forgetLocalVault();
    });

    expect(confirmDialogMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Forget Local Vault',
      confirmLabel: 'Forget Vault',
      destructive: true,
    }));
    expect(folders.disconnect).toHaveBeenCalledOnce();
    expect(toastSuccessMock).toHaveBeenCalledWith('Local vault forgotten.', {
      description: 'Markdown files were not deleted.',
    });
  });

  it('creates a working set and opens it', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['electron', 'settings'], safeSettings());
    const { folders, result, setWorkspaceScope } = renderLocalVaultActions(createFolders(), { queryClient });

    await act(async () => {
      await result.current.createLocalWorkspace('Work', ['vault-notes']);
    });

    expect(folders.updateWorkspace).toHaveBeenCalledOnce();
    expect(folders.updateWorkspace).toHaveBeenCalledWith({ type: 'create', name: 'Work', vaultIds: ['vault-notes'] });
    expect(setWorkspaceScope).toHaveBeenCalled();
  });

  it('renames, re-scopes and deletes working sets through the session', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['electron', 'settings'], safeSettings());
    const { folders, result } = renderLocalVaultActions(createFolders(), { queryClient });

    await act(async () => {
      await result.current.renameLocalWorkspace('workspace-work', 'Studio');
      await result.current.setLocalWorkspaceFolders('workspace-work', ['vault-notes']);
      await result.current.deleteLocalWorkspace('workspace-work');
      await result.current.activateLocalWorkspace(null);
    });

    expect(folders.updateWorkspace).toHaveBeenCalledWith({ type: 'rename', id: 'workspace-work', name: 'Studio' });
    expect(folders.updateWorkspace).toHaveBeenCalledWith({ type: 'setVaults', id: 'workspace-work', vaultIds: ['vault-notes'] });
    expect(folders.updateWorkspace).toHaveBeenCalledWith({ type: 'delete', id: 'workspace-work' });
    expect(folders.updateWorkspace).toHaveBeenCalledWith({ type: 'activate', id: null });
  });

  it('leaves another workspace alone when a set is renamed from it', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['electron', 'settings'], safeSettings());
    const { folders, result, setWorkspaceScope } = renderLocalVaultActions(createFolders(), { queryClient, scopeType: 'team' });

    await act(async () => {
      await result.current.renameLocalWorkspace('workspace-work', 'Studio');
      await result.current.deleteLocalWorkspace('workspace-work');
    });

    expect(folders.updateWorkspace).toHaveBeenCalledTimes(2);
    expect(setWorkspaceScope).not.toHaveBeenCalled();
  });

  it('switches to another vault and updates the scope', async () => {
    const queryClient = new QueryClient();
    const { folders, result, setWorkspaceScope } = renderLocalVaultActions(createFolders(), { queryClient });

    await act(async () => {
      await result.current.switchLocalVault('vault-notes');
    });

    expect(folders.switchTo).toHaveBeenCalledWith('vault-notes');
    expect(setWorkspaceScope).toHaveBeenCalledWith({ type: 'local', label: 'Notes', vaultId: 'vault-1' });
  });

  it('forgets a single vault by id after confirmation', async () => {
    confirmDialogMock.mockResolvedValue({ confirmed: true });
    const queryClient = new QueryClient();
    queryClient.setQueryData(['electron', 'settings'], safeSettings());
    const { folders, result, setWorkspaceScope } = renderLocalVaultActions(createFolders(), { queryClient });

    await act(async () => {
      await result.current.forgetLocalVault('vault-notes');
    });

    expect(confirmDialogMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Forget Local Vault',
    }));
    expect(folders.forget).toHaveBeenCalledWith('vault-notes');
    // Forgetting the active vault re-scopes onto the fallback (here: none left).
    expect(setWorkspaceScope).toHaveBeenCalledWith({ type: 'local', label: 'Local Vault', vaultId: undefined });
    expect(toastSuccessMock).toHaveBeenCalledWith('Local vault forgotten.', {
      description: 'Markdown files were not deleted.',
    });
  });

  it('does not forget the local vault when confirmation is canceled', async () => {
    const { folders, result } = renderLocalVaultActions();

    await act(async () => {
      await result.current.forgetLocalVault();
    });

    expect(folders.disconnect).not.toHaveBeenCalled();
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it('refreshes the local vault through the provided refetch callback', async () => {
    const { refetchLocalVault, result } = renderLocalVaultActions();

    await act(async () => {
      await result.current.refreshLocalVault();
    });

    expect(refetchLocalVault).toHaveBeenCalledOnce();
  });

  it('reports reveal failures through toast without throwing', async () => {
    const { call, result } = renderLocalVaultActions();
    call.mockRejectedValueOnce(new Error('Missing file'));

    result.current.revealLocalNote({ provider: 'vault', workspace: null, id: 'note-1' });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith('Missing file');
    });
  });
});
