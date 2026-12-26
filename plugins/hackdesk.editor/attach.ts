/**
 * What code outside the editor may use of it. It attaches as a CodeMirror extension, given to
 * `MarkdownEditor` as `extensions`; the editor knows nothing about what attaches.
 */
export { noteLinksHost, type NoteLinkCandidate } from './hackmd-completions/host';
export { isInCodeOrFrontMatter } from './text-context';
