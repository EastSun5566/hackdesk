import { definePlugin } from '@hackdesk/plugin';

import { SlidesView } from './SlidesView';

/** A note as slides, in its tab. Present, which plays them in a window of their own, is still HackDesk's. */
export default definePlugin((hd) => {
  hd.views.register('hackdesk.slides.view', SlidesView);
});
