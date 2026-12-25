import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { LocalNoteSummary, LocalVaultSnapshot } from '@/lib/local-vault';
import type { ElectronSafeSettings } from '@/lib/electron-api';
import { toVaultDocument, type LocalDocumentSummary } from './local-vault-adapter';
import {
  cacheLocalVaultSnapshot,
  getLocalVaultDocumentQueryKey,
  getLocalVaultSnapshotQueryKey,
  getLocalVaultVaultSnapshotQueryKey,
  invalidateMovedLocalVaultDocuments,
  watchLocalVaultSnapshots,
} from './local-vault-query';

const file = (path: string): LocalNoteSummary => ({
  id: 'note', title: path.slice(0, -3), relativePath: path, parentPath: null,
  revision: 'same', createdAtMillis: 1, updatedAtMillis: 1,
});
const snapshot = (path: string): LocalVaultSnapshot => ({
  vaultId: 'A', rootPath: '/A', folders: [], notes: [file(path)],
});
/** What the window has read of it. */
const document = (path: string) => toVaultDocument({ provider: 'vault', workspace: null, id: 'note' }, { title: path, content: 'Body' }, snapshot(path));

describe('moved Local Vault document cache', () => {
  it('invalidates inactive cached documents even without a prior snapshot, only in the current vault', async () => {
    const client = new QueryClient();
    const a = getLocalVaultDocumentQueryKey('note', 'A');
    const b = getLocalVaultDocumentQueryKey('note', 'B');
    const untouched = getLocalVaultDocumentQueryKey('other', 'A');
    client.setQueryData(a, document('Original.md'));
    client.setQueryData(b, document('Original.md'));
    client.setQueryData(untouched, { ...document('Other.md'), id: 'other' });
    await invalidateMovedLocalVaultDocuments(client, snapshot('Moved.md'));
    expect(client.getQueryState(a)?.isInvalidated).toBe(true);
    expect(client.getQueryState(b)?.isInvalidated).toBe(false);
    expect(client.getQueryState(untouched)?.isInvalidated).toBe(false);
    client.clear();
  });

  it('re-reads an open note that disappeared from the snapshot so its deletion is reported', async () => {
    const client = new QueryClient();
    const key = getLocalVaultDocumentQueryKey('note', 'A');
    client.setQueryData(key, document('Original.md'));
    await invalidateMovedLocalVaultDocuments(client, { ...snapshot('Original.md'), notes: [] }, snapshot('Original.md'));
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    client.clear();
  });

  it('cancels pending old-path reads and rejects late responses without affecting another vault', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = getLocalVaultDocumentQueryKey('note', 'A');
    const b = getLocalVaultDocumentQueryKey('note', 'B');
    client.setQueryData(b, document('B.md'));
    let resolve!: (value: LocalDocumentSummary) => void;
    const pending = new Promise<LocalDocumentSummary>((done) => { resolve = done; });
    const read = client.fetchQuery({ queryKey: key, queryFn: async ({ signal }) => {
      const result = await pending;
      signal.throwIfAborted();
      return result;
    } });
    const rejected = expect(read).rejects.toBeDefined();
    await invalidateMovedLocalVaultDocuments(client, snapshot('Moved.md'), snapshot('Original.md'));
    resolve(document('Original.md'));
    await rejected;
    expect(client.getQueryData(key)).toBeUndefined();
    expect(client.getQueryData(b)).toEqual(document('B.md'));
    client.clear();
  });

  it('does not invalidate unchanged paths or compare different vault snapshots', async () => {
    const client = new QueryClient();
    const key = getLocalVaultDocumentQueryKey('note', 'A');
    client.setQueryData(key, document('Same.md'));
    await invalidateMovedLocalVaultDocuments(client, snapshot('Same.md'), { ...snapshot('Other.md'), vaultId: 'B' });
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    client.clear();
  });
});

