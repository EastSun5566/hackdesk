import { fireEvent, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useUndoKeys } from './useUndoKeys';

afterEach(() => { document.body.innerHTML = ''; });

it('takes the undo keys for the tree, and leaves them to text and to the rest of the window', () => {
  document.body.innerHTML = '<div id="tree"><button id="row"></button><input id="name"></div><button id="other"></button>';
  const onStep = vi.fn();
  renderHook(() => useUndoKeys(document.getElementById('tree'), onStep));
  const press = (id: string | null, keys: object) => {
    if (id) document.getElementById(id)!.focus();
    else (document.activeElement as HTMLElement).blur();
    onStep.mockClear();
    const isLeft = fireEvent.keyDown(document.activeElement!, { key: 'z', ...keys });
    return [onStep.mock.calls.flat(), isLeft];
  };
  expect(press('row', { metaKey: true })).toEqual([['undo'], false]);
  expect(press('row', { ctrlKey: true, shiftKey: true, key: 'Z' })).toEqual([['redo'], false]);
  expect(press('row', { ctrlKey: true, key: 'y' })).toEqual([['redo'], false]);
  // The row that had the focus moved into a closed folder.
  expect(press(null, { metaKey: true })).toEqual([['undo'], false]);
  expect(press('row', {})).toEqual([[], true]);
  expect(press('name', { metaKey: true })).toEqual([[], true]);
  expect(press('other', { metaKey: true })).toEqual([[], true]);
});
