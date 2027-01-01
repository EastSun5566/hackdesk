import { definePlugin } from '@hackdesk/plugin/proposed';

import type { EditorApi } from '../hackdesk.editor/api';
import { QuickHack } from './QuickHack';
import { openUnsentText } from './unsent-text';

export default definePlugin((hd) => {
  const { MarkdownField } = hd.plugins.get<EditorApi>('hackdesk.editor');
  const unsentText = openUnsentText(hd.storage);
  hd.proposed.popups.register('hackdesk.quick-hack.popup', (props) => (
    <QuickHack hd={hd} unsentText={unsentText} MarkdownField={MarkdownField} {...props} />
  ));
});
