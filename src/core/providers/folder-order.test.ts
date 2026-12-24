import { describe, expect, it } from 'vitest';

import { placeFolder } from './folder-order';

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
