import { countWordsInText, splitFrontMatter, type TextEdit } from '@hackdesk/plugin';
import MarkdownIt from 'markdown-it';

/** A heading and the text up to the next one. */
export type Section = {
  /** Stays the same when the section moves. Sections with the same title are told apart by their order. */
  key: string;
  title: string;
  /** 1 for `#`, up to 6. */
  level: number;
  /** Where the section starts: at its heading, or at a comment right above it, such as a slide's. */
  from: number;
  /** Where its text ends. The blank lines and `---` from here to the next section are not its own. */
  to: number;
  /** The heading's own lines. */
  heading: { from: number; to: number };
  /** The words in it, without the sections under it. */
  words: number;
};

const MAX_LEVEL = 6;
const markdown = new MarkdownIt({ html: true });
// Only the blocks: what is in a line of text says nothing about where sections are.
markdown.core.ruler.enableOnly(['normalize', 'block']);
const inline = new MarkdownIt({ html: true });

type Token = ReturnType<typeof markdown.parse>[number];

/** A heading as it reads: `**Bold** and [a link](x)` is "Bold and a link". */
function plainTitle(source: string) {
  const text = inline.parseInline(source, {})
    .flatMap(({ children }) => children ?? [])
    .map(({ type, content }) => {
      if (type === 'html_inline') return '';
      return type === 'softbreak' || type === 'hardbreak' ? ' ' : content;
    })
    .join('');
  return text.trim() || source.trim();
}

/**
 * The lines from each `:::` or `<details>` to its end. A heading in there is not a section: moving it
 * would tear them apart. One without an end is only text.
 */
function findWrapped(tokens: Token[]) {
  const wrapped: { from: number; to: number }[] = [];
  const containers: { colons: number; line: number }[] = [];
  const details: number[] = [];
  const end = (from: number | undefined, to: number) => {
    if (from !== undefined) wrapped.push({ from, to });
  };
  tokens.forEach(({ type, content, level, map }, index) => {
    if (!map) return;
    if (type === 'html_block' && level === 0) {
      for (const [, closing] of content.matchAll(/<(\/?)details\b/gi)) {
        if (closing) end(details.pop(), map[1]);
        else details.push(map[0]);
      }
    } else if (type === 'inline' && level === 1 && tokens[index - 1]?.type === 'paragraph_open') {
      content.split('\n').forEach((text, offset) => {
        const [, colons, rest] = /^(:{3,})\s*(.*)$/.exec(text) ?? [];
        if (!colons) return;
        const line = map[0] + offset;
        if (rest) {
          containers.push({ colons: colons.length, line });
          return;
        }
        let opened = containers.length - 1;
        while (opened >= 0 && containers[opened]!.colons > colons.length) opened -= 1;
        if (opened >= 0) end(containers.splice(opened)[0]!.line, line + 1);
      });
    }
  });
  return wrapped;
}

/** The note's sections, in order. A heading in a quote, a list, a `:::` container or `<details>` is none. */
export function findSections(note: string): Section[] {
  const { body } = splitFrontMatter(note);
  const bodyFrom = note.length - body.length;
  const lines = body.split('\n');
  const starts: number[] = [];
  let next = bodyFrom;
  for (const line of lines) {
    starts.push(next);
    next += line.length + 1;
  }
  const lineEnd = (line: number) => starts[line]! + lines[line]!.length;

  const tokens = markdown.parse(body, {});
  const wrapped = findWrapped(tokens);
  /** Lines that are a `---`, and lines that hold only a comment. */
  const rules = new Set<number>();
  const comments = new Map<number, number>();
  const headings: { level: number; source: string; line: number; endLine: number }[] = [];
  tokens.forEach(({ type, content, level, map, tag }, index) => {
    if (level > 0 || !map) return;
    if (type === 'hr') rules.add(map[0]);
    if (type === 'html_block' && /^<!--(?:(?!-->)[^])*-->\s*$/.test(content.trim())) comments.set(map[1], map[0]);
    if (type === 'heading_open' && !wrapped.some(({ from, to }) => map[0] > from && map[0] < to)) {
      headings.push({ level: Number(tag.slice(1)), source: tokens[index + 1]!.content, line: map[0], endLine: map[1] });
    }
  });

  const isBlank = (line: number) => !lines[line]!.trim();
  /** The heading's line, or that of the first comment right above it. */
  const firstLines = headings.map(({ line }) => {
    let first = line;
    for (;;) {
      let above = first;
      while (above > 0 && isBlank(above - 1)) above -= 1;
      const comment = comments.get(above);
      if (comment === undefined) return first;
      first = comment;
    }
  });

  const seen = new Map<string, number>();
  return headings.map(({ level, source, line, endLine }, index) => {
    let last = (firstLines[index + 1] ?? lines.length) - 1;
    while (last >= endLine && (isBlank(last) || rules.has(last))) last -= 1;
    const title = plainTitle(source);
    const count = (seen.get(title) ?? 0) + 1;
    seen.set(title, count);
    const from = starts[firstLines[index]!]!;
    const to = lineEnd(last);
    return {
      key: `${count} ${title}`,
      title,
      level,
      from,
      to,
      heading: { from: starts[line]!, to: lineEnd(endLine - 1) },
      words: countWordsInText(title) + countWordsInText(note.slice(lineEnd(endLine - 1), to)),
    };
  });
}

