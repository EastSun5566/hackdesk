import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { getVaultListsQueryKey } from './local-vault-query';
import { useWorkspaceFolderTrees } from './useWorkspaceFolderTrees';

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

// Its own id is not its id in the settings.
const listsOfB: WorkspaceLists = {
  workspace: 'manifest-b',
  notes: [{ id: 'note-b', title: 'B note', path: 'B note.md', folder: null, createdAtMillis: null, updatedAtMillis: 1, revision: 'hash' }],
  folders: [],
  skippedFiles: [],
};
const createCall = () => vi.fn(async (..._args: unknown[]) => listsOfB);
const apiWith = (call: ReturnType<typeof createCall>) => ({ providers: { call } }) as unknown as HackDeskElectronAPI;

describe('useWorkspaceFolderTrees', () => {
  it('loads every other folder in the set and builds its tree', async () => {
    const call = createCall();
    const { result } = renderHook(
      () => useWorkspaceFolderTrees({
        api: apiWith(call),
        openVaultId: null,
        activeVaultId: 'vault-a',
        enabled: true,
        vaultIds: ['vault-a', 'vault-b'],
        vaults: [
          { id: 'vault-a', path: '/Users/michael/A' },
          { id: 'vault-b', path: '/Users/michael/B' },
        ],
      }),
      { wrapper: wrapper(createClient()) },
    );

    await waitFor(() => expect(result.current[1]?.tree.allNotes).toHaveLength(1));

    // The open folder is read through the session, never a second time.
    expect(call).toHaveBeenCalledExactlyOnceWith('vault', 'list', 'vault-b');
    expect(result.current).toMatchObject([
      { id: 'vault-a', label: 'A', active: true },
      { id: 'vault-b', label: 'B', active: false, error: null },
    ]);
    expect(result.current[1].tree.allNotes[0].note.title).toBe('B note');
  });

  it('shows the folder that was just open without reading it again', async () => {
    const call = createCall();
    const client = createClient();
    const vaults = [
      { id: 'vault-a', path: '/Users/michael/A' },
      { id: 'vault-b', path: '/Users/michael/B' },
    ];
    const { result, rerender } = renderHook(
      ({ activeVaultId, openVaultId }: { activeVaultId: string; openVaultId: string | null }) => useWorkspaceFolderTrees({
        api: apiWith(call),
        openVaultId,
        activeVaultId,
        enabled: true,
        vaultIds: ['vault-a', 'vault-b'],
        vaults,
      }),
      {
        initialProps: { activeVaultId: 'vault-b', openVaultId: 'manifest-b' as string | null },
        wrapper: wrapper(client),
      },
    );
    await waitFor(() => expect(call).toHaveBeenCalledWith('vault', 'list', 'vault-a'));
    call.mockClear();
    // The session read B.
    client.setQueryData(getVaultListsQueryKey('vault-b'), listsOfB);

    // Opening A turns B into a preview, already filled with what the session read.
    rerender({ activeVaultId: 'vault-a', openVaultId: null });

    expect(result.current.map((folder) => folder.id)).toEqual(['vault-a', 'vault-b']);
    expect(result.current[1]).toMatchObject({ active: false, isLoading: false });
    expect(result.current[1].tree.allNotes).toHaveLength(1);
    expect(call).not.toHaveBeenCalled();
  });

  it('does not read folders while the workspace is closed', () => {
    const call = createCall();
    renderHook(
      () => useWorkspaceFolderTrees({
        api: apiWith(call),
        openVaultId: null,
        activeVaultId: 'vault-a',
        enabled: false,
        vaultIds: ['vault-a', 'vault-b'],
        vaults: [
          { id: 'vault-a', path: '/Users/michael/A' },
          { id: 'vault-b', path: '/Users/michael/B' },
        ],
      }),
      { wrapper: wrapper(createClient()) },
    );

    expect(call).not.toHaveBeenCalled();
  });
});
