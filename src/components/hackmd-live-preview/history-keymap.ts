import { historyKeymap, redo } from '@codemirror/commands';
import type { KeyBinding } from '@codemirror/view';

/**
 * CodeMirror's undo and redo keys, with Ctrl+Shift+Z as redo on Windows too. CodeMirror redoes
 * with Ctrl+Y there and binds Ctrl+Shift+Z only on Linux, but HackDesk reserves Mod+Shift+Z as redo
 * on every platform, as Chromium's own text fields treat it.
 */
export const editorHistoryKeymap: readonly KeyBinding[] = [
  ...historyKeymap,
  { key: 'Mod-Shift-z', run: redo, preventDefault: true },
];
