import { describe, expect, it } from 'vitest';
import { comparisonTooLarge } from './note-comparison';
import { parseNoteComparison, type ComparisonLine } from './parse-note-comparison';

describe('note comparison', () => {
  const lines = (side: ComparisonLine[]) => side.map(({ parts }) => parts.map(({ text }) => text).join(''));
  const marked = (side: ComparisonLine[]) => side.map(({ parts }) => parts.map(({ text, changed }) => (changed ? `[${text}]` : text)).join(''));

  it('reads patches with and without file names, and keeps direction and Chinese text', () => {
    const patch = '@@ -1 +1 @@\r\n-舊內容\r\n+新內容\r\n';
    const [hunk, ...more] = parseNoteComparison({ kind: 'patch', patch });
    expect(more).toEqual([]);
    expect(lines(hunk.blocks[0].before)).toEqual(['舊內容']);
    expect(lines(hunk.blocks[0].after)).toEqual(['新內容']);
    expect(parseNoteComparison({ kind: 'patch', patch: `--- a/note.md\n+++ b/note.md\n${patch}` })).toEqual([hunk]);
  });

  it('marks the words that changed, not the whole sentence, in Chinese too', () => {
    const [{ blocks: [block] }] = parseNoteComparison({
      kind: 'text', before: '今天天氣很好，我們去公園散步吧。\nAn excelent idea.\n', after: '今天天氣不錯，我們去河邊散步吧。\nAn excellent idea.\n',
    });
    expect(marked(block.before)).toEqual(['今天天氣[很好]，我們去[公園]散步吧。', 'An [excelent] idea.']);
    expect(marked(block.after)).toEqual(['今天天氣[不錯]，我們去[河邊]散步吧。', 'An [excellent] idea.']);
  });

  it('numbers the lines of each side and counts the unchanged ones it leaves out', () => {
    const before = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);
    const after = ['new', ...before.filter((line) => line !== 'line 20')];
    const hunks = parseNoteComparison({ kind: 'text', before: before.join('\n'), after: after.join('\n') });
    expect(hunks.map(({ unchangedAbove }) => unchangedAbove)).toEqual([0, 13]);
    const [above, removed, below] = hunks[1].blocks;
    expect(above).toMatchObject({ changed: false, before: [{ number: 17 }, { number: 18 }, { number: 19 }], after: [{ number: 18 }, { number: 19 }, { number: 20 }] });
    expect(removed).toMatchObject({ changed: true, before: [{ number: 20, parts: [{ text: 'line 20' }] }], after: [] });
    expect(below).toMatchObject({ changed: false, before: [{ number: 21 }, {}, {}], after: [{ number: 21 }, {}, {}] });
  });

  it('tells which side has no final line break', () => {
    const [{ blocks: [added] }] = parseNoteComparison({ kind: 'text', before: 'same', after: 'same\n' });
    expect([added.before[0].noNewline, added.after[0].noNewline]).toEqual([true, undefined]);
    const [{ blocks: [neither] }] = parseNoteComparison({ kind: 'patch', patch: '@@ -1 +1 @@\n-before\n\\ No newline at end of file\n+after\n\\ No newline at end of file\n' });
    expect([neither.before[0].noNewline, neither.after[0].noNewline]).toEqual([true, true]);
    const [{ blocks: [, unchanged] }] = parseNoteComparison({ kind: 'text', before: 'a\nend', after: 'b\nend' });
    expect([unchanged.before[0].noNewline, unchanged.after[0].noNewline]).toEqual([true, true]);
  });

  it('accepts an empty diff, but rejects invalid or incomplete patches', () => {
    expect(parseNoteComparison({ kind: 'patch', patch: '' })).toEqual([]);
    expect(parseNoteComparison({ kind: 'text', before: 'same', after: 'same' })).toEqual([]);
    const file = '--- a/note.md\n+++ b/note.md\n';
    const hunk = '@@ -1 +1 @@\n-old\n+new\n';
    for (const patch of ['garbage', '@@ nope\n+x', '@@ -1,2 +1 @@\n-old\n+new\n', file, `${hunk}@@ nope\n+x\n`, `${file}${hunk}${file}${hunk}`]) {
      expect(() => parseNoteComparison({ kind: 'patch', patch }), patch).toThrow();
    }
  });

  it('checks combined line and UTF-8 byte limits before parsing', () => {
    expect(comparisonTooLarge({ kind: 'text', before: 'a\n'.repeat(2500), after: 'b\n'.repeat(2500) })).toBe(false);
    expect(comparisonTooLarge({ kind: 'text', before: 'a\n'.repeat(2500), after: 'b\n'.repeat(2501) })).toBe(true);
    const input = { kind: 'patch' as const, patch: '中'.repeat(350_000) };
    expect(comparisonTooLarge(input)).toBe(true);
    expect(() => parseNoteComparison(input)).toThrow('rendering limit');
  });
});
