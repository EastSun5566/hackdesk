import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

const CODE_NODES = new Set(['FencedCode', 'CodeBlock', 'CodeText', 'InlineCode', 'CodeMark']);

/** Links are not completed, nor embeds shown, inside code or YAML front matter. */
export function isInCodeOrFrontMatter(state: EditorState, pos: number) {
  return isInCode(state, pos) || isInFrontMatter(state, pos);
}

function isInCode(state: EditorState, pos: number, nodes = CODE_NODES) {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (nodes.has(node.name)) return true;
  }
  return false;
}

const CODE_BLOCK_NODES = new Set(['FencedCode', 'CodeBlock']);

/** Inside a code block; inline code does not count. */
export function isInCodeBlock(state: EditorState, pos: number) {
  return isInCode(state, pos, CODE_BLOCK_NODES);
}

export function isInFrontMatter(state: EditorState, pos: number) {
  if (!state.doc.line(1).text.startsWith('---')) return false;
  for (let number = 2; number <= state.doc.lines; number += 1) {
    const line = state.doc.line(number);
    if (/^(?:---|\.\.\.)\s*$/.test(line.text)) return pos <= line.to;
  }
  return false;
}
