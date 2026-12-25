import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import type { PluginSecretUpdate } from '../../../../src/lib/user-plugins';
import { renameOver } from '../../../../src/lib/rename-over';
import { decryptText, encryptText } from '../secret-storage';

const fileSchema = z.record(z.string(), z.unknown());

type PluginSecretsOptions = {
  /** `~/.hackdesk/plugin-secrets`, with a file for each plugin. */
  folder: string;
  /** Whether there is such a plugin. */
  exists: (id: string) => boolean;
  trashItem: (path: string) => Promise<void>;
  log: (message: string, error?: unknown) => void;
};

/**
 * The passwords and keys the user gives plugins, encrypted with the system's keyring. Apart from the other data of
 * plugins, which every window has: a secret goes only to the `main.ts` of its plugin, and a window hears only which
 * ones there are.
 */
export function createPluginSecrets({ folder, exists, trashItem, log }: PluginSecretsOptions) {
  const pathOf = (id: string) => join(folder, `${id}.json`);
  let lastChange: Promise<unknown> = Promise.resolve();

  async function read(id: string): Promise<Map<string, unknown>> {
    try {
      return new Map(Object.entries(fileSchema.parse(JSON.parse(await readFile(pathOf(id), 'utf8')))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`the secrets of plugin ${id} could not be read`, error);
      return new Map();
    }
  }

  /** One at a time, because each writes the whole file. */
  function change(work: () => Promise<void>) {
    const done = lastChange.then(work);
    lastChange = done.catch(() => undefined);
    return done;
  }

  return {
    /** The names of those the user filled in. */
    list: async (id: string) => [...(await read(id)).keys()],
    get: async (id: string, name: string) => {
      const kept = (await read(id)).get(name);
      return kept === undefined ? null : decryptText(kept, `Could not unlock ${name}. Unlock your system keyring, or enter it again in Settings.`);
    },
    /** Keeps a secret, or forgets it when it is null. */
    set: ({ id, name, value }: PluginSecretUpdate) => change(async () => {
      if (!exists(id)) return;
      const encrypted = value === null ? null : encryptText(value, 'It could not be encrypted.');
      const secrets = await read(id);
      if (encrypted) secrets.set(name, encrypted);
      else secrets.delete(name);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const temporaryPath = `${pathOf(id)}.tmp-${randomUUID()}`;
      await writeFile(temporaryPath, `${JSON.stringify(Object.fromEntries(secrets), null, 2)}\n`, { mode: 0o600 });
      await renameOver(temporaryPath, pathOf(id));
    }),
    /** Moves a removed plugin's secrets to the Trash, beside its folder. */
    remove: (id: string) => change(async () => {
      if (existsSync(pathOf(id))) await trashItem(pathOf(id));
    }),
  };
}
