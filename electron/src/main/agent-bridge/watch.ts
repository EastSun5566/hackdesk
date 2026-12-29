import { setTimeout as delay } from 'node:timers/promises';

/** How often a window that an agent follows is looked at. Typing gives a line for each look, not for each key. */
const LOOK_EVERY_MS = 1_000;

/**
 * Follows what `look` gives: first all of it, then only the parts that changed, each time as a line of JSON. `look` gives
 * null when it can't tell now. It ends when `signal` does.
 */
export async function watchChanges(look: () => Promise<Record<string, unknown> | null>, write: (line: string) => Promise<void>, signal: AbortSignal) {
  const told = new Map<string, string>();
  while (!signal.aborted) {
    const now = await look();
    const changed = Object.entries(now ?? {}).filter(([name, value]) => told.get(name) !== JSON.stringify(value));
    if (changed.length > 0) {
      for (const [name, value] of changed) told.set(name, JSON.stringify(value));
      // One that reads slowly gets fewer lines, not old ones.
      await write(`${JSON.stringify(Object.fromEntries(changed))}\n`);
    }
    await delay(LOOK_EVERY_MS, undefined, { signal }).catch(() => undefined);
  }
}
