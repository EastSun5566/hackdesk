import { parentPort, workerData } from 'node:worker_threads';

import type { FromPluginThread, PluginThreadData, ToPluginThread } from '../shared/plugin-host';
import { createPluginThread } from './plugin-thread';

/** The thread of one plugin's `main.ts`. */
const port = parentPort!;
const plugin = createPluginThread(workerData as PluginThreadData, {
  send: (message: FromPluginThread) => port.postMessage(message),
  importCode: (url) => import(url),
});
// An error nobody caught ends nothing, as in a window.
process.on('uncaughtException', plugin.logError);
process.on('unhandledRejection', plugin.logError);
Object.assign(globalThis, plugin.globals);
port.on('message', (message: ToPluginThread) => { void plugin.receive(message); });
void plugin.start();
