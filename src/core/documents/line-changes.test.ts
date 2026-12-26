import { ChangeSet, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';

import { lineChanges } from './line-changes';

const apply = (before: string, after: string) => {
  const text = Text.of(before.split('\n'));
  return ChangeSet.of(lineChanges(before, after), text.length).apply(text).toString();
};

describe('the lines that differ', () => {
  it('are changes of their own, with the text between them left alone', () => {
    expect(lineChanges('# A\none\n\ntwo\nthree\n', '# A\n1\n\ntwo\nthree!\nfour\n')).toEqual([
      { from: 4, to: 7, insert: '1' },
      { from: 18, to: 18, insert: '!\nfour' },
    ]);
    expect(lineChanges('same', 'same')).toEqual([]);
  });

  it.each([
    ['', 'a\nb'], ['a\nb', ''], ['a', 'a\n'], ['a\n', 'a'], ['a\nb\nc', 'c\nb\na'], ['\n\n\n', '\n'], ['a\nb', 'x\na\nb\ny'], ['a\na\na\n', 'a\nb\na\n'],
  ])('turn %j into %j', (before, after) => {
    expect(apply(before, after)).toBe(after);
  });

  it('turn any text into any other', () => {
    let seed = 7;
    const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
    const text = () => Array.from({ length: random(9) }, () => ['a', 'b', 'ab', ''][random(4)]).join('\n');
    for (let run = 0; run < 2000; run += 1) {
      const [before, after] = [text(), text()];
      expect(apply(before, after)).toBe(after);
    }
  });

  it('are one change in very long notes', () => {
    const long = (word: string) => Array.from({ length: 3000 }, (_, line) => `${word} ${line}`).join('\n');
    expect(lineChanges(long('a'), long('b'))).toHaveLength(1);
  });
});
