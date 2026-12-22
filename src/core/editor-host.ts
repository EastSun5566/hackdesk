import type { ComponentType } from 'react';
import type { ChangeSet, Extension } from '@codemirror/state';

import type { LocalImageContext } from '@/lib/local-image';
import type { EditorMode } from '@/lib/settings';
import type { ResolvedThemeMode } from '@/lib/themes';

import type { Editor } from './editors';
import type { Fence } from './plugin-api';

/**
 * A note's document for a view that keeps its own copy of the text, such as an editor. Changes go both
 * ways as changes, so nobody waits and cursors stay in place (RFC 0001, Documents).
 */
export type DocumentConnection = {
  /** The text both sides start from. */
  text: string;
  /** Call with each edit the view has just made to its own text. */
  edit: (changes: ChangeSet) => void;
  close: () => void;
};

/** All the app gives the editor of a note. The editor asks for nothing else of the workbench. */
export type EditorHost = {
  mode: EditorMode;
  /** False while the workspace's own line shows the mode. */
  showMode: boolean;
  /** The keys of Find in Note, as CodeMirror writes keys. */
  findKeys: readonly string[];
  theme: ResolvedThemeMode;
  /** Whether a note that opens takes typing at once. */
  focusOnOpen: boolean;
  /** Where the images of a Local Vault note are. */
  images: LocalImageContext | null;
  /** What draws code fences and math. */
  fences: {
    /** The title of what a language is shown as, or null when it stays code. */
    title: (language: string) => string | null;
    render: (language: string, fence: Fence, element: HTMLElement) => Promise<void>;
  };
  /** What other features attach, as the editor opens: later changes to this list do nothing. */
  extensions: Extension;
  /** Connects to the note's document; `apply` gets everyone else's changes. A function of another note is another function. */
  connect: (apply: (changes: ChangeSet) => void) => DocumentConnection;
  /** Tells the app the editor is ready, until the function this returns is called. */
  register: (element: HTMLElement, editor: Editor) => () => void;
  /**
   * Called after `placeholder` is inserted at the cursor. The app uploads the file and replaces the
   * placeholder in the note it was in.
   */
  attachImage?: (file: File, placeholder: string) => Promise<unknown>;
  openLink?: (url: string) => void;
};

/** `text` is what the note opens with; from then on the text comes and goes through `host.connect`. */
export type EditorComponent = ComponentType<{ text: string; host: EditorHost }>;
