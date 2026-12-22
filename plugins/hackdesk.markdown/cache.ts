const MAX_ENTRIES = 128;

/** Keeps what was used last, so an edit elsewhere in a note doesn't draw its math and diagrams again. */
export function createCache<T>() {
  const entries = new Map<string, T>();
  return {
    get(key: string) {
      const value = entries.get(key);
      if (value !== undefined) {
        entries.delete(key);
        entries.set(key, value);
      }
      return value;
    },
    set(key: string, value: T) {
      entries.set(key, value);
      while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    },
    delete(key: string) {
      entries.delete(key);
    },
  };
}
