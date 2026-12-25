import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { useMemo } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { getLocalVaultDocumentQueryKey, getVaultListsQueryKey, vaultListsQuery } from './local-vault-query';
import { toVaultDocument } from './local-vault-adapter';
import { watchNoteChanges } from './note-changes';
import { useElectronLocalVault } from './useElectronLocalVault';
import { useWorkspaceFolderTrees } from './useWorkspaceFolderTrees';

// What the main process tells of a folder, for a named set {A, B} with A open.

const listing = (workspace: string, path = 'Old.md'): WorkspaceLists => ({
  workspace,
  folders: [],
  notes: [{ id: `note-${workspace}`, title: 'Note', path, folder: null, createdAtMillis: null, updatedAtMillis: 1, revision: 'hash' }],
  skippedFiles: [],
});
const VAULTS = [{ id: 'vault-a', path: '/A' }, { id: 'vault-b', path: '/B' }];

/** Mounts what uses the lists as Home does. */
function Harness({ api }: { api: HackDeskElectronAPI }) {
  const { data: lists = null } = useQuery(vaultListsQuery(api, 'vault-a'));
  const folders = useWorkspaceFolderTrees({
    api, openVaultId: lists?.workspace ?? null, activeVaultId: 'vault-a', enabled: true, vaultIds: VAULTS.map(({ id }) => id), vaults: VAULTS,
  });
  const otherLists = useMemo(() => folders.flatMap((folder) => (folder.lists ? [folder.lists] : [])), [folders]);
  useElectronLocalVault({ api, enabled: !!lists, lists, otherLists, selectedNote: null, activeDocumentNotes: [] });
  return null;
}

describe('a change the main process tells of', () => {
  it.each(['A', 'B'])('shows in folder %s, and its moved note is read again', async (name) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const call = vi.fn(async (_scheme: string, _method: string, id: string) => listing(id.slice(-1).toUpperCase()));
    let tell!: (scheme: string, lists?: WorkspaceLists) => void;
    const api = { hackmd: {}, providers: { call, onDidChange: (callback: typeof tell) => { tell = callback; return () => {}; } } } as unknown as HackDeskElectronAPI;
    const stop = watchNoteChanges(client, api);
    const noteKey = getLocalVaultDocumentQueryKey(`note-${name}`, name);
    client.setQueryData(noteKey, toVaultDocument(
      { provider: 'vault', workspace: null, id: `note-${name}` }, { title: 'Note', content: 'Body' }, listing(name),
    ));
    render(<QueryClientProvider client={client}><Harness api={api} /></QueryClientProvider>);
    const [a, b] = ['vault-a', 'vault-b'].map(getVaultListsQueryKey);
    await waitFor(() => expect([client.getQueryData(a), client.getQueryData(b)]).toEqual([listing('A'), listing('B')]));
    expect(client.getQueryState(noteKey)?.isInvalidated).toBe(false);

    act(() => tell('vault', listing(name, 'Moved.md')));
    expect([client.getQueryData(a), client.getQueryData(b)]).toEqual(['A', 'B'].map((other) => listing(other, other === name ? 'Moved.md' : undefined)));
    await waitFor(() => expect(client.getQueryState(noteKey)?.isInvalidated).toBe(true));
    expect(call).toHaveBeenCalledTimes(2);
    stop();
  });
});
