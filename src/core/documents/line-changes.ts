import { diffArrays } from 'diff';
import { minimalChange } from './minimal-change';

/** Notes with more changed lines than this have little in common; one change is good enough. */
const MAX_CHANGED_LINES = 3_000;

const splitLines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * What turns `before` into `after`, as a change for each run of lines that differ. Text between them stays, so what
 * someone types there meanwhile does too, and each can be undone on its own.
 */
export function lineChanges(before: string, after: string): { from: number; to: number; insert: string }[] {
  if (before === after) return [];
  const runs = diffArrays(splitLines(before), splitLines(after), { maxEditLength: MAX_CHANGED_LINES });
  if (!runs) return [minimalChange(before, after)];

  const changes: { from: number; to: number; insert: string }[] = [];
  let position = 0;
  let [removed, added] = ['', ''];
  const flush = () => {
    if (!removed && !added) return;
    const { from, to, insert } = minimalChange(removed, added);
    changes.push({ from: position + from, to: position + to, insert });
    position += removed.length;
    [removed, added] = ['', ''];
  };
  for (const run of runs) {
    const text = run.value.join('');
    if (run.removed) removed += text;
    else if (run.added) added += text;
    else {
      flush();
      position += text.length;
    }
  }
  flush();
  return changes;
}
