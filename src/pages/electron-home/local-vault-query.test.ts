import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { LocalDocumentSummary } from '@/core/providers/vault-lists';
import type { HackDeskElectronAPI } from '@/lib/electron-api';
import { toVaultDocument } from './local-vault-adapter';
import { cacheSavedVaultNote, cacheVaultLists, getLocalVaultDocumentQueryKey, getVaultListsQueryKey, vaultListsQuery, watchVaultLists } from './local-vault-query';

/** A folder with one note, by default at `path`. */
const listing = (path: string | null, workspace = 'A'): WorkspaceLists => ({
  workspace,
  folders: [],
  notes: path === null ? [] : [{ id: 'note', title: path.slice(0, -3), path, folder: null, revision: 'same', createdAtMillis: 1, updatedAtMillis: 1 }],
  skippedFiles: [],
});
/** What the window has read of its note. */
const document = (path: string) => toVaultDocument({ provider: 'vault', workspace: null, id: 'note' }, { title: path, content: 'Body' }, listing(path));

// Ids in the settings, which are not the folders' own.
const [storedA, storedB] = ['vault-a', 'vault-b'].map(getVaultListsQueryKey);
const noteKey = getLocalVaultDocumentQueryKey('note', 'A');

let client: QueryClient;
let stop = () => {};
const isStale = (key: readonly unknown[] = noteKey) => client.getQueryState(key)?.isInvalidated;
beforeEach(() => { client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); });
afterEach(() => { stop(); client.clear(); });

describe('the lists of a folder', () => {
  it('are kept apart by folder, whichever is open', () => {
    client.setQueryData(storedA, listing('Old.md'));
    client.setQueryData(storedB, listing('Old.md', 'B'));
    cacheVaultLists(client, listing('New.md', 'B'));
    expect(client.getQueryData(storedA)).toEqual(listing('Old.md'));
    expect(client.getQueryData(storedB)).toEqual(listing('New.md', 'B'));
    // A folder this window has not read is read when it is needed.
    cacheVaultLists(client, listing('New.md', 'C'));
    expect(client.getQueryCache().getAll()).toHaveLength(2);
  });

  it('do not go back to what a slower read found', async () => {
    const { promise, resolve } = Promise.withResolvers<WorkspaceLists>();
    const call = vi.fn(() => promise);
    client.setQueryData(storedA, listing('Old.md'));
    const read = client.fetchQuery(vaultListsQuery({ providers: { call } } as unknown as HackDeskElectronAPI, 'vault-a'));
    await vi.waitFor(() => expect(call).toHaveBeenCalledExactlyOnceWith('vault', 'list', 'vault-a'));
    cacheVaultLists(client, listing('New.md'));
    resolve(listing('Old.md'));
    await read;
    expect(client.getQueryData(storedA)).toEqual(listing('New.md'));
  });
});

describe('a saved note', () => {
  it('has the saved revision in the lists of its folder, before those are told again', () => {
    const others = { ...listing('Old.md').notes[0]!, id: 'other' };
    client.setQueryData(storedA, { ...listing('Old.md'), notes: [...listing('Old.md').notes, others] });
    client.setQueryData(storedB, listing('Old.md', 'B'));
    const saved = { ...document('New.md'), title: 'New', localRevision: 'next', updatedAtMillis: 2 };
    cacheSavedVaultNote(client, saved);
    expect(client.getQueryData(noteKey)).toEqual(saved);
    expect(client.getQueryData<WorkspaceLists>(storedA)?.notes).toEqual([{ ...listing('New.md').notes[0], revision: 'next', updatedAtMillis: 2 }, others]);
    expect(client.getQueryData(storedB)).toEqual(listing('Old.md', 'B'));
  });
});

describe('watchVaultLists', () => {
  it('reads a note again once its file moved, only in that folder', async () => {
    const [inB, other] = [getLocalVaultDocumentQueryKey('note', 'B'), getLocalVaultDocumentQueryKey('other', 'A')];
    client.setQueryData(noteKey, document('Original.md'));
    client.setQueryData(inB, document('Original.md'));
    client.setQueryData(other, { ...document('Other.md'), id: 'other' });
    stop = watchVaultLists(client);
    client.setQueryData(storedA, listing('Original.md'));
    await Promise.resolve();
    expect(isStale()).toBe(false);
    client.setQueryData(storedA, listing('Moved.md'));
    await vi.waitFor(() => expect(isStale()).toBe(true));
    expect([isStale(inB), isStale(other)]).toEqual([false, false]);
  });

  it('reads a note again whose file is gone, so that is reported', async () => {
    client.setQueryData(noteKey, document('Original.md'));
    client.setQueryData(storedA, listing('Original.md'));
    stop = watchVaultLists(client);
    client.setQueryData(storedA, listing(null));
    await vi.waitFor(() => expect(isStale()).toBe(true));
  });

  it('cancels a read from the old path', async () => {
    client.setQueryData(storedA, listing('Original.md'));
    stop = watchVaultLists(client);
    const { promise, resolve } = Promise.withResolvers<LocalDocumentSummary>();
    const read = client.fetchQuery({ queryKey: noteKey, queryFn: async ({ signal }) => {
      const result = await promise;
      signal.throwIfAborted();
      return result;
    } });
    const rejected = expect(read).rejects.toBeDefined();
    client.setQueryData(storedA, listing('Moved.md'));
    await rejected;
    resolve(document('Original.md'));
    await Promise.resolve();
    expect(client.getQueryData(noteKey)).toBeUndefined();
  });

  it('takes in lists already cached when it starts, and nothing after it stops', async () => {
    client.setQueryData(noteKey, document('Original.md'));
    client.setQueryData(storedA, listing('Moved.md'));
    stop = watchVaultLists(client);
    await vi.waitFor(() => expect(isStale()).toBe(true));

    stop();
    client.setQueryData(noteKey, document('Moved.md'));
    client.setQueryData(storedA, listing('Again.md'));
    await Promise.resolve();
    expect(isStale()).toBe(false);
  });
});
