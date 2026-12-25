import type { RepositoryValue } from '../../../../src/lib/electron-api';
import type { HackmdDurableFallback } from '../note-index/hackmd-offline-cache';

/**
 * Fallback values for offline reads. Every invalidation starts a new
 * generation, and a response is cached only if no invalidation happened while
 * it was in flight, so a late response cannot restore stale data. An optional
 * durable layer keeps the values across restarts.
 */
export function createHackmdCache() {
  const entries = new Map<string, unknown>();
  let generation = 0;
  let durable: HackmdDurableFallback | null = null;
  // The newest note version seen per key. It outlives invalidation, which empties `entries` around
  // every write, so an overlapping write's older response cannot replace (or erase) a newer one.
  const newest = new Map<string, { at: number; data: unknown }>();
  const changedAt = (data: unknown) => {
    const value = (data as { updatedAtMillis?: unknown } | null)?.updatedAtMillis;
    return typeof value === 'number' ? value : null;
  };
  /** Caches `data` unless a newer version of the note was seen; then the newer one stays, or comes back. */
  const keepNewest = (cacheKey: string, data: unknown) => {
    const at = changedAt(data);
    const known = newest.get(cacheKey);
    const kept = at !== null && known && at < known.at ? known.data : data;
    if (kept === data && at !== null) newest.set(cacheKey, { at, data });
    entries.set(cacheKey, kept);
    durable?.write(cacheKey, kept);
  };

  return {
    /** Keeps the values on disk too; null keeps them in memory only. */
    setDurable(next: HackmdDurableFallback | null) {
      durable = next;
    },
    load<T>(cacheKey: string, promise: Promise<T>): Promise<RepositoryValue<T>> {
      const startedGeneration = generation;
      return promise
        .then((data) => {
          // Overlapping reads of one note can answer out of order too.
          if (startedGeneration === generation) keepNewest(cacheKey, data);
          return { source: 'remote' as const, data };
        })
        .catch((error) => {
          if (error?.name === 'AbortError') throw error;
          const cached = (entries.get(cacheKey) ?? durable?.read(cacheKey)) as T | undefined;
          const message = error instanceof Error ? error.message : 'Something went wrong while talking to HackMD.';

          if (cached !== undefined) {
            return { source: 'error' as const, error: message, data: cached };
          }

          return { source: 'error' as const, error: message };
        });
    },
    /** Records a value read or written outside `load`, such as a saved note, unless a newer one was. */
    remember(cacheKey: string, data: unknown) {
      keepNewest(cacheKey, data);
    },
    invalidate(matches: (key: string) => boolean) {
      generation += 1;
      for (const key of entries.keys()) {
        if (matches(key)) entries.delete(key);
      }
      durable?.invalidate(matches);
    },
    clear() {
      generation += 1;
      entries.clear();
      newest.clear();
      durable?.clear();
    },
  };
}

export type HackmdCache = ReturnType<typeof createHackmdCache>;
