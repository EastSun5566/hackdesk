import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { DocumentSummary, HackDeskElectronAPI, HackmdChange, NoteSummary, RepositoryValue } from '@/lib/electron-api';

import { getVaultListsQueryKey } from './local-vault-query';
import { watchNoteChanges } from './note-changes';
import { cacheSavedNote } from './useElectronNoteMutations';
import { getFoldersQueryKey, getNoteQueryKey, getWorkspaceQueryKey, historyQueryKey } from './repository';
import type { WorkspaceScope } from './types';
import { trashListQueryKey } from './useTrash';

const personal: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
const box: WorkspaceScope = { type: 'plugin', label: 'Box', provider: 'box' };
const team: WorkspaceScope = { type: 'team', label: 'Team A', teamPath: 'team-a' };
const noteKey = (id: string, workspace: string | null = null) => ['electron', 'hackmd', 'note', workspace, id];
const note = (id: string, title = id, teamPath: string | null = null) => ({ provider: 'hackmd', id, title, workspace: teamPath }) as DocumentSummary;

let queryClient: QueryClient;
let tell: (change: HackmdChange) => void;
let tellScheme: (scheme: string, lists?: WorkspaceLists) => void;
let stop: () => void;
const unsubscribe = vi.fn();
const unsubscribePlugins = vi.fn();

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  stop = watchNoteChanges(queryClient, {
    hackmd: { onDidChange: (callback) => { tell = callback; return unsubscribe; } } as Partial<HackDeskElectronAPI['hackmd']> as HackDeskElectronAPI['hackmd'],
    providers: { onDidChange: (callback) => { tellScheme = callback; return unsubscribePlugins; } } as Partial<HackDeskElectronAPI['providers']> as HackDeskElectronAPI['providers'],
  });
});
afterEach(() => {
  stop();
  queryClient.clear();
});

/** Every list and note of both workspaces, read already. */
const keys = {
  notes: getWorkspaceQueryKey(personal), folders: getFoldersQueryKey(personal),
  trash: trashListQueryKey(null), history: historyQueryKey, 'note a': noteKey('a'), 'note b': noteKey('b'),
  'team notes': getWorkspaceQueryKey(team), 'team folders': getFoldersQueryKey(team),
  'team trash': trashListQueryKey('team-a'), 'team note a': noteKey('a', 'team-a'),
  'box notes': getWorkspaceQueryKey(box), 'box folders': getFoldersQueryKey(box), 'box note a': getNoteQueryKey({ provider: 'box', workspace: null, id: 'a' }),
  'crate notes': getWorkspaceQueryKey({ ...box, provider: 'crate' }),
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

describe('watchNoteChanges', () => {
  it.each<[HackmdChange, string[]]>([
    [{ workspace: null, lists: ['folders'] }, ['folders']],
    [{ workspace: null, lists: ['notes', 'folders'] }, ['notes', 'folders']],
    [{ workspace: null, lists: ['notes', 'trash'], noteIds: ['a'] }, ['notes', 'trash', 'history', 'note a']],
    [{ workspace: 'team-a', lists: ['notes', 'folders'] }, ['team notes', 'team folders']],
    [{ workspace: 'team-a', lists: ['notes', 'trash'], noteIds: ['a'] }, ['history', 'team notes', 'team trash', 'team note a']],
  ])('reads again what %o changed', (change, expected) => {
    readAll();
    tell(change);
    expect(stale()).toEqual(expected);
  });

  it('reads a plugin’s notes again, and nobody else’s, once its folder move is done', async () => {
    readAll();
    const move = begin('move-folder');
    tellScheme('box');
    expect(stale()).toEqual([]);
    await move.end();
    expect(stale()).toEqual(['box notes', 'box folders', 'box note a']);
  });

  it('shows what a folder of the Local Vault holds now, and reads nothing again', () => {
    readAll();
    const lists = { workspace: 'A', notes: [], folders: [], skippedFiles: [] };
    const key = getVaultListsQueryKey('stored-a');
    queryClient.setQueryData(key, lists);
    const changed = { ...lists, skippedFiles: [{ relativePath: 'Big.md', reason: 'Too large' }] };
    begin('move-folder');
    tellScheme('vault', changed);
    expect(queryClient.getQueryData(key)).toEqual(changed);
    expect(stale()).toEqual([]);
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

  it.each(['move-folder', 'delete-note'])('waits for the last %s of this window, then reads each list once', async (name) => {
    readAll();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const [first, second] = [begin(name), begin(name)];
    tell({ workspace: null, lists: ['folders'] });
    tell({ workspace: null, lists: ['folders'] });
    await first.end();
    expect(invalidate).not.toHaveBeenCalled();
    await second.end(new Error('The second one failed'));
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([keys.folders]);
    await begin(name).end();
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it('waits for no other request of this window', () => {
    readAll();
    begin('upload-image');
    tell({ workspace: null, lists: ['notes'] });
    expect(stale()).toEqual(['notes']);
  });

  it('stops', async () => {
    readAll();
    const move = begin('move-folder');
    tell({ workspace: null, lists: ['notes'] });
    stop();
    await move.end();
    expect(stale()).toEqual([]);
    expect(unsubscribe).toHaveBeenCalled();
    expect(unsubscribePlugins).toHaveBeenCalled();
  });
});

describe('cacheSavedNote', () => {
  it('shows a saved note of a plugin, and reads the list again for one that is not in it', () => {
    readAll();
    const boxed = (id: string, title: string) => ({ ...note(id, title), provider: 'box' });
    queryClient.setQueryData(getWorkspaceQueryKey(box), { source: 'remote', data: [{ ...boxed('a', 'Old'), folderPaths: [{ id: 'Work' }] }] });
    cacheSavedNote(queryClient, null, boxed('a', 'New'), boxed('a', 'New'));
    const list = queryClient.getQueryData<RepositoryValue<NoteSummary[]>>(getWorkspaceQueryKey(box));
    // The save doesn't say which folder it is in.
    expect(list?.data).toMatchObject([{ title: 'New', folderPaths: [{ id: 'Work' }] }]);
    expect(queryClient.getQueryData(keys['box note a'])).toMatchObject({ data: { title: 'New' } });
    expect(stale()).toEqual([]);
    cacheSavedNote(queryClient, personal, boxed('new', 'Newer'), boxed('new', 'Newer'));
    expect(stale()).toEqual(['box notes']);
    expect(listed()).toEqual([]);
  });
});
