import { rename } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Errors Windows gives while another process has the target open. */
const BUSY_CODES = new Set(['EACCES', 'EBUSY', 'EPERM']);
const GIVE_UP_AFTER_MS = 5_000;
const MAX_DELAY_MS = 100;

type RenameOverOptions = {
  platform?: NodeJS.Platform;
  rename?: (from: string, to: string) => Promise<void>;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
};

/**
 * Renames a finished temporary file over its target. On Windows the rename fails while another
 * process has the target open, such as a second HackDesk reading settings as it starts, a virus
 * scanner or a sync client, and works once that process lets go. There it is retried for a few
 * seconds, as graceful-fs does.
 */
export async function renameOver(from: string, to: string, options: RenameOverOptions = {}) {
  const {
    platform = process.platform,
    rename: renameFile = rename,
    sleep = delay,
    now = Date.now,
  } = options;
  const started = now();
  for (let wait = 10; ; wait = Math.min(wait + 10, MAX_DELAY_MS)) {
    try {
      await renameFile(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (platform !== 'win32' || !code || !BUSY_CODES.has(code) || now() - started >= GIVE_UP_AFTER_MS) throw error;
      await sleep(wait);
    }
  }
}
