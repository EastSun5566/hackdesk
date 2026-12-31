import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { ComponentType, RefAttributes } from 'react';

export type MarkdownFieldHandle = { focus: () => void };

export type MarkdownFieldProps = {
  /** The text, which the form that shows the field keeps. */
  value: string;
  onChange: (value: string) => void;
  /** Mod+Enter. */
  onSubmit: () => void;
  label: string;
  placeholder: string;
  disabled?: boolean;
  invalid?: boolean;
  /** The id of the element that says what is wrong. */
  describedBy?: string;
};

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
  /** A small Markdown editor for a form. It fills the height it is given. */
  MarkdownField: ComponentType<MarkdownFieldProps & RefAttributes<MarkdownFieldHandle>>;
};
