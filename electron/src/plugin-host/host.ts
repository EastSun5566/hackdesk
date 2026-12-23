import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ToPluginHost } from '../shared/plugin-host';
import { createPluginThreads } from './plugin-threads';

/** The process that runs the background of the user's plugins. */
const main = process.parentPort;
const threads = createPluginThreads({
  // As text, because a thread can't load a file from inside the packaged app.
  code: readFileSync(join(__dirname, 'plugin-thread.cjs'), 'utf8'),
  send: (message) => main.postMessage(message),
});
main.on('message', ({ data }: { data: ToPluginHost }) => threads.receive(data));
