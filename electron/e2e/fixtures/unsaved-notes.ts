import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

type KeptNote = { scopeKey: string; draftKey: string; text: string; details: { title: string; baseTitle?: string; baseContent?: string; baseRevision?: unknown } };

export const unsavedNotesFolder = (home: string) => join(home, 'user-data', 'unsaved-notes');

/** The unsaved notes on disk, as they would be after a crash. Pass it to `expect.poll`. */
export async function readUnsavedNotes(home: string): Promise<KeptNote[]> {
  const folder = unsavedNotesFolder(home);
  const names = await readdir(folder).catch(() => []);
  const notes = await Promise.all(names.filter((name) => name.endsWith('.json')).map(async (name) => {
    // Saving a note removes its file, which can happen after it was listed.
    const content = await readFile(join(folder, name), 'utf8').catch(() => null);
    if (content === null) return [];
    const { key, text, details } = JSON.parse(content) as { key: string; text: string; details: KeptNote['details'] };
    const [scopeKey, draftKey] = JSON.parse(key) as [string, string];
    return [{ scopeKey, draftKey, text, details }];
  }));
  return notes.flat();
}

export const readUnsavedTexts = async (home: string) => (await readUnsavedNotes(home)).map(({ text }) => text).sort();
