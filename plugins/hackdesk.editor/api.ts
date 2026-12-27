import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

/** What `hd.plugins.get<EditorApi>('hackdesk.editor')` gives a plugin that has `hackdesk.editor` in `requires`. */
export type EditorApi = {
  /**
   * Adds a CodeMirror extension to every note's editor, also to those already open, until the plugin that
   * added it is turned off. Returns a function that takes it out before. The editor's own keys and those
   * of its mode come first.
   */
  addExtension: (extension: Extension) => () => void;
  /** The editor with the focus, which a command with `"when": "editor"` runs on. Fails when no note's editor has it. */
  focusedView: () => EditorView;
};
