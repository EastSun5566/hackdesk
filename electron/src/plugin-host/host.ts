import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import type { FromPluginHost, FromPluginThread, ToPluginHost, ToPluginThread } from '../shared/plugin-host';

/** How often a thread has to answer. One that is in an endless loop can't. */
const PING_EVERY_MS = 10_000;
const MAX_MISSED_PINGS = 3;

/** The process that runs the background of the user's plugins, each in a thread, so that one can't stop another. */
const main = process.parentPort;
const send = (message: FromPluginHost) => main.postMessage(message);
// As text, because a thread can't load a file from inside the packaged app.
const threadCode = readFileSync(join(__dirname, 'plugin-thread.cjs'), 'utf8');

type Thread = { worker: Worker; missedPings: number; /** Why it is being ended. */ reason: string | null };
const threads = new Map<number, Thread>();
const post = (worker: Worker, message: ToPluginThread) => worker.postMessage(message);

function start(key: number, workerData: Extract<ToPluginHost, { start: unknown }>['start']) {
  const worker = new Worker(threadCode, { eval: true, name: workerData.id, workerData });
  const thread: Thread = { worker, missedPings: 0, reason: `${workerData.id} ended itself.` };
  threads.set(key, thread);
  worker.on('message', (message: FromPluginThread) => {
    if (message.type === 'pong') thread.missedPings = 0;
    else send({ key, message });
  });
  worker.on('error', (error) => { thread.reason = error.message; });
  worker.on('exit', () => {
    threads.delete(key);
    send({ key, ended: thread.reason });
  });
}

function end(thread: Thread, reason: string | null) {
  thread.reason = reason;
  void thread.worker.terminate();
}

main.on('message', ({ data }: { data: ToPluginHost }) => {
  if ('start' in data) {
    start(data.key, data.start);
    return;
  }
  const thread = threads.get(data.key);
  if (!thread) return;
  if ('end' in data) end(thread, null);
  else post(thread.worker, data.message);
});

// It counts answers, not time, so that a computer that was asleep ends nothing.
setInterval(() => {
  for (const thread of threads.values()) {
    if (thread.missedPings === MAX_MISSED_PINGS) {
      end(thread, 'It stopped answering.');
      continue;
    }
    thread.missedPings += 1;
    post(thread.worker, { type: 'ping' });
  }
}, PING_EVERY_MS);
