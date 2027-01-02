import { EditorView } from '@codemirror/view';
import { definePlugin, type EditorComponent } from '@hackdesk/plugin/proposed';
import { createElement, lazy } from 'react';

import type { EditorApi } from './api';
import { addExtension } from './added-extensions';
import { MarkdownField } from './MarkdownField';

// Loaded with the first note, so that a popup that has only the field never parses it.
const LazyEditor = lazy(async () => ({ default: (await import('./MarkdownEditor')).MarkdownEditor }));
const MarkdownEditor: EditorComponent = (props) => createElement(LazyEditor, props);

export default definePlugin((hd) => {
  hd.proposed.editors.register('hackdesk.editor.markdown', MarkdownEditor);
  return (user): EditorApi => ({
    addExtension(extension) {
      const takeOut = addExtension(extension);
      user.onStop(takeOut);
      return takeOut;
    },
    focusedView() {
      const content = document.activeElement?.closest<HTMLElement>('.cm-content');
      const view = content && EditorView.findFromDOM(content);
      if (!view) throw new Error('Put the cursor in a note first.');
      return view;
    },
    MarkdownField,
  });
});
