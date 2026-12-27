import type { NoteOpener } from '../../../../src/core/documents/open-notes';

/**
 * Reads notes for agents. `withoutKeeping` runs a read that keeps no copy: agents may use the HackMD notes that
 * HackDesk has a copy of, as those are the ones the user opened, so a read of theirs must not add one.
 */
export function createAgentOpener(getOpener: () => Pick<NoteOpener, 'open' | 'look'>, withoutKeeping: <T>(read: () => Promise<T>) => Promise<T>) {
  return {
    open: (uri: string) => withoutKeeping(() => getOpener().open(uri)),
    async look(uri: string) {
      const found = await getOpener().look(uri);
      return { ...found, read: () => withoutKeeping(found.read) };
    },
  };
}
