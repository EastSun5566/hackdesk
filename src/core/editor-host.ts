import type { ComponentType } from 'react';
import type { ChangeSet, Extension } from '@codemirror/state';

import type { EditorLinkPlace, EditorStatusSnapshot } from '@/lib/editor-status-store';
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

/**
 * All the app gives the editor of a note; the editor asks for nothing else of the workbench. The parts
 * can change while the note is open. A part that did not change is the same object or function as before.
 */
export type EditorHost = {
  mode: EditorMode;
  /** False while the workspace's own line shows the mode. */
  showMode: boolean;
  /** The keys of Find in Note, as CodeMirror writes keys. */
  findKeys: readonly string[];
  theme: ResolvedThemeMode;
  /** Whether a note that opens takes typing at once. */
  focusOnOpen: boolean;
  /** What draws code fences and math, by language. A language that isn't here stays code. */
  fences: ReadonlyMap<string, {
    /** What the fence is shown as, such as "Mermaid". */
    title: string;
    render: (fence: Fence, element: HTMLElement) => Promise<void>;
  }>;
  /** Where to load an image from, given how the note writes it; null for one HackDesk doesn't load. */
  imageUrl: (source: string) => string | null;
  /** What HackDesk itself attaches, as the editor opens: later changes to this list do nothing. */
  extensions: Extension;
  /**
   * Connects to the note's document; `apply` gets everyone else's changes. Undo takes those back too, unless
   * `undoable` is false: what was typed in another window is undone there. `alone` is one step of its own, never one
   * with what was typed around it, such as an agent's edit. Another function means another document.
   */
  connect: (apply: (changes: ChangeSet, undoable: boolean | 'alone') => void) => DocumentConnection;
  /** Tells the app the editor is ready, until the function this returns is called. */
  register: (element: HTMLElement, editor: Editor) => () => void;
  /** Tells the app what to show in the status line; null when no editor is left. */
  reportStatus: (status: EditorStatusSnapshot | null) => void;
  /** Tells the app where the link under the pointer, or the one the cursor is in, goes; null when it is on none. */
  reportLink: (place: EditorLinkPlace, url: string | null) => void;
  /**
   * Uploads an image, for a note that can have one. HackDesk calls `insert` right away with text to put
   * at the cursor, and replaces that text in the note when the image is there, even if the editor has closed.
   */
  attachImage?: (file: File, insert: (placeholder: string) => void) => Promise<unknown>;
  openLink?: (url: string) => void;
  /** Lets the editor have keys that HackDesk's menus use. Missing on macOS, where the menus keep theirs. */
  setMenuShortcutsIgnored?: (ignored: boolean) => void;
};

/** `text` is what the note opens with; from then on the text comes and goes through `host.connect`. */
export type EditorComponent = ComponentType<{ text: string; host: EditorHost }>;
