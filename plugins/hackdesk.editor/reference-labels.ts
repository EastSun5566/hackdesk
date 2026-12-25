import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

type Tree = ReturnType<typeof syntaxTree>;

const blockContainerNames = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem']);

/** A reference label as CommonMark matches it: case-insensitive, with runs of whitespace as one space. */
export function normalizeReferenceLabel(label: string) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

const labelsByTree = new WeakMap<Tree, ReadonlySet<string>>();

/** The labels of every `[label]: url` definition, which live in block containers, never inside paragraphs. */
export function getReferenceLabels(state: EditorState, tree: Tree = syntaxTree(state)): ReadonlySet<string> {
  const cached = labelsByTree.get(tree);
  if (cached) return cached;
  const labels = new Set<string>();
  tree.iterate({
    enter(node) {
      if (node.name === 'LinkReference') {
        const label = node.node.getChild('LinkLabel');
        if (label) labels.add(normalizeReferenceLabel(state.sliceDoc(label.from + 1, label.to - 1)));
        return false;
      }
      return blockContainerNames.has(node.name);
    },
  });
  labelsByTree.set(tree, labels);
  return labels;
}
