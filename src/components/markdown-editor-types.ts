import type { Extension } from '@codemirror/state';

import type { EditorMode } from '@/lib/settings';
import type { LocalImageContext } from '@/lib/local-image';

export type MarkdownEditorHandle = {
  focus: () => void;
  getContentDOM: () => HTMLElement | null;
  getMarkdown: () => string;
  insertText: (text: string) => void;
  openSearch: () => void;
  revealText: (query: string) => boolean;
  /** Highlights `[from, to)` if it still holds `expectedText`, else the first match of `expectedText`. */
  revealRange: (from: number, to: number, expectedText: string) => boolean;
};

export type MarkdownEditorProps = {
  /** What features outside the editor attach to it, as it opens: later changes to this list do nothing. */
  extensions?: Extension;
  localImageContext?: LocalImageContext | null;
  editorMode?: EditorMode;
  initialRevealText?: string | null;
  /**
   * Names the note, so all its editors work on one document. Without it the text is this editor's own.
   */
  documentKey?: string | null;
  value: string;
  onChange: (value: string) => void;
  /**
   * Called after `placeholder` is inserted at the cursor. The owner uploads the
   * file and replaces the placeholder in the originating note's content.
   */
  onAttachImage?: (file: File, placeholder: string) => Promise<unknown>;
  onOpenLink?: (url: string) => void;
};
