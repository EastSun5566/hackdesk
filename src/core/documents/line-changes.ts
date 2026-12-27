import { minimalChange } from './minimal-change';

/** Above this many pairs of lines, one change is good enough. */
const MAX_PAIRS = 4_000_000;

const splitLines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * What turns `before` into `after`, as a change for each run of lines that differ. Text between them stays, so what
 * someone types there meanwhile does too, and each can be undone on its own.
 */
export function lineChanges(before: string, after: string): { from: number; to: number; insert: string }[] {
  if (before === after) return [];
  const outer = minimalChange(before, after);
  // Whole lines, so that a line is compared with a line.
  const start = outer.from === 0 ? 0 : before.lastIndexOf('\n', outer.from - 1) + 1;
  const lineEnd = before.indexOf('\n', outer.to);
  const end = lineEnd < 0 ? before.length : lineEnd + 1;
  const old = splitLines(before.slice(start, end));
  const next = splitLines(after.slice(start, after.length - (before.length - end)));
  if (old.length * next.length > MAX_PAIRS) return [outer];

  // How many lines both have from here on: the longest common subsequence.
  const width = next.length + 1;
  const common = new Uint32Array((old.length + 1) * width);
  for (let i = old.length - 1; i >= 0; i -= 1) {
    for (let j = next.length - 1; j >= 0; j -= 1) {
      common[i * width + j] = old[i] === next[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }

  const changes: { from: number; to: number; insert: string }[] = [];
  let position = start;
  let [i, j] = [0, 0];
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) {
      position += old[i].length;
      i += 1;
      j += 1;
      continue;
    }
    let removed = '';
    let added = '';
    while ((i < old.length || j < next.length) && !(i < old.length && j < next.length && old[i] === next[j])) {
      if (j >= next.length || (i < old.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) removed += old[i++];
      else added += next[j++];
    }
    const { from, to, insert } = minimalChange(removed, added);
    changes.push({ from: position + from, to: position + to, insert });
    position += removed.length;
  }
  return changes;
}
