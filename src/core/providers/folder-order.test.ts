import { describe, expect, it } from 'vitest';

import type { FolderPathSummary } from '@/lib/electron-api';

import { moveListedFolder, orderFolders, placeFolder } from './folder-order';
import type { FolderMove } from './note-provider';

describe('placeFolder', () => {
  const order = { root: ['a', 'b', 'c'], a: ['x', 'y'], old: ['z'] };

  it.each([
    ['after the one before it', 'a', { from: null, to: null, siblings: ['b', 'a', 'c'] }, { ...order, root: ['b', 'a', 'c'] }],
    ['first', 'c', { from: null, to: null, siblings: ['c', 'a', 'b'] }, { ...order, root: ['c', 'a', 'b'] }],
    ['into another folder', 'c', { from: null, to: 'a', siblings: ['x', 'c', 'y'] }, { ...order, root: ['a', 'b'], a: ['x', 'c', 'y'] }],
    ['into an empty folder', 'x', { from: 'a', to: 'b', siblings: ['x'] }, { ...order, a: ['y'], b: ['x'] }],
    ['where it is already', 'b', { from: null, to: null, siblings: ['a', 'b', 'c'] }, order],
    ['with no place given', 'c', { from: null, to: 'a' }, order],
  ])('puts a folder %s', (_name, folder, move, expected) => {
    expect(placeFolder(order, folder, move)).toEqual(expected);
  });

  it('keeps the order the others have by now', () => {
    expect(placeFolder({ root: ['new', 'c', 'b', 'a'] }, 'a', { from: null, to: null, siblings: ['b', 'a', 'c'] })).toEqual({ root: ['new', 'c', 'b', 'a'] });
    expect(placeFolder({ root: ['new', 'c', 'b', 'a'] }, 'b', { from: null, to: null, siblings: ['b', 'a', 'c'] })).toEqual({ root: ['new', 'c', 'b', 'a'] });
    expect(placeFolder({ root: ['c', 'b', 'a'] }, 'a', { from: null, to: null, siblings: ['a', 'b', 'c'] })).toEqual({ root: ['c', 'a', 'b'] });
  });

  it('passes over a neighbour that went elsewhere', () => {
    expect(placeFolder({ root: ['a', 'c', 'm'], c: ['b'] }, 'm', { from: null, to: null, siblings: ['a', 'b', 'm', 'c'] })).toEqual({ root: ['a', 'm', 'c'], c: ['b'] });
  });

  it('gives folders that never had an order the one they are shown in', () => {
    expect(placeFolder({}, 'c', { from: null, to: null, siblings: ['a', 'c', 'b'] })).toEqual({ root: ['a', 'c', 'b'] });
    expect(placeFolder({ root: ['b'] }, 'c', { from: null, to: null, siblings: ['b', 'c', 'a'] })).toEqual({ root: ['b', 'c', 'a'] });
  });
});

/** Folders as `parent/id`. */
const list = (...paths: string[]) => paths.map((path) => {
  const [id, parentId = null] = path.split('/').reverse();
  return { id, name: id, parentId } as FolderPathSummary;
});
/** The folders of each parent, the top first, in order. */
const paths = (folders: FolderPathSummary[]) => [...folders].sort((left, right) => (left.parentId ?? '').localeCompare(right.parentId ?? '')).map(({ id, parentId }) => (parentId ? `${parentId}/${id}` : id));

describe('orderFolders', () => {
  it.each([
    ['as the order has them, then the others as they are', { root: ['c', 'a'], a: ['y', 'x'] }, ['c', 'a', 'b', 'd', 'a/y', 'a/x']],
    ['as they are without an order', {}, ['a', 'b', 'c', 'd', 'a/x', 'a/y']],
    ['by the order of the folder they are in now', { root: ['x', 'd'], b: ['c'] }, ['d', 'a', 'b', 'c', 'a/x', 'a/y']],
  ])('sorts folders %s', (_name, order, expected) => {
    expect(paths(orderFolders(list('a', 'a/x', 'a/y', 'b', 'c', 'd'), order))).toEqual(expected);
  });

  it('shows a folder at the top when the one it is in is not there', () => {
    expect(orderFolders(list('a', 'gone/b'), { root: ['b', 'a'] }).map(({ id }) => id)).toEqual(['b', 'a']);
  });
});

describe('moveListedFolder', () => {
  const top = (folders: FolderPathSummary[], parent: string | null) => folders.filter(({ parentId }) => parentId === parent).map(({ id }) => id);

  it.each<[string, string, FolderMove, string | null, string[]]>([
    ['after the one before it', 'a', { from: null, to: null, siblings: ['c', 'a', 'b'] }, null, ['c', 'a', 'b']],
    ['into another folder', 'b', { from: null, to: 'c', siblings: ['z', 'b', 'm'] }, 'c', ['z', 'b', 'm']],
    ['by name when no place is given', 'b', { from: null, to: 'a' }, 'a', ['b', 'x']],
    ['by name, but after the ones that have an order', 'p', { from: 'a', to: 'c' }, 'c', ['z', 'm', 'p']],
  ])('puts a folder %s', (_name, id, move, parent, expected) => {
    const folders = list('c', 'a', 'b', 'c/z', 'c/m', 'a/x', ...(id === 'p' ? ['a/p'] : []));
    const moved = moveListedFolder(folders, id, move);
    expect(top(moved, parent)).toEqual(expected);
    expect(moved).toHaveLength(folders.length);
  });

  it('looks only at the folders next to it', () => {
    expect(top(moveListedFolder(list('c', 'b', 'c/z', 'a'), 'b', { from: null, to: 'c' }), 'c')).toEqual(['b', 'z']);
  });

  it('leaves a list that has the move already, or not the folder', () => {
    const folders = list('c', 'a', 'c/b', 'c/a1');
    expect(moveListedFolder(folders, 'b', { from: null, to: 'c' })).toBe(folders);
    expect(moveListedFolder(folders, 'gone', { from: null, to: 'c' })).toBe(folders);
    expect(paths(moveListedFolder(folders, 'a', { from: null, to: null, siblings: ['c', 'a'] }))).toEqual(paths(folders));
  });
});
