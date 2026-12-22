import type { ChangeSet } from '@codemirror/state';

import type { createDocument } from './document';

/** Enough to take back a mistake; a note that is open all day doesn't keep every step. */
const MAX_STEPS = 100;

/** Whether both change the same text, or put the same text in the same place. Next to each other is fine. */
function conflicts(step: ChangeSet, change: ChangeSet) {
  let found = false;
  step.iterChanges((from, to, _newFrom, _newTo, insert) => {
    change.iterChanges((otherFrom, otherTo, _otherNewFrom, _otherNewTo, otherInsert) => {
      const overlap = otherFrom < to && otherTo > from;
      const samePlace = from === to && otherFrom === otherTo && from === otherFrom;
      if (overlap || (samePlace && insert.eq(otherInsert))) found = true;
    });
  });
  return found;
}

/**
 * Moves steps over a change from elsewhere. A step it conflicts with goes, and so do the ones before
 * it: making them now would tear or double what is there.
 */
function follow(steps: ChangeSet[], change: ChangeSet) {
  const kept: ChangeSet[] = [];
  let unseen = change;
  for (const step of [...steps].reverse()) {
    if (conflicts(step, unseen)) break;
    kept.unshift(step.map(unseen));
    unseen = unseen.map(step);
  }
  return kept;
}

/**
 * Takes back what one view did to a document, and only that (RFC 0001, Documents). An editor keeps a
 * history of its own.
 */
export function createViewUndo(document: ReturnType<typeof createDocument>, viewId: string) {
  let { text } = document;
  /** What takes each edit back, the latest last. Each fits the text as it is without the ones after it. */
  let undoSteps: ChangeSet[] = [];
  let redoSteps: ChangeSet[] = [];
  let taking: 'undo' | 'redo' | null = null;

  document.onDidChange(({ changes, origin }) => {
    const inverse = changes.invert(text);
    text = changes.apply(text);
    if (origin !== viewId) {
      undoSteps = follow(undoSteps, changes);
      redoSteps = follow(redoSteps, changes);
    } else if (taking === 'undo') {
      redoSteps.push(inverse);
    } else {
      undoSteps = [...undoSteps, inverse].slice(-MAX_STEPS);
      if (!taking) redoSteps = [];
    }
  });

  function take(kind: 'undo' | 'redo') {
    const step = (kind === 'undo' ? undoSteps : redoSteps).pop();
    if (!step) return;
    taking = kind;
    document.edit(step, viewId);
    taking = null;
  }

  return { undo: () => take('undo'), redo: () => take('redo') };
}
