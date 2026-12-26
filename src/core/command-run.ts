import type { CommandRun, CommandRunOptions } from './plugin-api';

/** What a command's handler gets of whoever ran it. */
export const toCommandRun = ({ signal, onProgress }: CommandRunOptions = {}): CommandRun => ({
  signal: signal ?? new AbortController().signal,
  progress: (value) => { onProgress?.(value); },
});

/** Stops waiting for `work`, and reporting, as soon as the signal says so: a command may take its time to end. */
export async function followRun<T>(work: (options: CommandRunOptions) => Promise<T>, { signal, onProgress }: CommandRunOptions = {}): Promise<T> {
  if (!signal) return work({ onProgress });
  signal.throwIfAborted();
  let abort!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => { abort = () => reject(signal.reason); });
  signal.addEventListener('abort', abort);
  try {
    return await Promise.race([
      aborted,
      work({ signal, onProgress: (value) => { if (!signal.aborted) onProgress?.(value); } }),
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
