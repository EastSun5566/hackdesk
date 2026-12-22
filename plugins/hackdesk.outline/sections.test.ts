import { describe, expect, it } from 'vitest';

import { endOfSection, findSections, levelsAt, moveSection, sectionsAbove } from './sections';

const outline = (note: string) => findSections(note).map(({ level, title }) => `${'#'.repeat(level)} ${title}`);

/** Moves the section called `title` before the one called `before`, or to the end. */
function move(note: string, title: string, before: string | null, level?: number) {
  const sections = findSections(note);
  const index = sections.findIndex((section) => section.title === title);
  const gap = before === null ? sections.length : sections.findIndex((section) => section.title === before);
  const moved = moveSection(note, sections, index, gap, level ?? sections[index]!.level);
  if (!moved) return null;
  expect(moved.sections[moved.index]!.title).toBe(title);
  return [...moved.edits].sort((a, b) => b.from - a.from)
    .reduce((text, { from, to = from, insert = '' }) => text.slice(0, from) + insert + text.slice(to), note);
}

describe('the sections of a note', () => {
  it('are its headings, as they read', () => {
    expect(outline('# **Bold** and [a link](x)\n\n## `code` #tag ##\n\nSetext\ntwo\n===\n\nSub\n---\n\n###### Six\n\n####### Seven\n#Not\n')).toEqual([
      '# Bold and a link', '## code #tag', '# Setext two', '## Sub', '###### Six',
    ]);
    expect(outline('#\n\n# <b>Hi</b> :tada:')).toEqual(['# ', '# Hi :tada:']);
  });

  it('leave out headings inside something else', () => {
    expect(outline([
      '---', 'title: x', '# yaml', '---', '', '# A', '', '```', '# code', '```', '', '    # indented', '', '> # quote', '', '- # list', '',
      ':::info', '# in a box', '', '::::warning', '## nested', '::::', ':::', '',
      '<details>', '<summary>More</summary>', '', '## hidden', '', '</details>', '', '# B', '', ':::info', '# After a box without an end',
    ].join('\n'))).toEqual(['# A', '# B', '# After a box without an end']);
  });

  it('are not changed by what a heading says', () => {
    expect(outline('# :::info\n\n## In between\n\n:::\n')).toEqual(['# :::info', '## In between']);
  });

  it('have a key that tells the same titles apart, and count their own words', () => {
    const sections = findSections('Intro\n\n# A\none two 中文\n\n---\n\n## A\nthree\n');
    expect(sections.map(({ key, words }) => ({ key, words }))).toEqual([{ key: '1 A', words: 5 }, { key: '2 A', words: 2 }]);
  });

  it('know what they are under', () => {
    const sections = findSections('# A\n## B\n### C\n## D\n# E\n');
    expect(sectionsAbove(sections, 2)).toEqual([1, 0]);
    expect(sectionsAbove(sections, 4)).toEqual([]);
    expect([0, 1, 3].map((index) => endOfSection(sections, index))).toEqual([4, 3, 4]);
  });
});

describe('where a section can go', () => {
  const sections = findSections('# A\n## B\n### C\n## D\n# E\n');
  it.each([
    ['anywhere from the level below it to one under the level above', 3, 2, { min: 3, max: 3 }],
    ['the end', 1, 5, { min: 1, max: 2 }],
    ['its own place', 3, 3, { min: 1, max: 4 }],
    ['the start, at its own level when nothing there needs another', 4, 0, { min: 1, max: 1 }],
    ['not below another section\'s start without taking it in', 1, 1, { min: 2, max: 2 }],
  ])('%s', (_name, index, gap, levels) => {
    expect(levelsAt(sections, index, gap)).toEqual(levels);
  });

  it('is never deeper than six', () => {
    const deep = findSections('# A\n# B\n###### C\n');
    expect(levelsAt(deep, 1, 1)).toEqual({ min: 1, max: 1 });
    expect(levelsAt(findSections('###### A\n###### B\n'), 1, 1)).toEqual({ min: 1, max: 6 });
  });
});

