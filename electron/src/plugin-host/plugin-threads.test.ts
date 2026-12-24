import { expect, it, vi } from 'vitest';

import type { FromPluginHost, ToPluginHost } from '../shared/plugin-host';
import { createPluginThreads } from './plugin-threads';

/** Answers pings like a plugin's thread, and does what its commands say. */
const CODE = `
  const { parentPort, workerData } = require('node:worker_threads');
  parentPort.on('message', ({ type, commandId }) => {
    if (type === 'ping') parentPort.postMessage({ type: 'pong' });
    if (commandId === 'say') parentPort.postMessage({ type: 'log', level: 'log', text: workerData.id });
    if (commandId === 'loop') for (;;) {}
    if (commandId === 'exit') process.exit(1);
    if (commandId === 'throw') throw new Error('No disk');
  });`;

it('ends a thread that stops answering or fails, says why, and leaves the others alone', async () => {
  const sent: FromPluginHost[] = [];
  const threads = createPluginThreads({ code: CODE, send: (message) => sent.push(message), pingEveryMs: 100 });
  const start = (key: number) => threads.receive({ key, start: { id: `acme.p${key}`, path: null } } as unknown as ToPluginHost);
  const run = (key: number, commandId: string) => threads.receive({ key, message: { type: 'command', request: 1, commandId, args: null } });
  const endOf = (key: number) => sent.flatMap((message) => ('ended' in message && message.key === key ? [message.ended] : []));
  for (const key of [1, 2, 3, 4, 5]) start(key);
  run(1, 'loop');
  run(2, 'exit');
  run(3, 'throw');
  threads.receive({ key: 4, end: true });
  await vi.waitFor(() => expect([1, 2, 3, 4].map(endOf)).toEqual([['It stopped answering.'], ['acme.p2 ended itself.'], ['No disk'], [null]]), 10_000);
  // One that answers goes on, however many pings later.
  await new Promise((done) => setTimeout(done, 600));
  run(5, 'say');
  await vi.waitFor(() => expect(sent).toContainEqual({ key: 5, message: { type: 'log', level: 'log', text: 'acme.p5' } }));
  expect(endOf(5)).toEqual([]);
  expect(sent.filter((message) => 'message' in message && message.message.type === 'pong')).toEqual([]);
  threads.receive({ key: 5, end: true });
  await vi.waitFor(() => expect(endOf(5)).toEqual([null]));
});

it('gives a thread its own PATH and the rest of the environment', async () => {
  const sent: FromPluginHost[] = [];
  const code = `require('node:worker_threads').parentPort.postMessage({ type: 'log', level: 'log', text: process.env.PATH + ' ' + process.env.HACKDESK_TEST });`;
  const threads = createPluginThreads({ code, send: (message) => sent.push(message) });
  vi.stubEnv('PATH', '/usr/bin');
  vi.stubEnv('HACKDESK_TEST', 'kept');
  try {
    for (const [key, path] of [[1, null], [2, '/opt/bin:/usr/bin']] as const) threads.receive({ key, start: { id: `acme.p${key}`, path } } as unknown as ToPluginHost);
    const textOf = (key: number) => sent.flatMap((sentOne) => (sentOne.key === key && 'message' in sentOne && sentOne.message.type === 'log' ? [sentOne.message.text] : []));
    await vi.waitFor(() => expect([textOf(1), textOf(2)]).toEqual([['/usr/bin kept'], ['/opt/bin:/usr/bin kept']]), 10_000);
  } finally {
    vi.unstubAllEnvs();
  }
});
