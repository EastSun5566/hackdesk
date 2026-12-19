import { history } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { afterEach, expect, it } from 'vitest';

import { editorHistoryKeymap } from './history-keymap';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

function press(view: EditorView, key: string, init: KeyboardEventInit = {}) {
  // CodeMirror reads the letter of a shifted key from its key code.
  const keyCode = key.toUpperCase().charCodeAt(0);
  return runScopeHandlers(view, new KeyboardEvent('keydown', { key, keyCode, ...init }), 'editor');
}

// jsdom is neither macOS nor Linux to CodeMirror, so its keys resolve as on Windows.
it('redoes with Ctrl+Shift+Z where CodeMirror only binds Ctrl+Y', () => {
  const view = new EditorView({ state: EditorState.create({ doc: 'a', extensions: [history(), keymap.of(editorHistoryKeymap)] }) });
  views.push(view);
  view.dispatch({ changes: { from: 1, insert: 'b' } });

  expect(press(view, 'z', { ctrlKey: true })).toBe(true);
  expect(view.state.doc.toString()).toBe('a');
  expect(press(view, 'Z', { ctrlKey: true, shiftKey: true })).toBe(true);
  expect(view.state.doc.toString()).toBe('ab');

  press(view, 'z', { ctrlKey: true });
  expect(press(view, 'y', { ctrlKey: true })).toBe(true);
  expect(view.state.doc.toString()).toBe('ab');
});
