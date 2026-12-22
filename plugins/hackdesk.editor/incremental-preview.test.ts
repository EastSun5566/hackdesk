import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, type DecorationSet } from '@codemirror/view';
import { describe, expect, it } from 'vitest';

import { hackmdPanelSpacing } from './block-spacing';
import { getCodeFences } from './code-fences';
import { testFenceRenderers } from './fence-renderers.test-utils';
import { hackmdTables } from './hackmd-tables';
import { getOrderedListMarkerPreviews } from './list-markers';
import { expectSameAsFresh, runRandomEdits } from './random-edits.test-utils';
import { hackmdRichPreviewWidgets } from './rich-preview-widgets';

// The preview fields reuse earlier work when a transaction allows it (selection-only changes).
// Whatever they reuse, the result must equal building from scratch.
const extensions: Extension = [
  markdown({ base: markdownLanguage }),
  hackmdRichPreviewWidgets(testFenceRenderers),
  hackmdTables(),
  hackmdPanelSpacing(),
];

const seedDocument = [
  '# Title :smile: and $x^2$',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  'after table',
  '',
  '$$',
  'E = mc^2',
  '$$',
  '',
  '```mermaid',
  'graph TD; A-->B',
  '```',
  '> quote <i class="fa fa-star"></i>',
  '',
  '1. one',
  '2. two',
  '   - nested $y$',
  '',
  '{%hackmd abc %}',
  '```csvpreview',
  'a,b',
  '```',
  'Last line with $$z$$ display.',
].join('\n');

describe('incremental preview updates', () => {
  it.each([1, 2, 3, 4, 5, 101, 106, 110])('match a fresh build after random edits and cursor moves (seed %i)', (seed) => {
    runRandomEdits({ seed, doc: seedDocument, extensions });
  });

  it('extends a table widget when a row is typed right below it', () => {
    const doc = '| a | b |\n| - | - |\n| 1 | 2 |\n\npara';
    let state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions });
    const below = doc.indexOf('\n\n') + 1;
    state = state.update({ selection: { anchor: below } }).state;
    state = state.update({ changes: { from: below, insert: 'x' }, selection: { anchor: below + 1 }, userEvent: 'input.type' }).state;
    expectSameAsFresh(state, extensions, 'typed below the table');
  });
});

describe('rich preview widgets', () => {
  const doc = ['Hi :smile: and $x$', '', '$$', 'E = mc^2', '$$', '', '```mermaid', 'A-->B', '```', 'end'].join('\n');
  const widgetLines = (state: EditorState) => {
    const lines: number[] = [];
    const set = state.facet(EditorView.decorations).find((value): value is DecorationSet => typeof value !== 'function')!;
    set.between(0, state.doc.length, (from) => { lines.push(state.doc.lineAt(from).number); });
    return lines;
  };

  it('opens only the widgets on the cursor lines, and closes them when it leaves', () => {
    let state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdown({ base: markdownLanguage }), hackmdRichPreviewWidgets(testFenceRenderers)] });
    expect(widgetLines(state)).toEqual([1, 1, 3, 7]);
    state = state.update({ selection: { anchor: 1 } }).state;
    expect(widgetLines(state)).toEqual([3, 7]);
    state = state.update({ selection: { anchor: state.doc.line(4).from } }).state;
    expect(widgetLines(state)).toEqual([1, 1, 7]);
    state = state.update({ selection: { anchor: state.doc.line(5).to, head: state.doc.line(8).from } }).state;
    expect(widgetLines(state)).toEqual([1, 1]);
    state = state.update({ selection: { anchor: doc.length } }).state;
    expect(widgetLines(state)).toEqual([1, 1, 3, 7]);
  });
});

describe('whole-document scans', () => {
  it('find fences inside lists and quotes, and ordered markers at their line offsets', () => {
    const doc = ['para `code`', '- item', '  ```js', '  x', '  ```', '> ```py', '> y', '> ```', '1. a', '2. b'].join('\n');
    const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] });
    expect([...getCodeFences(state, syntaxTree(state)).keys()]).toEqual([3, 6]);
    expect([...getOrderedListMarkerPreviews(state).values()].map((marker) => [marker.lineNumber, marker.from, marker.display]))
      .toEqual([[9, state.doc.line(9).from, '1.'], [10, state.doc.line(10).from, '2.']]);
  });
});