describe('moving a section', () => {
  const note = '---\nt: 1\n---\nIntro\n\n# A\na\n\n## A1\na1\n\n\n# B\nb\n\n# C\nc';

  it('takes what is under it along, and leaves the space between sections where it was', () => {
    expect(move(note, 'A', null)).toBe('---\nt: 1\n---\nIntro\n\n# B\nb\n\n\n# C\nc\n\n# A\na\n\n## A1\na1');
    expect(move(note, 'C', 'A')).toBe('---\nt: 1\n---\nIntro\n\n# C\nc\n\n\n# A\na\n\n## A1\na1\n\n# B\nb');
    expect(move(note, 'B', 'B')).toBe(note);
  });

  it('leaves the lines between slides where they are', () => {
    const deck = '# One\n1\n\n---\n\n# Two\n2\n\n----\n\n# Three\n3\n';
    expect(move(deck, 'Three', 'One')).toBe('# Three\n3\n\n---\n\n# One\n1\n\n----\n\n# Two\n2\n');
    expect(move(deck, 'One', null)).toBe('# Two\n2\n\n---\n\n# Three\n3\n\n----\n\n# One\n1\n');
    const nested = '# One\n\n----\n\n## Below\n\n---\n\n# Two\n\n----\n\n## Under\n';
    expect(move(nested, 'Two', 'One')).toBe('# Two\n\n----\n\n## Under\n\n---\n\n# One\n\n----\n\n## Below\n');
  });

  it('edits only what moves when the space between sections is the same everywhere', () => {
    const sections = findSections('# A\n\n# B\n\n# C\n\n# D\n');
    expect(moveSection('# A\n\n# B\n\n# C\n\n# D\n', sections, 3, 0, 1)!.edits).toEqual([{ from: 0, insert: '# D\n\n' }, { from: 13, to: 18 }]);
  });

  it('takes a comment above the heading along, such as a slide\'s', () => {
    const deck = '# One\n\n---\n\n<!-- .slide: data-background="x" -->\n\n# Two\n';
    expect(move(deck, 'Two', 'One')).toBe('<!-- .slide: data-background="x" -->\n\n# Two\n\n---\n\n# One\n');
  });

  it('changes only the number signs, of all that move', () => {
    expect(move('# A\n\n# B #\n## B1\ntext\n', 'B', 'B', 2)).toBe('# A\n\n## B #\n### B1\ntext\n');
    expect(move('# A\n\n   ## B\ntext\n', 'B', 'A', 1)).toBe('   # B\ntext\n\n# A\n');
  });

  it('keeps an underlined heading as it is written, until its level changes', () => {
    const setext = 'A\n===\n\nB\nmore\n---\ntext\n\n# C\n';
    expect(move(setext, 'B more', null)).toBe('A\n===\n\n# C\n\nB\nmore\n---\ntext\n');
    expect(move(setext, 'B more', 'B more', 1)).toBe('A\n===\n\n# B more\ntext\n\n# C\n');
  });

  it('does not move what would run into another section', () => {
    expect(move('# A\n\n# B\n```\ncode', 'B', 'A')).toBeNull();
    expect(move('# A\n:::\n\n# B\n:::info\ntext', 'B', 'A')).toBeNull();
  });

  it('keeps every word and every space between sections, whatever moves where', () => {
    let text = '# A\na\n\n## A1\n\n---\n\n### A2\nx\n\n## A3\n# B\nb\n\n\n# C\n## C1\nlast';
    const spaces = (value: string) => {
      const sections = findSections(value);
      return sections.slice(1).map(({ from }, index) => value.slice(sections[index]!.to, from)).sort();
    };
    const before = spaces(text);
    let seed = 7;
    const next = (limit: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    let moves = 0;
    for (let round = 0; round < 300; round += 1) {
      const sections = findSections(text);
      const index = next(sections.length);
      const gap = next(sections.length + 1);
      const levels = levelsAt(sections, index, gap);
      if (!levels) continue;
      const level = levels.min + next(levels.max - levels.min + 1);
      const moved = moveSection(text, sections, index, gap, level);
      expect(moved).not.toBeNull();
      if (moved!.edits.length > 0) moves += 1;
      text = [...moved!.edits].sort((a, b) => b.from - a.from)
        .reduce((all, { from, to = from, insert = '' }) => all.slice(0, from) + insert + all.slice(to), text);
      expect(spaces(text)).toEqual(before);
      expect(findSections(text)[0]!.from).toBe(0);
      expect(findSections(text).map(({ title }) => title).sort()).toEqual(['A', 'A1', 'A2', 'A3', 'B', 'C', 'C1']);
    }
    expect(moves).toBeGreaterThan(100);
  });
});
