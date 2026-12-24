import { MutationObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import type { FolderOrder, FolderSummary, NoteSummary, RepositoryValue } from '@/lib/electron-api';

import { keepMove, useListsWithMoves, type PendingMove } from './pending-moves';
import { getFolderOrderQueryKey, getFoldersQueryKey, getScopeStorageKey, getWorkspaceQueryKey } from './repository';
import type { WorkspaceScope } from './types';

const personal: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
const team: WorkspaceScope = { type: 'team', label: 'Team A', teamPath: 'team-a' };
const folder = (id: string, parentId: string | null = null) => ({ id, name: id, parentId }) as FolderSummary;
const note = (id: string, folders: FolderSummary[] = []) => ({ id, folderPaths: folders }) as unknown as NoteSummary;
const remote = <T>(data: T): RepositoryValue<T> => ({ source: 'remote', data });

const lists = {
  notes: remote([note('n1'), note('n2', [folder('work')])]),
  folders: remote([folder('work'), folder('home'), folder('inner', 'work')]),
  folderOrder: remote<FolderOrder>({ root: ['work', 'home'] }),
};
const toInner: PendingMove = { name: 'move-note', variables: { note: note('n1'), targetFolderId: 'inner' } };
const homeIntoWork: PendingMove = { name: 'move-folder', variables: { folderId: 'home', from: null, to: 'work', siblings: ['home', 'inner'] } };

type Shown = { notes?: RepositoryValue<NoteSummary[]>; folders?: RepositoryValue<FolderSummary[]>; folderOrder?: RepositoryValue<FolderOrder> };
/** Each note as its folders, each folder as its parent, and the order. */
const read = ({ notes, folders, folderOrder }: Shown) => ({
  notes: Object.fromEntries((notes?.data ?? []).map(({ id, folderPaths }) => [id, folderPaths.map((entry) => entry.id).join('/')])),
  folders: Object.fromEntries((folders?.data ?? []).map(({ id, parentId }) => [id, parentId])),
  order: folderOrder?.data,
});
const before = read(lists);

let queryClient: QueryClient;
beforeEach(() => { queryClient = new QueryClient(); });

/** The mutation cache tells of a change on a later tick. */
const tick = () => new Promise((resolve) => { setTimeout(resolve, 5); });

function begin(move: PendingMove, scope = personal) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const mutation = new MutationObserver<void, Error, unknown>(queryClient, {
    mutationKey: ['electron', 'workspace-mutation', move.name, getScopeStorageKey(scope)], mutationFn: () => promise,
  });
  const done = mutation.mutate({ variables: move.variables }).catch(() => undefined);
  return async (error?: Error) => { if (error) reject(error); else resolve(); await done; };
}

function show(scope: WorkspaceScope = personal, fetched: Shown = lists) {
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
  return renderHook((props: { scope: WorkspaceScope; fetched: Shown }) => useListsWithMoves(props.scope, props.fetched), { initialProps: { scope, fetched }, wrapper });
}

describe('useListsWithMoves', () => {
  it('shows a move until it fails', async () => {
    const { result } = show();
    expect(result.current).toEqual(lists);
    let end: ReturnType<typeof begin>;
    await act(async () => { end = begin(toInner); await tick(); });
    expect(read(result.current)).toEqual({ ...before, notes: { n1: 'work/inner', n2: 'work' } });
    await act(async () => { await end(new Error('Offline')); await tick(); });
    expect(read(result.current)).toEqual(before);
  });

  it('shows several moves, in the order they were made, in what HackMD gives meanwhile', async () => {
    const { result, rerender } = show();
    await act(async () => { begin(homeIntoWork); begin(toInner); begin({ name: 'move-note', variables: { note: note('n1'), targetFolderId: 'home' } }); await tick(); });
    const moved = { notes: { n1: 'work/home', n2: 'work' }, folders: { work: null, home: 'work', inner: 'work' }, order: { root: ['work'], work: ['home', 'inner'] } };
    expect(read(result.current)).toEqual(moved);
    // The lists can have a move before it is known to be done, and a folder someone else made.
    rerender({ scope: personal, fetched: { ...lists, folders: remote([folder('work'), folder('home', 'work'), folder('inner', 'work'), folder('new')]) } });
    expect(read(result.current)).toEqual({ ...moved, folders: { ...moved.folders, new: null } });
  });

  it('keeps the moves of each workspace apart', async () => {
    const { result, rerender } = show(team);
    await act(async () => { begin(toInner); await tick(); });
    expect(result.current).toEqual(lists);
    rerender({ scope: personal, fetched: lists });
    expect(read(result.current).notes.n1).toBe('work/inner');
  });

  it('leaves what it has no list for', async () => {
    const { result, rerender } = show(personal, {});
    await act(async () => { begin({ name: 'move-note', variables: { note: note('n2'), targetFolderId: 'inner' } }); begin(homeIntoWork); await tick(); });
    expect(read(result.current)).toEqual({ notes: {}, folders: {}, order: undefined });
    // Not the top: where the note went is not known yet.
    rerender({ scope: personal, fetched: { notes: lists.notes } });
    expect(read(result.current).notes).toEqual(before.notes);
  });
});

describe('keepMove', () => {
  it('leaves a finished move in the lists of its workspace', () => {
    const cached = (scope: WorkspaceScope): Shown => ({
      notes: queryClient.getQueryData(getWorkspaceQueryKey(scope)), folders: queryClient.getQueryData(getFoldersQueryKey(scope)), folderOrder: queryClient.getQueryData(getFolderOrderQueryKey(scope)),
    });
    for (const scope of [personal, team]) {
      queryClient.setQueryData(getWorkspaceQueryKey(scope), lists.notes);
      queryClient.setQueryData(getFoldersQueryKey(scope), lists.folders);
      queryClient.setQueryData(getFolderOrderQueryKey(scope), lists.folderOrder);
    }
    keepMove(queryClient, personal, toInner);
    keepMove(queryClient, personal, homeIntoWork);
    expect(read(cached(personal))).toEqual({
      notes: { n1: 'work/inner', n2: 'work' }, folders: { work: null, home: 'work', inner: 'work' }, order: { root: ['work'], work: ['home', 'inner'] },
    });
    expect(cached(team)).toEqual(lists);
  });
});