describe('cacheLocalVaultSnapshot', () => {
  it('stores a snapshot from another folder of the set in that folder, never in the open one', () => {
    const client = new QueryClient();
    const settings = { localVault: { vaults: [{ id: 'vault-a', path: '/a' }, { id: 'vault-b', path: '/b' }], activeVaultId: 'vault-a', workspaces: [], activeWorkspaceId: null } } as unknown as ElectronSafeSettings;
    client.setQueryData(['electron', 'settings'], settings);
    const open = { vaultId: 'A', rootPath: '/a', notes: [], folders: [] } satisfies LocalVaultSnapshot;
    const other = { vaultId: 'B', rootPath: '/b', notes: [], folders: [] } satisfies LocalVaultSnapshot;
    client.setQueryData(getLocalVaultSnapshotQueryKey('/a'), open);
    client.setQueryData(getLocalVaultVaultSnapshotQueryKey('vault-b'), other);

    const saved = { ...other, scannedAtMillis: 2 };
    cacheLocalVaultSnapshot(client, saved);

    expect(client.getQueryData(getLocalVaultSnapshotQueryKey('/a'))).toEqual(open);
    expect(client.getQueryData(getLocalVaultVaultSnapshotQueryKey('vault-b'))).toEqual(saved);

    const reopened = { ...open, scannedAtMillis: 3 };
    cacheLocalVaultSnapshot(client, reopened);
    expect(client.getQueryData(getLocalVaultSnapshotQueryKey('/a'))).toEqual(reopened);
  });

  it('caches a mutation result while settings are not loaded, and protects that slot from another vault', () => {
    const client = new QueryClient();
    // Mutations only run against the active vault, so with no settings cached yet the result
    // still belongs under the default active key.
    const saved = { ...snapshot('Note.md'), scannedAtMillis: 2 };
    cacheLocalVaultSnapshot(client, saved);
    expect(client.getQueryData(getLocalVaultSnapshotQueryKey(null))).toEqual(saved);

    // Once the slot is occupied, a snapshot of another vault cannot displace it.
    const stranger = { vaultId: 'B', rootPath: '/b', notes: [], folders: [] } satisfies LocalVaultSnapshot;
    cacheLocalVaultSnapshot(client, stranger);
    expect(client.getQueryData(getLocalVaultSnapshotQueryKey(null))).toEqual(saved);
  });
});

describe('watchLocalVaultSnapshots', () => {
  const vaultSettings = (vaults: { id: string; path: string }[], activeVaultId: string) => ({
    localVault: { vaults, activeVaultId, workspaces: [], activeWorkspaceId: null },
  }) as unknown as ElectronSafeSettings;

  it('keeps the open folder under its stored id even when the scan reports the resolved path', () => {
    const client = new QueryClient();
    // macOS resolves /var to /private/var; Windows can resolve short names and letter case.
    client.setQueryData(['electron', 'settings'], vaultSettings([{ id: 'vault-a', path: '/var/A' }], 'vault-a'));
    const stop = watchLocalVaultSnapshots(client);
    const resolved = { ...snapshot('Note.md'), rootPath: '/private/var/A' };
    client.setQueryData(getLocalVaultSnapshotQueryKey('/var/A'), resolved);
    expect(client.getQueryData(getLocalVaultVaultSnapshotQueryKey('vault-a'))).toBe(resolved);
    stop();
    client.clear();
  });

  it('files a session snapshot under no folder while the stored active id names another one', () => {
    const client = new QueryClient();
    // B is opening: the stored active id names B, but the session still caches A's scan by A's path.
    client.setQueryData(['electron', 'settings'], vaultSettings([{ id: 'vault-a', path: '/A' }, { id: 'vault-b', path: '/B' }], 'vault-b'));
    const stop = watchLocalVaultSnapshots(client);
    client.setQueryData(getLocalVaultSnapshotQueryKey('/A'), snapshot('Note.md'));
    expect(client.getQueryData(getLocalVaultVaultSnapshotQueryKey('vault-a'))).toBeUndefined();
    expect(client.getQueryData(getLocalVaultVaultSnapshotQueryKey('vault-b'))).toBeUndefined();
    stop();
    client.clear();
  });

  it("re-reads a moved note against that folder's last snapshot, from any snapshot key", async () => {
    const client = new QueryClient();
    const key = getLocalVaultDocumentQueryKey('note', 'A');
    client.setQueryData(getLocalVaultVaultSnapshotQueryKey('vault-a'), snapshot('Original.md'));
    client.setQueryData(key, document('Original.md'));
    const stop = watchLocalVaultSnapshots(client);
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);

    // The same snapshot landing again (as when the session's copy is filed by id) changes nothing.
    client.setQueryData(getLocalVaultSnapshotQueryKey(null), client.getQueryData(getLocalVaultVaultSnapshotQueryKey('vault-a')));
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);

    client.setQueryData(getLocalVaultVaultSnapshotQueryKey('vault-a'), snapshot('Moved.md'));
    await vi.waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
    stop();
    client.clear();
  });

  it('takes in snapshots already cached when it starts, and nothing after it stops', async () => {
    const client = new QueryClient();
    const key = getLocalVaultDocumentQueryKey('note', 'A');
    client.setQueryData(key, document('Original.md'));
    client.setQueryData(getLocalVaultSnapshotQueryKey(null), snapshot('Moved.md'));
    const stop = watchLocalVaultSnapshots(client);
    await vi.waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(true));

    stop();
    const later = getLocalVaultDocumentQueryKey('later', 'A');
    client.setQueryData(later, { ...document('Old.md'), id: 'later' });
    client.setQueryData(getLocalVaultSnapshotQueryKey(null), { ...snapshot('Moved.md'), notes: [{ ...file('New.md'), id: 'later' }] });
    await Promise.resolve();
    expect(client.getQueryState(later)?.isInvalidated).toBe(false);
    client.clear();
  });
});
