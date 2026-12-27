import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FolderPathSummary, NoteSummary } from '@/lib/electron-api';
import type { FolderDropOperation } from '@/lib/hackmd-folder-dnd';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import type { NoteMove, PendingMove } from './pending-moves';
import { useMoveHistory } from './useMoveHistory';

const folder = (id: string, parentId: string | null = null): FolderPathSummary => ({ id, name: id, parentId, clientId: null, icon: null, color: null });
const note = (id: string, folderPaths: FolderPathSummary[] = []) => ({ id, title: id, folderPaths }) as unknown as NoteSummary;
const noteMove = (variables: NoteMove): PendingMove => ({ name: 'move-note', variables });
const folderMove = (variables: FolderDropOperation): PendingMove => ({ name: 'move-folder', variables });

describe('taking moves back', () => {
  const tree = buildHackmdFolderTree([], ['work', 'a', 'b', 'c'].map((id) => folder(id)));
  const calls: string[] = [];
  const moveNote = vi.fn(async ({ note: moved, targetFolderId, title }: NoteMove) => {
    calls.push(`${moved.id} to ${targetFolderId}${title ? ` as ${title}` : ''}`);
    return { note: moved };
  });
  // As in a Local Vault, the id says where the folder is.
  const moveFolder = vi.fn(async ({ folderId, to }: FolderDropOperation) => {
    calls.push(`${folderId} to ${to}`);
    return { id: [to, folderId.split('/').at(-1)].filter(Boolean).join('/') };
  });
  const render = (keepsFolderOrder = false) => renderHook(({ scopeKey }) => useMoveHistory({ scopeKey, tree, keepsFolderOrder, moveNote, moveFolder }), {
    initialProps: { scopeKey: 'one' },
  });
  const settle = () => new Promise((resolve) => { setTimeout(resolve); });
  /** What was asked for since the last call. */
  const takeCalls = async () => {
    await settle();
    return calls.splice(0);
  };
  beforeEach(() => {
    vi.clearAllMocks();
    calls.length = 0;
  });

  it('takes back all that one action moved, and makes it again', async () => {
    const { result: { current: history } } = render();
    void history.run([folderMove({ folderId: 'a', from: null, to: 'work' }), noteMove({ note: note('plan', [folder('b')]), targetFolderId: 'work' })]);
    await takeCalls();
    void history.undo();
    expect(await takeCalls()).toEqual(['plan to b', 'work/a to null']);
    void history.redo();
    expect(await takeCalls()).toEqual(['a to work', 'plan to work']);
    void history.undo();
    expect(await takeCalls()).toEqual(['plan to b', 'work/a to null']);
    void history.undo();
    expect(await takeCalls()).toEqual([]);
  });

  it('goes from the last action to the first, also when the keys are pressed before the moves are done', async () => {
    const { result: { current: history } } = render();
    void history.run([noteMove({ note: note('plan', [folder('a')]), targetFolderId: null })]);
    void history.run([folderMove({ folderId: 'a', from: null, to: 'work' })]);
    void history.undo();
    void history.undo();
    expect(await takeCalls()).toEqual(['plan to null', 'a to work', 'work/a to null', 'plan to a']);
  });

  it('skips a move that failed, and makes nothing again after a new move', async () => {
    const { result: { current: history } } = render();
    void history.run([noteMove({ note: note('one'), targetFolderId: 'work' })]);
    moveNote.mockRejectedValueOnce(new Error('Offline.'));
    void history.run([noteMove({ note: note('two'), targetFolderId: 'work' })]);
    await takeCalls();
    void history.undo();
    expect(await takeCalls()).toEqual(['one to null']);
    void history.run([noteMove({ note: note('three'), targetFolderId: 'work' })]);
    void history.redo();
    expect(await takeCalls()).toEqual(['three to work']);
  });

  it('gives a note its name back when a file of the same name took it', async () => {
    const { result: { current: history } } = render();
    moveNote.mockResolvedValueOnce({ note: { ...note('plan'), title: 'plan 2' } });
    void history.run([noteMove({ note: note('plan'), targetFolderId: 'work' })]);
    void history.undo();
    expect(await takeCalls()).toEqual(['plan to null as plan']);
  });

  it('puts a folder back between the ones it was between, where folders have an order', async () => {
    const { result: { current: history } } = render(true);
    void history.run([folderMove({ folderId: 'b', from: null, to: null, siblings: ['b', 'work', 'a', 'c'] })]);
    void history.undo();
    await settle();
    expect(moveFolder).toHaveBeenLastCalledWith({ folderId: 'b', from: null, to: null, siblings: tree.roots.map(({ id }) => id) });
  });

  it('keeps the moves of each workspace apart', async () => {
    const { result, rerender } = render();
    void result.current.run([noteMove({ note: note('one'), targetFolderId: 'work' })]);
    await takeCalls();
    rerender({ scopeKey: 'two' });
    void result.current.undo();
    expect(await takeCalls()).toEqual([]);
    rerender({ scopeKey: 'one' });
    void result.current.undo();
    expect(await takeCalls()).toEqual(['one to null']);
  });
});
