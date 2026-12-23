import { expect, it } from 'vitest';

import { readTextEdits } from './text-edits';

it('reads one edit, several or none', () => {
  expect(readTextEdits(undefined, 5)).toEqual([]);
  expect(readTextEdits(null, 5)).toEqual([]);
  expect(readTextEdits({ from: 5, insert: 'a' }, 5)).toEqual([{ from: 5, to: 5, insert: 'a' }]);
  expect(readTextEdits([{ from: 0, to: 5 }, { from: 1, insert: 'b', more: 1 }], 5)).toEqual([{ from: 0, to: 5 }, { from: 1, to: 1, insert: 'b' }]);
});

it.each(['a new text', 5, { insert: 'a' }, { from: '0' }, { from: 0.5 }, { from: 0, to: null }, { from: 0, insert: 5 }, [null]])('says what an edit looks like, given %j', (edits) => {
  expect(() => readTextEdits(edits, 5)).toThrow('An edit looks like');
});

it.each([{ from: -1 }, { from: 6 }, { from: 0, to: 6 }, { from: 3, to: 2 }])('refuses an edit outside the text: %j', (edit) => {
  expect(() => readTextEdits(edit, 5)).toThrow('outside the note, which has 5 characters');
});
