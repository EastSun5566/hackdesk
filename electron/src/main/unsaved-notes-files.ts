import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

import type { KeptNote } from '../../../src/core/documents/unsaved-notes';
import { unsavedNoteDetailsSchema, unsavedNoteIdSchema } from './ipc-validation';
import { renameOver } from '../../../src/lib/rename-over';

/** What is typed is on disk this long after it was typed, at the latest. */
const WRITE_AFTER_MS = 500;
const EXTENSION = '.json';
const TEMPORARY = '.tmp-';

const positionSchema = z.number().int().nonnegative();
const agentSchema = z.object({ edits: z.array(z.object({ from: positionSchema, to: positionSchema, before: z.string() })), opened: z.boolean() });
const fileSchema = z.object({
  version: z.literal(1), key: z.string().min(1), text: z.string(), details: unsavedNoteDetailsSchema,
  // The text matters more than what agents did to it.
  agent: agentSchema.optional().catch(undefined),
});

type UnsavedNotesFilesOptions = {
  /** Has a file for each note. */
  folder: string;
  /** What to keep of a note now, or null once nothing of it needs to be kept. */
  read: (id: string) => Omit<KeptNote, 'id'> | null;
  /** Hears which notes could not be written, whenever that changes. */
  onFailed: (ids: string[]) => void;
  log: (message: string, error?: unknown) => void;
};

/** Keeps the notes with unsaved text on disk, so that they are there after a crash. */
export function createUnsavedNotesFiles({ folder, read, onFailed, log }: UnsavedNotesFilesOptions) {
  /** The notes whose file is behind. */
  const changed = new Set<string>();
  const failed = new Set<string>();
  let timer: NodeJS.Timeout | null = null;
  let writing: Promise<void> | null = null;
  /** The note being written, and its file before that takes the place of the last one. */
  let current: { id: string; temporary: string } | null = null;
  /** Whether a note changed since the last writing began. */
  let isDue = false;
  let disposed = false;

  const pathOf = (id: string) => join(folder, `${id}${EXTENSION}`);
  const temporaryPath = (id: string) => `${pathOf(id)}${TEMPORARY}${randomUUID()}`;
  const contentOf = (note: Omit<KeptNote, 'id'>) => JSON.stringify({ version: 1, ...note });

  function schedule() {
    timer ??= setTimeout(() => { void save(); }, WRITE_AFTER_MS);
  }

  async function writeNote(id: string, note: Omit<KeptNote, 'id'>) {
    const temporary = temporaryPath(id);
    current = { id, temporary };
    try {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(temporary, contentOf(note), { mode: 0o600 });
      // dispose() wrote the note itself, with what came later.
      if (disposed) await rm(temporary, { force: true });
      else await renameOver(temporary, pathOf(id));
    } catch (error) {
      if (!disposed) await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    } finally {
      current = null;
    }
  }

  async function writeChanged() {
    const before = [...failed].join();
    const ids = [...changed];
    for (const id of ids) {
      const note = read(id);
      if (!note) {
        failed.delete(id);
        continue;
      }
      changed.delete(id);
      try {
        await writeNote(id, note);
        failed.delete(id);
      } catch (error) {
        changed.add(id);
        if (!failed.has(id) && !disposed) log('unsaved text could not be backed up', error);
        failed.add(id);
      }
      if (disposed) return;
    }
    // A text can go from one note to another, as a first draft does once HackDesk is set up. The file it was in
    // goes only when no other one is still missing.
    if (failed.size === 0) {
      for (const id of ids) {
        if (!changed.has(id) || read(id)) continue;
        try {
          await rm(pathOf(id), { force: true });
          changed.delete(id);
        } catch (error) {
          log('the backup of a saved note could not be removed', error);
        }
        if (disposed) return;
      }
    }
    if ([...failed].join() !== before) onFailed([...failed]);
  }

  function save() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (writing || disposed) return writing ?? Promise.resolve();
    isDue = false;
    writing = writeChanged().finally(() => {
      writing = null;
      if (isDue && !disposed) schedule();
    });
    return writing;
  }

  return {
    /** The notes that were kept. A file that can't be read is put aside: someone may still repair it. */
    load(): KeptNote[] {
      let names: string[];
      try {
        names = readdirSync(folder);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('the unsaved notes could not be read', error);
        return [];
      }
      return names.sort().flatMap((name) => {
        // What was being written as HackDesk ended without quitting.
        if (name.includes(TEMPORARY)) rmSync(join(folder, name), { force: true });
        const id = name.slice(0, -EXTENSION.length);
        if (!name.endsWith(EXTENSION) || !unsavedNoteIdSchema.safeParse(id).success) return [];
        try {
          const { key, text, details, agent } = fileSchema.parse(JSON.parse(readFileSync(pathOf(id), 'utf8')));
          const isInText = agent?.edits.every(({ from, to }, index) => from <= to && to <= text.length && from >= (agent.edits[index - 1]?.to ?? 0));
          return [{ id, key, text, details, ...(agent && isInText ? { agent } : {}) }];
        } catch (error) {
          log(`the unsaved note ${id} could not be read`, error);
          try {
            renameSync(pathOf(id), join(folder, `${id}.damaged`));
          } catch (renameError) {
            log(`the unsaved note ${id} could not be put aside`, renameError);
          }
          return [];
        }
      });
    },

    /** Copies every file to a folder beside this one, unless that is there already. */
    copyTo(name: string) {
      const copy = join(dirname(folder), name);
      if (existsSync(copy)) return;
      const unfinished = `${copy}${TEMPORARY}${randomUUID()}`;
      try {
        cpSync(folder, unfinished, { recursive: true });
        renameSync(unfinished, copy);
      } catch (error) {
        log('the unsaved notes could not be copied', error);
        rmSync(unfinished, { recursive: true, force: true });
      }
    },

    /** The note changed, was saved, or is no longer wanted. */
    change(id: string) {
      changed.add(id);
      isDue = true;
      if (!writing && !disposed) schedule();
    },

    /** Writes everything now. Gives false when a note could not be written. */
    async flush() {
      // One that is already running can have passed over a later change.
      await writing;
      await save();
      return failed.size === 0;
    },

    /** Writes what is not on disk yet, as HackDesk quits. */
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      const ids = new Set(changed);
      if (current) {
        ids.add(current.id);
        // An older one that is about to take its place would undo this.
        try { rmSync(current.temporary, { force: true }); } catch (error) { log('an unfinished backup could not be removed', error); }
      }
      let isComplete = true;
      const removed: string[] = [];
      for (const id of ids) {
        const note = read(id);
        if (!note) {
          removed.push(id);
          continue;
        }
        const temporary = temporaryPath(id);
        try {
          mkdirSync(folder, { recursive: true, mode: 0o700 });
          writeFileSync(temporary, contentOf(note), { mode: 0o600 });
          renameSync(temporary, pathOf(id));
        } catch (error) {
          isComplete = false;
          log('unsaved text could not be backed up', error);
        }
      }
      if (!isComplete) return;
      for (const id of removed) {
        try { rmSync(pathOf(id), { force: true }); } catch (error) { log('the backup of a saved note could not be removed', error); }
      }
    },
  };
}
