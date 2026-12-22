/** The part of a note that is selected; an empty selection has `from === to`. */
export type EditorSelection = { from: number; to: number; text: string };

/** What the app asks of an editor on screen, whatever the editor is made with. */
export type Editor = {
  getText: () => string;
  getSelection: () => EditorSelection;
  /** Turns `before` into `after` in one edit, undone like typing; false when the editor shows other text. */
  replaceText: (before: string, after: string) => boolean;
  /** The letters it uses with ⌘ (Ctrl on Windows and Linux), such as `b` for bold; null when it may use any. */
  shortcutLetters: (platform: string) => ReadonlySet<string> | null;
  focus: () => void;
  /** Puts `text` in place of the selection, and the cursor after it. */
  insertText: (text: string) => void;
  /** Opens its own search. */
  openSearch: () => void;
  /** Scrolls to the first place with this text and marks it for a moment; false when there is none. */
  revealText: (query: string) => boolean;
  /** Marks `[from, to)` if it still holds `expectedText`, else the first match of `expectedText`. */
  revealRange: (from: number, to: number, expectedText: string) => boolean;
};

/** Marks an editor's element while the editor is registered. */
export const EDITOR_SELECTOR = '[data-hackdesk-editor]';

const editors = new WeakMap<Element, Editor>();

/**
 * Tells the app about the editor in `element`, until the function this returns is called. The element that
 * takes typing also needs `data-hackdesk-focus-target="true"`, so commands can give it the focus.
 */
export function registerEditor(element: HTMLElement, editor: Editor) {
  editors.set(element, editor);
  element.dataset.hackdeskEditor = '';
  return () => {
    editors.delete(element);
    delete element.dataset.hackdeskEditor;
  };
}

/** The editor `element` is in, or null. */
export function editorAt(element: Element | null): Editor | null {
  const root = element?.closest(EDITOR_SELECTOR);
  return (root && editors.get(root)) ?? null;
}
