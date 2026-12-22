import { describe, expect, it } from 'vitest';

import { minimalChange } from './minimal-change';

describe('minimal change', () => {
  it('replaces only the span that differs', () => {
    expect(minimalChange('# Plan\n\nold text', '# Plan\n\nnew text')).toEqual({ from: 8, to: 11, insert: 'new' });
    expect(minimalChange('abc', 'abXc')).toEqual({ from: 2, to: 2, insert: 'X' });
    expect(minimalChange('aaa', 'aa')).toEqual({ from: 2, to: 3, insert: '' });
    expect(minimalChange('', 'new')).toEqual({ from: 0, to: 0, insert: 'new' });
  });

  it('turns the old text into the new text', () => {
    for (const [before, after] of [['aaaa', 'aa'], ['abcabc', 'abc'], ['x', 'xyx'], ['same', 'same']]) {
      const { from, to, insert } = minimalChange(before, after);
      expect(before.slice(0, from) + insert + before.slice(to), `${before} → ${after}`).toBe(after);
    }
  });
});
