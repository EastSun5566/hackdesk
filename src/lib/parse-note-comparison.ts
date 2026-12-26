import { diffWordsWithSpace, parsePatch, structuredPatch, type StructuredPatchHunk } from 'diff';
import { comparisonTooLarge, normalizeComparisonPatch, type NoteComparison } from './note-comparison';

export type ComparisonLine = {
  number: number;
  parts: { text: string; changed: boolean }[];
  /** The note ends here, without a line break. */
  noNewline?: boolean;
};
/** Lines that both sides have, or the lines removed and added in one place. */
export type ComparisonBlock = { changed: boolean; before: ComparisonLine[]; after: ComparisonLine[] };
export type ComparisonHunk = { unchangedAbove: number; blocks: ComparisonBlock[] };

/** Longer lines are marked whole. */
const MAX_WORD_DIFF_LENGTH = 1_000;

function parseHunks(input: NoteComparison): StructuredPatchHunk[] {
  if (input.kind === 'text') return structuredPatch('', '', input.before, input.after, '', '', { context: 3 }).hunks;
  const patch = normalizeComparisonPatch(input.patch);
  if (!patch) return [];
  const files = parsePatch(patch);
  // Text it can't read, `parsePatch` returns as a file without hunks or a hunk without line numbers.
  if (files.length !== 1 || !files[0].hunks.length || files[0].hunks.some((hunk) => Number.isNaN(hunk.oldStart))) {
    throw new Error('Expected one note comparison.');
  }
  return files[0].hunks;
}

function markChangedWords({ before, after }: ComparisonBlock) {
  for (let index = 0; index < Math.min(before.length, after.length); index += 1) {
    const [removed, added] = [before[index].parts[0].text, after[index].parts[0].text];
    if (Math.max(removed.length, added.length) > MAX_WORD_DIFF_LENGTH) continue;
    const words = diffWordsWithSpace(removed, added);
    before[index].parts = words.filter((word) => !word.added).map((word) => ({ text: word.value, changed: word.removed }));
    after[index].parts = words.filter((word) => !word.removed).map((word) => ({ text: word.value, changed: word.added }));
  }
}

function toBlocks(hunk: StructuredPatchHunk): ComparisonBlock[] {
  const blocks: ComparisonBlock[] = [];
  let [beforeNumber, afterNumber] = [hunk.oldStart, hunk.newStart];
  let last: ComparisonLine[] = [];
  for (const line of hunk.lines) {
    const sign = line[0];
    if (sign === '\\') {
      for (const ended of last) ended.noNewline = true;
      continue;
    }
    const changed = sign === '-' || sign === '+';
    if (blocks.at(-1)?.changed !== changed) blocks.push({ changed, before: [], after: [] });
    const block = blocks.at(-1)!;
    const toLine = (number: number): ComparisonLine => ({ number, parts: [{ text: line.slice(1), changed: false }] });
    last = [];
    if (sign !== '+') last.push(block.before[block.before.push(toLine(beforeNumber++)) - 1]);
    if (sign !== '-') last.push(block.after[block.after.push(toLine(afterNumber++)) - 1]);
  }
  for (const block of blocks) if (block.changed) markChangedWords(block);
  return blocks;
}

/** What differs, with three unchanged lines around each change. Throws for a patch it can't read. */
export function parseNoteComparison(input: NoteComparison): ComparisonHunk[] {
  if (comparisonTooLarge(input)) throw new Error('Comparison exceeds the rendering limit.');
  let end = 1;
  return parseHunks(input).map((hunk) => {
    const unchangedAbove = hunk.oldStart - end;
    end = hunk.oldStart + hunk.oldLines;
    return { unchangedAbove, blocks: toBlocks(hunk) };
  });
}
