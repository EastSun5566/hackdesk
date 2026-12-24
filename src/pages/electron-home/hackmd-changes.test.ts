import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, HackDeskElectronAPI, HackmdChange, NoteSummary, RepositoryValue } from '@/lib/electron-api';

import { watchHackmdChanges } from './hackmd-changes';
import { getFolderOrderQueryKey, getFoldersQueryKey, getWorkspaceQueryKey, historyQueryKey } from './repository';
import type { WorkspaceScope } from './types';
import { trashListQueryKey } from './useTrash';

const personal: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
const team: WorkspaceScope = { type: 'team', label: 'Team A', teamPath: 'team-a' };
const noteKey = (id: string, workspace: string | null = null) => ['electron', 'hackmd', 'note', workspace, id];
const note = (id: string, title = id, teamPath: string | null = null) => ({ id, title, teamPath }) as DocumentSummary;

let queryClient: QueryClient;
let tell: (change: HackmdChange) => void;
let stop: () => void;
const unsubscribe = vi.fn();

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  stop = watchHackmdChanges(queryClient, { onDidChange: (callback) => {
    tell = callback;
    return unsubscribe;
  } } as Partial<HackDeskElectronAPI['hackmd']> as HackDeskElectronAPI['hackmd']);
});
afterEach(() => {
  stop();
  queryClient.clear();
});

/** Every list and note of both workspaces, read already. */
const keys = {
  notes: getWorkspaceQueryKey(personal), folders: getFoldersQueryKey(personal), order: getFolderOrderQueryKey(personal),
  trash: trashListQueryKey(null), history: historyQueryKey, 'note a': noteKey('a'), 'note b': noteKey('b'),
  'team notes': getWorkspaceQueryKey(team), 'team folders': getFoldersQueryKey(team), 'team order': getFolderOrderQueryKey(team),
  'team trash': trashListQueryKey('team-a'), 'team note a': noteKey('a', 'team-a'),
};
const readAll = () => Object.values(keys).forEach((key) => queryClient.setQueryData(key, { source: 'remote', data: [] }));
const stale = () => Object.entries(keys).filter(([, key]) => queryClient.getQueryState(key)?.isInvalidated).map(([name]) => name);
const listed = (scope: WorkspaceScope = personal) => queryClient.getQueryData<RepositoryValue<NoteSummary[]>>(getWorkspaceQueryKey(scope))?.data?.map(({ title }) => title);

/** A change of this window's own, until `end`. */
function begin(name: string) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const mutation = new MutationObserver(queryClient, { mutationKey: ['electron', 'workspace-mutation', name, 'personal'], mutationFn: () => promise });
  const done = mutation.mutate().catch(() => undefined);
  return { end: (error?: Error) => { if (error) reject(error); else resolve(); return done; } };
}

describe('watchHackmdChanges', () => {
  it.each<[HackmdChange, string[]]>([
    [{ workspace: null, lists: ['folders'] }, ['folders', 'order']],
    [{ workspace: null, lists: ['notes', 'folders'] }, ['notes', 'folders', 'order']],
    [{ workspace: null, lists: ['notes', 'trash'], noteIds: ['a'] }, ['notes', 'trash', 'history', 'note a']],
    [{ workspace: 'team-a', lists: ['notes', 'folders'] }, ['team notes', 'team folders', 'team order']],
    [{ workspace: 'team-a', lists: ['notes', 'trash'], noteIds: ['a'] }, ['history', 'team notes', 'team trash', 'team note a']],
  ])('reads again what %o changed', (change, expected) => {
    readAll();
    tell(change);
    expect(stale()).toEqual(expected);
  });

  it('shows a changed note without asking HackMD', () => {
    queryClient.setQueryData(keys.notes, { source: 'remote', data: [note('a', 'Old'), note('b')] });
    queryClient.setQueryData(keys['note a'], { source: 'remote', data: note('a', 'Old') });
    tell({ workspace: null, note: note('a', 'New') });
    expect(listed()?.sort()).toEqual(['New', 'b']);
    expect(queryClient.getQueryData<RepositoryValue<DocumentSummary>>(keys['note a'])?.data?.title).toBe('New');
    expect(stale()).toEqual([]);
  });

  it('adds a new note to its own workspace only', () => {
    readAll();
    tell({ workspace: 'team-a', note: note('new', 'New', 'team-a') });
    expect([listed(team), listed(personal)]).toEqual([['New'], []]);
  });

  it('makes no list of one note in a workspace that was never opened', () => {
    tell({ workspace: null, note: note('a') });
    expect(queryClient.getQueryData(keys.notes)).toBeUndefined();
  });

  it('reads a list again that was on its way when a note changed', async () => {
    readAll();
    const queryFn = vi.fn(async () => ({ source: 'remote', data: [] }));
    const unobserve = new QueryObserver(queryClient, { queryKey: keys.notes, queryFn }).subscribe(() => undefined);
    void queryClient.refetchQueries({ queryKey: keys.notes });
    tell({ workspace: null, note: note('a') });
    await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(queryFn).toHaveBeenCalledTimes(2);
    unobserve();
  });

  it.each(['move-note', 'move-folder', 'delete-note'])('waits for the last %s of this window, then reads each list once', async (name) => {
    readAll();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const [first, second] = [begin(name), begin(name)];
    tell({ workspace: null, lists: ['folders'] });
    tell({ workspace: null, lists: ['folders'] });
    await first.end();
    expect(invalidate).not.toHaveBeenCalled();
    await second.end(new Error('The second one failed'));
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([keys.folders, keys.order]);
    await begin(name).end();
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it('waits for no other request of this window', () => {
    readAll();
    begin('upload-image');
    tell({ workspace: null, lists: ['notes'] });
    expect(stale()).toEqual(['notes']);
  });

  it('stops', async () => {
    readAll();
    const move = begin('move-note');
    tell({ workspace: null, lists: ['notes'] });
    stop();
    await move.end();
    expect(stale()).toEqual([]);
    expect(unsubscribe).toHaveBeenCalled();
  });
});
