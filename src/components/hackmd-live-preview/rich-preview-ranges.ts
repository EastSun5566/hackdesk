import {
  ensureSyntaxTree,
  syntaxTree,
} from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

import { fenceRenderers, MATH_LANGUAGE, parseFenceOpening } from './fence-renderers';
import { parseImageLine } from './hfm-recognizers';

export type RichPreviewRangeKind = 'fence' | 'image' | 'math-block' | 'table';

export type RichPreviewSourceRange = {
  from: number;
  kind: RichPreviewRangeKind;
  to: number;
};

export function getRichPreviewSourceRanges(state: EditorState): RichPreviewSourceRange[] {
  const ranges: RichPreviewSourceRange[] = [];
  const fencedLineNumbers = new Set<number>();
  const renderers = state.facet(fenceRenderers);
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);

  tree.iterate({
    enter(node) {
      if (node.name !== 'FencedCode') {
        return;
      }

      const startLine = state.doc.lineAt(node.from);
      const endLine = state.doc.lineAt(Math.max(node.from, node.to - 1));
      for (let lineNumber = startLine.number; lineNumber <= endLine.number; lineNumber += 1) {
        fencedLineNumbers.add(lineNumber);
      }

      const opening = parseFenceOpening(startLine.text);
      if (opening && renderers.title(opening.language) !== null) {
        ranges.push({
          from: startLine.from,
          kind: 'fence',
          to: endLine.to,
        });
        return false;
      }
    },
  });

  if (renderers.title(MATH_LANGUAGE) !== null) addDollarMathBlockRanges(state, fencedLineNumbers, ranges);
  addTableRanges(state, ranges);
  addImageRanges(state, ranges);

  return ranges.sort((left, right) => left.from - right.from || left.to - right.to);
}

function addDollarMathBlockRanges(
  state: EditorState,
  fencedLineNumbers: ReadonlySet<number>,
  ranges: RichPreviewSourceRange[],
) {
  let openerLine: number | null = null;
  for (let lineNumber = 1; lineNumber <= state.doc.lines; lineNumber += 1) {
    if (fencedLineNumbers.has(lineNumber)) {
      openerLine = null;
      continue;
    }

    const line = state.doc.line(lineNumber);
    if (line.text.trim() !== '$$') {
      continue;
    }

    if (openerLine === null) {
      openerLine = lineNumber;
      continue;
    }

    const startLine = state.doc.line(openerLine);
    const endLine = line;
    const source = state.sliceDoc(startLine.to + 1, endLine.from - 1);
    if (source.trim().length > 0) {
      ranges.push({
        from: startLine.from,
        kind: 'math-block',
        to: endLine.to,
      });
    }

    openerLine = null;
  }
}

function addTableRanges(state: EditorState, ranges: RichPreviewSourceRange[]) {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);

  tree.iterate({
    enter(node) {
      if (node.name !== 'Table') {
        return;
      }

      const startLine = state.doc.lineAt(node.from);
      const endLine = getMarkdownTableEndLine(state, startLine.number);
      ranges.push({
        from: startLine.from,
        kind: 'table',
        to: endLine.to,
      });
      return false;
    },
  });
}

function getMarkdownTableEndLine(state: EditorState, parserEndLineNumber: number) {
  let endLine = state.doc.line(parserEndLineNumber);
  for (let lineNumber = parserEndLineNumber + 1; lineNumber <= state.doc.lines; lineNumber += 1) {
    const line = state.doc.line(lineNumber);
    if (!isMarkdownTableRow(line.text)) {
      break;
    }
    endLine = line;
  }
  return endLine;
}

function isMarkdownTableRow(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.includes('|') && trimmed.length > 0;
}

function addImageRanges(state: EditorState, ranges: RichPreviewSourceRange[]) {
  for (let lineNumber = 1; lineNumber <= state.doc.lines; lineNumber += 1) {
    const line = state.doc.line(lineNumber);
    const image = parseImageLine(line.text, line.to);
    if (!image) {
      continue;
    }

    ranges.push({
      from: line.from,
      kind: 'image',
      to: line.to,
    });
  }
}
