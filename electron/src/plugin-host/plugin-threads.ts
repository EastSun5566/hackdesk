import { Worker } from 'node:worker_threads';

import type { FromPluginHost, FromPluginThread, ToPluginHost } from '../shared/plugin-host';

/** How often a thread has to answer. One that is in an endless loop can't. */
const PING_EVERY_MS = 10_000;
const MAX_MISSED_PINGS = 3;

type Thread = { worker: Worker; /** Whether its code runs yet. */ isRunning: boolean; missedPings: number; /** Why it is being ended. */ reason: string | null };

/** Runs plugins, each in a thread with `code`, so that one can't stop another. */
export function createPluginThreads({ code, send, pingEveryMs = PING_EVERY_MS }: {
  code: string;
  send: (message: FromPluginHost) => void;
  pingEveryMs?: number;
}) {
  const threads = new Map<number, Thread>();

  function start(key: number, workerData: Extract<ToPluginHost, { start: unknown }>['start']) {
    const { path } = workerData;
    const worker = new Worker(code, { eval: true, name: workerData.id, workerData, env: path === null ? process.env : { ...process.env, PATH: path } });
    const thread: Thread = { worker, isRunning: false, missedPings: 0, reason: `${workerData.id} ended itself.` };
    threads.set(key, thread);
    worker.on('online', () => { thread.isRunning = true; });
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

  // It counts answers, not time, so that a computer that was asleep ends nothing.
  setInterval(() => {
    for (const thread of threads.values()) {
      // On a busy computer, starting takes a while.
      if (!thread.isRunning) continue;
      if (thread.missedPings === MAX_MISSED_PINGS) {
        end(thread, 'It stopped answering.');
        continue;
      }
      thread.missedPings += 1;
      thread.worker.postMessage({ type: 'ping' });
    }
  }, pingEveryMs).unref();

  return {
    receive(data: ToPluginHost) {
      if ('start' in data) {
        start(data.key, data.start);
        return;
      }
      const thread = threads.get(data.key);
      if (!thread) return;
      if ('end' in data) end(thread, null);
      else thread.worker.postMessage(data.message);
    },
  };
}
