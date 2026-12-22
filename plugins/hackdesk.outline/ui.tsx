import { definePlugin } from '@hackdesk/plugin';

import { OutlineView } from './OutlineView';

/** A note's headings, in its tab. */
export default definePlugin((hd) => {
  hd.views.register('hackdesk.outline.view', OutlineView);
});
