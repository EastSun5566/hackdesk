import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { watchChanges } from './watch';

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number, _value: unknown, { signal }: { signal: AbortSignal }) => new Promise<void>((done) => {
    setTimeout(done, ms);
    signal.addEventListener('abort', () => done());
  }),
}));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('gives everything first, and then only what changed', async () => {
  let now: Record<string, unknown> | null = { note: { title: 'Plan' }, selection: null };
  const lines: unknown[] = [];
  const stop = new AbortController();
  const watching = watchChanges(async () => now, async (line) => { lines.push(JSON.parse(line)); }, stop.signal);
  const look = (next: typeof now) => { now = next; return vi.advanceTimersByTimeAsync(1_000); };
  await look(now);
  await look({ note: { title: 'Plan' }, selection: null });
  await look({ note: { title: 'Plan' }, selection: { line: 3 } });
  // It can't tell for a moment.
  await look(null);
  await look({ note: { title: 'Plan' }, selection: null });
  expect(lines).toEqual([{ note: { title: 'Plan' }, selection: null }, { selection: { line: 3 } }, { selection: null }]);
  stop.abort();
  await watching;
  await look({ note: null });
  expect(lines).toHaveLength(3);
});

it('waits for a line to be read before it looks again', async () => {
  let read!: () => void;
  const look = vi.fn(async () => ({ at: look.mock.calls.length }));
  const stop = new AbortController();
  void watchChanges(look, () => new Promise((done) => { read = done; }), stop.signal);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(look).toHaveBeenCalledOnce();
  read();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(look).toHaveBeenCalledTimes(2);
  stop.abort();
});
