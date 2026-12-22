import type { Extension } from '@codemirror/state';

/** What `hd.plugins.get<EditorApi>('hackdesk.editor')` gives a plugin that has `hackdesk.editor` in `requires`. */
export type EditorApi = {
  /**
   * Adds a CodeMirror extension to every note's editor, also to those already open. Returns a function
   * that takes it out again. The editor's own keys and those of its mode come first.
   */
  addExtension: (extension: Extension) => () => void;
};
