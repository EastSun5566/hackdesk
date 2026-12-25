import { definePlugin } from '@hackdesk/plugin/main/proposed';

import { createHackmdNotes } from './notes';
import { createHackmdProvider } from './provider';

/** The notes on HackMD of the account that is signed in. HackDesk signs in, and adds the token to each request. */
export default definePlugin((hd) => {
  const { hackmd: { request, cache }, providers } = hd.proposed;
  const notes = providers.registerNotes('hackmd', createHackmdProvider(createHackmdNotes(request, cache), (change) => notes.changed(change)));
});
