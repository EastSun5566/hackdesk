import { ChangeSet, type ChangeSpec, type Text } from '@codemirror/state';

/** The origin of what a coding agent changed (RFC 0002, Undo). */
export const AGENT = 'agent';

/** A piece of text an agent wrote, where it is now, and what was there before. */
export type AgentEdit = { from: number; to: number; before: string };

/** `edits` with one more, made by an agent in `text`. Those it touches become one with it. */
function addEdit(edits: AgentEdit[], text: Text, change: ChangeSet, changedFrom: number, changedTo: number): AgentEdit[] {
  const isTouched = ({ from, to }: AgentEdit) => from <= changedTo && to >= changedFrom;
  const touched = edits.filter(isTouched);
  const start = Math.min(changedFrom, ...touched.map(({ from }) => from));
  const end = Math.max(changedTo, ...touched.map(({ to }) => to));
  let before = '';
  let position = start;
  for (const edit of touched) {
    before += text.sliceString(position, edit.from) + edit.before;
    position = edit.to;
  }
  before += text.sliceString(position, end);
  const others = edits.filter((edit) => !isTouched(edit)).map((edit) => ({ ...edit, from: change.mapPos(edit.from), to: change.mapPos(edit.to) }));
  return [...others, { from: change.mapPos(start, -1), to: change.mapPos(end, 1), before }].sort((one, other) => one.from - other.from);
}

/**
 * Keeps what agents changed in a note since it was saved, so all of it can be undone at once. What the user types
 * stays where it is, and where the user changed the agent's own words, those are the user's from then on.
 */
export function createAgentEdits(initial: AgentEdit[] = []) {
  /** In order, and never next to each other. */
  let edits = initial;
  let isPartlyChanged = false;

  function followAgent(text: Text, changes: ChangeSet) {
    const parts: { from: number; to: number; insert: Text }[] = [];
    changes.iterChanges((from, to, _newFrom, _newTo, insert) => parts.push({ from, to, insert }));
    let current = text;
    // One at a time and the last first, so none moves the ones still to come.
    for (const part of parts.reverse()) {
      const change = ChangeSet.of(part, current.length);
      edits = addEdit(edits, current, change, part.from, part.to);
      current = change.apply(current);
    }
    edits = edits.filter(({ from, to, before }) => current.sliceString(from, to) !== before);
  }

  function followOthers(text: Text, changes: ChangeSet) {
    const next = changes.apply(text);
    edits = edits.flatMap(({ from, to, before }) => {
      const outer = { from: changes.mapPos(from, -1), to: changes.mapPos(to, 1) };
      // Someone undid it.
      if (next.sliceString(outer.from, outer.to) === before) return [];
      let isInside = false;
      changes.iterChangedRanges((changedFrom, changedTo) => { isInside ||= changedFrom < to && changedTo > from; });
      if (isInside) {
        isPartlyChanged = true;
        return [];
      }
      // Text at its edge is not the agent's. Where the agent only deleted, both edges are one place.
      return [from === to ? { from: outer.from, to: outer.from, before } : { from: changes.mapPos(from, 1), to: changes.mapPos(to, -1), before }];
    });
  }

  return {
    get edits(): readonly AgentEdit[] {
      return edits;
    },

    /** Whether some of what agents wrote can no longer be undone, as the user changed it since. */
    get isPartlyChanged() {
      return isPartlyChanged;
    },

    /** Call with each change to the note, and the text it was made in. */
    follow(text: Text, changes: ChangeSet, origin: string) {
      if (origin === AGENT) followAgent(text, changes);
      else followOthers(text, changes);
    },

    /** What takes all of it back. */
    undo: (): ChangeSpec => edits.map(({ from, to, before }) => ({ from, to, insert: before })),

    clear() {
      edits = [];
      isPartlyChanged = false;
    },
  };
}
