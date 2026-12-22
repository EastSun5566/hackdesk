import { ViewPlugin, type EditorView } from '@codemirror/view';

/**
 * What code outside the editor may use of it. It attaches as a CodeMirror extension, given to
 * `MarkdownEditor` as `extensions`; the editor knows nothing about what attaches.
 */
export { noteLinksHost, type NoteLinkCandidate } from './hackmd-completions/host';
export { isInCodeOrFrontMatter } from './text-context';

/** Finds the editor an extension is attached to, for commands that start outside the editor. */
export function trackView() {
  let current: EditorView | null = null;
  return {
    /** The open editor, or null. */
    current: () => current,
    extension: ViewPlugin.define((view) => {
      current = view;
      return {
        destroy() {
          if (current === view) current = null;
        },
      };
    }),
  };
}
