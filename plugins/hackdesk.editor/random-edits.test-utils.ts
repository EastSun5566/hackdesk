import { EditorState, type Extension, type TransactionSpec } from '@codemirror/state';
import { EditorView, type DecorationSet, type WidgetType } from '@codemirror/view';
import { expect } from 'vitest';

const snippets = ['x', ' ', '|', '$', ':', '\n', '`', '-', '| c | d |', '\n$$\n', ':tada:', '```\n', '1. ', '> ', '{%hackmd x %}'];

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function randomTransaction(state: EditorState, next: () => number): TransactionSpec {
  const length = state.doc.length;
  const head = state.selection.main.head;
  const pick = next();
  if (pick < 0.45) {
    const insert = snippets[Math.floor(next() * snippets.length)];
    return { changes: { from: head, insert }, selection: { anchor: head + insert.length }, userEvent: 'input.type' };
  }
  if (pick < 0.6 && head > 0) {
    return { changes: { from: head - 1, to: head }, selection: { anchor: head - 1 }, userEvent: 'delete.backward' };
  }
  if (pick < 0.7) {
    // An edit elsewhere while the cursor stays put, as a collaborator's or a command's would be.
    const at = Math.floor(next() * (length + 1));
    return { changes: { from: at, insert: snippets[Math.floor(next() * snippets.length)] } };
  }
  if (pick < 0.9) {
    return { selection: { anchor: Math.floor(next() * (length + 1)) }, userEvent: 'select' };
  }
  return { selection: { anchor: Math.floor(next() * (length + 1)), head: Math.floor(next() * (length + 1)) }, userEvent: 'select' };
}

function describeDecorations(state: EditorState) {
  const sets = state.facet(EditorView.decorations).filter((value): value is DecorationSet => typeof value !== 'function');
  return sets.map((set) => {
    const rows: Array<{ from: number; to: number; widget: WidgetType | undefined; spec: string }> = [];
    set.between(0, state.doc.length, (from, to, value) => {
      const { widget, ...spec } = value.spec as { widget?: WidgetType };
      rows.push({ from, to, widget, spec: JSON.stringify(spec) });
    });
    return rows;
  });
}

/** Whatever a field reuses of its earlier work, the result must equal building from scratch. */
export function expectSameAsFresh(state: EditorState, extensions: Extension, step: string) {
  const fresh = EditorState.create({ doc: state.doc, selection: state.selection, extensions });
  const actual = describeDecorations(state);
  const expected = describeDecorations(fresh);
  const plain = (sets: typeof actual) => sets.map((rows) => rows.map(({ from, to, widget, spec }) => ({
    from, to, spec, widget: widget?.constructor.name,
  })));
  expect(plain(actual), step).toEqual(plain(expected));
  actual.forEach((rows, setIndex) => rows.forEach((row, rowIndex) => {
    const other = expected[setIndex][rowIndex].widget;
    if (row.widget && other) expect(row.widget.eq(other), `${step}: widget at ${row.from}`).toBe(true);
  }));
}

/** Types, deletes and moves the cursor at random, checking `extensions` after each step. */
export function runRandomEdits({ seed, doc, extensions }: { seed: number; doc: string; extensions: Extension }) {
  const next = random(seed);
  let state = EditorState.create({ doc, extensions });
  for (let step = 0; step < 150; step += 1) {
    const spec = randomTransaction(state, next);
    state = state.update(spec).state;
    expectSameAsFresh(state, extensions, `seed ${seed} step ${step}: ${JSON.stringify(spec)}`);
  }
}
