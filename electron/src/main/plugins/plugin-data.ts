import { randomUUID } from 'node:crypto';
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { isPluginId } from '../../../../src/core/plugin-manifest';
import type { PluginData, PluginDataChange, PluginDataKind, PluginDataUpdate, PluginDataUpdateResult } from '../../../../src/lib/user-plugins';
import { renameOver } from '../../../../src/lib/rename-over';

const MAX_BYTES = 1024 * 1024;

const dataSchema = z.object({
  settings: z.record(z.string(), z.unknown()).default({}),
  storage: z.record(z.string(), z.unknown()).default({}),
});

type OpenFile = Record<PluginDataKind, Map<string, unknown>> & {
  /** Whether something changed since the last write began. */
  changed: boolean;
  saving: Promise<void> | null;
  /** The file being written, before it takes the place of the last one. */
  temporary: string | null;
};

/** By the plugin's id. Gives null when it had none. */
export type OldPluginData = Record<string, () => Promise<{ settings?: unknown; storage?: unknown } | null>>;

type PluginDataOptions = {
  /** `~/.hackdesk/plugin-data`, with a file for each plugin. */
  folder: string;
  /** Whether there is such a plugin. One that was just removed may still want to write. */
  exists: (id: string) => boolean;
  trashItem: (path: string) => Promise<void>;
  /** What a plugin starts with while it has no file, from where its data was before. */
  old?: OldPluginData;
  /** Calls every window when a value changed. */
  onDidChange: (change: PluginDataChange) => void;
  log: (message: string, error?: unknown) => void;
};

function toData({ settings, storage }: OpenFile): PluginData {
  return { settings: Object.fromEntries(settings), storage: Object.fromEntries(storage) };
}

/** What the user chose in each plugin's settings, and what plugins store. */
export function createPluginData({ folder, exists, trashItem, old = {}, onDidChange, log }: PluginDataOptions) {
  const files = new Map<string, Promise<OpenFile>>();
  const opened = new Map<string, OpenFile>();
  let disposed = false;
  const pathOf = (id: string) => join(folder, `${id}.json`);

  /** What the plugin had before it kept its data itself, or null. */
  async function readOld(id: string): Promise<PluginData | null> {
    try {
      const data = Object.hasOwn(old, id) ? await old[id]() : null;
      return data && dataSchema.parse(data);
    } catch (error) {
      log(`the old data of plugin ${id} could not be read`, error);
      return null;
    }
  }

  async function read(id: string): Promise<{ data: PluginData; isOld: boolean }> {
    let data: PluginData | null = null;
    try {
      return { data: dataSchema.parse(JSON.parse(await readFile(pathOf(id), 'utf8'))), isOld: false };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        data = await readOld(id);
      } else {
        log(`the data of plugin ${id} could not be read`, error);
        // The next write would lose what someone may still repair.
        await rename(pathOf(id), join(folder, `${id}.damaged.json`)).catch(() => undefined);
      }
    }
    return { data: data ?? { settings: {}, storage: {} }, isOld: data !== null };
  }

  function open(id: string) {
    let file = files.get(id);
    if (!file) {
      file = read(id).then(({ data: { settings, storage }, isOld }) => {
        const made: OpenFile = {
          settings: new Map(Object.entries(settings)), storage: new Map(Object.entries(storage)), changed: false, saving: null, temporary: null,
        };
        opened.set(id, made);
        if (isOld) save(id, made).catch((error: unknown) => log(`the data of plugin ${id} could not be written`, error));
        return made;
      });
      files.set(id, file);
    }
    return file;
  }

  const textOf = (file: OpenFile) => `${JSON.stringify(toData(file), null, 2)}\n`;
  const temporaryPath = (id: string) => `${pathOf(id)}.tmp-${randomUUID()}`;

  /** Writes the file. Changes that come while it is written go together in the next write. */
  function save(id: string, file: OpenFile) {
    file.changed = true;
    file.saving ??= (async () => {
      try {
        await mkdir(folder, { recursive: true, mode: 0o700 });
        while (file.changed) {
          file.changed = false;
          const path = temporaryPath(id);
          file.temporary = path;
          await writeFile(path, textOf(file), { mode: 0o600 });
          if (disposed) {
            // By then the file has what came later, too.
            await rm(path, { force: true });
            return;
          }
          await renameOver(path, pathOf(id));
        }
      } catch (error) {
        // dispose() took the file away, and wrote everything itself.
        if (!disposed) throw error;
      } finally {
        file.saving = null;
      }
    })();
    return file.saving;
  }

  return {
    /** What is kept for each plugin, for a window that opens. */
    async readAll(): Promise<Record<string, PluginData>> {
      const names = await readdir(folder).catch(() => []);
      const ids = names.flatMap((name) => (name.endsWith('.json') && isPluginId(name.slice(0, -5)) ? [name.slice(0, -5)] : []));
      await Promise.all([...new Set([...ids, ...Object.keys(old)])].map(open));
      // All at once, so that no change that a window hears of before this answer is missing from it.
      return Object.fromEntries([...opened].map(([id, file]) => [id, toData(file)]));
    },
    /** What these plugins keep, for a popup that opens. */
    async read(ids: string[]): Promise<Record<string, PluginData>> {
      await Promise.all(ids.map(open));
      return Object.fromEntries(ids.map((id) => [id, toData(opened.get(id)!)]));
    },
    /** Keeps a value, or forgets it when it is undefined. Gives the value there is then: another window may have been later. */
    async set({ id, kind, key, value }: PluginDataUpdate): Promise<PluginDataUpdateResult> {
      if (!exists(id)) return { value: undefined };
      const file = await open(id);
      // It may have been removed meanwhile.
      if (!exists(id)) return { value: undefined };
      const values = file[kind];
      const before = new Map(values);
      if (value === undefined) values.delete(key);
      else values.set(key, value);
      if (Buffer.byteLength(JSON.stringify(toData(file))) > MAX_BYTES) {
        file[kind] = before;
        return { value: before.get(key), error: 'A plugin can store 1 MB at most.' };
      }
      onDidChange({ id, kind, key, value });
      try {
        await save(id, file);
      } catch (error) {
        log(`the data of plugin ${id} could not be written`, error);
        return { value: file[kind].get(key), error: 'What the plugin stored could not be written to disk.' };
      }
      return { value: file[kind].get(key) };
    },
    /** Moves a removed plugin's data to the Trash, beside its folder. */
    async remove(id: string) {
      // One that is still being read would come back.
      const file = await files.get(id);
      await file?.saving?.catch(() => undefined);
      try {
        if (existsSync(pathOf(id))) await trashItem(pathOf(id));
      } finally {
        // Only now, so that a window that opens meanwhile hears of it, too.
        files.delete(id);
        opened.delete(id);
        onDidChange({ id });
      }
    },
    /** Writes what is not on disk yet, as HackDesk quits. */
    dispose() {
      disposed = true;
      for (const [id, file] of opened) {
        if (!file.saving) continue;
        const path = temporaryPath(id);
        try {
          // An older one that is about to take its place would undo this.
          if (file.temporary) rmSync(file.temporary, { force: true });
        } catch (error) {
          log(`an unfinished file of plugin ${id} could not be removed`, error);
        }
        try {
          writeFileSync(path, textOf(file), { mode: 0o600 });
          renameSync(path, pathOf(id));
        } catch (error) {
          log(`the data of plugin ${id} could not be written`, error);
        }
      }
    },
  };
}