/** The sections a section is under, by index, from the closest. */
export function sectionsAbove(sections: readonly Pick<Section, 'level'>[], index: number) {
  const above: number[] = [];
  let { level } = sections[index]!;
  for (let at = index - 1; at >= 0; at -= 1) {
    if (sections[at]!.level >= level) continue;
    above.push(at);
    level = sections[at]!.level;
  }
  return above;
}

/** The index after a section and all the sections under it. */
export function endOfSection(sections: readonly Pick<Section, 'level'>[], index: number) {
  let end = index + 1;
  while (end < sections.length && sections[end]!.level > sections[index]!.level) end += 1;
  return end;
}

/**
 * The levels a section can have before the section `gap`, or null when it can't go there. It never
 * skips a level, and never takes in the sections after it.
 */
export function levelsAt(sections: readonly Pick<Section, 'level'>[], index: number, gap: number) {
  const end = endOfSection(sections, index);
  const { level } = sections[index]!;
  const inside = gap > index && gap < end;
  const above = inside || gap === end ? sections[index - 1] : sections[gap - 1];
  const below = inside || gap === index ? sections[end] : sections[gap];
  const deepest = Math.max(...sections.slice(index, end).map((section) => section.level)) - level;
  const min = below?.level ?? 1;
  const max = Math.min(Math.max(above ? above.level + 1 : level, min), MAX_LEVEL - deepest);
  return min <= max ? { min, max } : null;
}

/** The sections from `start` to `end`, by index, without those under another one of them. */
function findOutermost(sections: readonly Section[], start: number, end: number) {
  const outermost: number[] = [];
  for (let index = start; index < end; index = endOfSection(sections, index)) outermost.push(index);
  return outermost;
}

function withLevel(note: string, { level, heading }: Section, change: number): TextEdit {
  const source = note.slice(heading.from, heading.to);
  const hashes = /^( {0,3})(#+)/.exec(source);
  const next = '#'.repeat(level + change);
  if (hashes) {
    const from = heading.from + hashes[1]!.length;
    return { from, to: from + hashes[2]!.length, insert: next };
  }
  // Underlined with `===` or `---`, which say only 1 and 2.
  const text = source.split('\n').slice(0, -1).map((line) => line.trim()).join(' ');
  return { ...heading, insert: `${next} ${text}` };
}

function apply(note: string, edits: TextEdit[]) {
  return [...edits].sort((a, b) => b.from - a.from)
    .reduce((text, { from, to = from, insert = '' }) => text.slice(0, from) + insert + text.slice(to), note);
}

/**
 * The edits that move a section, with those under it, before the section `gap` (or to the end) and give
 * it `level`. What is between sections, such as blank lines and `---`, stays where it is; what is between
 * a section and those under it moves with them.
 *
 * Gives the sections as they are then, too, and where the moved one is. Returns null when the note's headings would not come out as asked, as when the last section has a code
 * fence without an end, which would take in what follows it.
 */
export function moveSection(note: string, sections: readonly Section[], index: number, gap: number, level: number) {
  const end = endOfSection(sections, index);
  const moved = sections.slice(index, end);
  const change = level - sections[index]!.level;
  const { from } = moved[0]!;
  const { to } = moved.at(-1)!;
  const relevel = change === 0 ? [] : moved.map((section) => withLevel(note, section, change));
  const text = apply(note.slice(from, to), relevel.map((edit) => ({ ...edit, from: edit.from - from, to: edit.to! - from })));

  let edits: TextEdit[];
  if (gap >= index && gap <= end) {
    edits = relevel;
  } else {
    const up = gap < index;
    // The spaces between the moved section and those it passes, which keep their order. The sections it
    // passes move over by one, so each space takes the text of its neighbour.
    const spaces = (up ? [...findOutermost(sections, gap, index).slice(1), index] : findOutermost(sections, end, gap))
      .map((after) => ({ from: sections[after - 1]!.to, to: sections[after]!.from }));
    const read = (space: TextEdit) => note.slice(space.from, space.to);
    const first = spaces[0]!;
    const last = spaces.at(-1)!;
    const swaps = (up ? spaces.slice(0, -1) : spaces.slice(1))
      .map((space, at) => ({ space, insert: read(spaces[up ? at + 1 : at]!) }))
      .filter(({ space, insert }) => insert !== read(space))
      .map(({ space, insert }) => ({ ...space, insert }));
    edits = up
      ? [{ from: sections[gap]!.from, insert: text + read(first) }, ...swaps, { from: last.from, to }]
      : [{ from, to: first.to }, ...swaps, { from: sections[gap - 1]!.to, insert: read(last) + text }];
  }

  const rest = [...sections.slice(0, index), ...sections.slice(end)];
  const at = gap <= index ? gap : Math.max(index, gap - moved.length);
  const expected = [...rest.slice(0, at), ...moved.map((section) => ({ ...section, level: section.level + change })), ...rest.slice(at)];
  const result = findSections(apply(note, edits));
  const same = result.length === expected.length
    && result.every((section, place) => section.title === expected[place]!.title && section.level === expected[place]!.level);
  return same ? { edits, sections: result, index: at } : null;
}
