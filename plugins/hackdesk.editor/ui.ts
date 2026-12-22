import { definePlugin } from '@hackdesk/plugin';

import type { EditorApi } from './api';
import { addExtension } from './added-extensions';
import { MarkdownEditor } from './MarkdownEditor';

export default definePlugin((hd): EditorApi => {
  hd.proposed.editors.register('hackdesk.editor.markdown', MarkdownEditor);
  return { addExtension };
});
