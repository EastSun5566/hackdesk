import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

type Tree = ReturnType<typeof syntaxTree>;
type TreeNode = ReturnType<Tree['resolveInner']>;

const blockContainerNames = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem']);

/** A reference label as CommonMark matches it: case-insensitive, with runs of whitespace as one space. */
function normalizeReferenceLabel(label: string) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The label a link without a destination looks up: `label` in `[text][label]`, `text` in `[text][]` and `[text]`. */
export function getReferenceLabel(state: EditorState, link: TreeNode): string {
  const label = link.getChild('LinkLabel');
  const marks = link.getChildren('LinkMark');
  let text = label && label.to - label.from > 2 ? state.sliceDoc(label.from + 1, label.to - 1) : '';
  if (!text && marks.length >= 2) text = state.sliceDoc(marks[0]!.to, marks[1]!.from);
  return normalizeReferenceLabel(text);
}

const definitionsByTree = new WeakMap<Tree, ReadonlyMap<string, string>>();

/** The whole note's tree, as definitions are often at its end; what there is of it when it takes too long. */
function wholeTree(state: EditorState) {
  return ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
}

/**
 * Every `[label]: url` definition's URL by its label; the first of a label counts. Definitions live in
 * block containers, never inside paragraphs.
 */
export function getReferenceDefinitions(state: EditorState, tree: Tree = wholeTree(state)): ReadonlyMap<string, string> {
  const cached = definitionsByTree.get(tree);
  if (cached) return cached;
  const definitions = new Map<string, string>();
  tree.iterate({
    enter(node) {
      if (node.name === 'LinkReference') {
        const label = node.node.getChild('LinkLabel');
        const url = node.node.getChild('URL');
        const key = label ? normalizeReferenceLabel(state.sliceDoc(label.from + 1, label.to - 1)) : '';
        if (key && !definitions.has(key)) definitions.set(key, url ? state.sliceDoc(url.from, url.to) : '');
        return false;
      }
      return blockContainerNames.has(node.name);
    },
  });
  definitionsByTree.set(tree, definitions);
  return definitions;
}
