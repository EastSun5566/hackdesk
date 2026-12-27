import { EditorView } from '@codemirror/view';
import { definePlugin } from '@hackdesk/plugin/proposed';

import type { EditorApi } from './api';
import { addExtension } from './added-extensions';
import { MarkdownEditor } from './MarkdownEditor';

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
  });
});
