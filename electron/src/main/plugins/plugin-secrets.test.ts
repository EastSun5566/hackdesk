import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPluginSecrets } from './plugin-secrets';

const keyring = vi.hoisted(() => ({ available: true, backend: 'gnome_libsecret', locked: false }));
vi.mock('electron', () => {
  const decrypt = (value: Buffer) => {
    if (keyring.locked) throw new Error('locked');
    return value.toString().replace('sealed ', '').split('').reverse().join('');
  };
  return {
    safeStorage: {
      isEncryptionAvailable: () => keyring.available,
      getSelectedStorageBackend: () => keyring.backend,
      encryptString: (text: string) => Buffer.from(`sealed ${text.split('').reverse().join('')}`),
      decryptString: decrypt,
      decryptStringAsync: async (value: Buffer) => ({ result: decrypt(value) }),
    },
  };
});

const ID = 'acme.gist';
let folder: string;
let removed: Set<string>;
const log = vi.fn();
const trashItem = vi.fn((path: string) => rm(path));

beforeEach(async () => {
  folder = join(await mkdtemp(join(tmpdir(), 'hackdesk-plugin-secrets-')), 'plugin-secrets');
  removed = new Set();
  Object.assign(keyring, { available: true, backend: 'gnome_libsecret', locked: false });
  vi.clearAllMocks();
});
afterEach(() => rm(join(folder, '..'), { recursive: true, force: true }));

const start = () => createPluginSecrets({ folder, exists: (id) => !removed.has(id), trashItem, log });
const secret = (name: string, value: string | null, id = ID) => ({ id, name, value });
const onDisk = (id = ID) => readFile(join(folder, `${id}.json`), 'utf8');

describe('the secrets of plugins', () => {
  it('are there after a restart, for each plugin on its own, and only encrypted on disk', async () => {
    const secrets = start();
    expect(await secrets.list(ID)).toEqual([]);
    expect(await secrets.get(ID, 'token')).toBeNull();
    await secrets.set(secret('token', 'ghp_secret'));
    await secrets.set(secret('token', 'other', 'acme.other'));

    const again = start();
    expect(await again.get(ID, 'token')).toBe('ghp_secret');
    expect(await again.get('acme.other', 'token')).toBe('other');
    expect(await again.get(ID, 'toString')).toBeNull();
    expect(await again.list(ID)).toEqual(['token']);
    expect(await onDisk()).not.toContain('ghp_secret');
    expect(JSON.parse(await onDisk())).toEqual({ token: { version: 1, ciphertext: Buffer.from('sealed terces_phg').toString('base64') } });
    if (process.platform !== 'win32') expect((await stat(join(folder, `${ID}.json`))).mode & 0o777).toBe(0o600);
  });

  it('are forgotten one by one, and all kept when many change at once', async () => {
    const secrets = start();
    await Promise.all(['a', 'b', 'c'].map((name) => secrets.set(secret(name, name))));
    expect(await secrets.list(ID)).toEqual(['a', 'b', 'c']);
    await secrets.set(secret('b', null));
    expect(await secrets.list(ID)).toEqual(['a', 'c']);
    expect(await secrets.get(ID, 'b')).toBeNull();
    expect(await readdir(folder)).toEqual([`${ID}.json`]);
  });

  it('are not kept without a keyring, and stay as they were', async () => {
    const secrets = start();
    await secrets.set(secret('token', 'old'));
    keyring.available = false;
    await expect(secrets.set(secret('token', 'new'))).rejects.toThrow('Secure storage is unavailable. Unlock your system keyring and try again.');
    // One can still be removed.
    await secrets.set(secret('other', null));
    keyring.available = true;
    expect(await secrets.get(ID, 'token')).toBe('old');
  });

  it.runIf(process.platform === 'linux')('are not kept with the key everyone has', async () => {
    keyring.backend = 'basic_text';
    await expect(start().set(secret('token', 'new'))).rejects.toThrow('Secure storage is unavailable.');
    expect(await start().list(ID)).toEqual([]);
  });

  it('say which one could not be unlocked', async () => {
    const secrets = start();
    await secrets.set(secret('token', 'old'));
    keyring.locked = true;
    await expect(secrets.get(ID, 'token')).rejects.toThrow('Could not unlock token. Unlock your system keyring, or enter it again in Settings.');
  });

  it('can be entered again when the file is damaged', async () => {
    await mkdir(folder);
    await writeFile(join(folder, `${ID}.json`), '{ "token"');
    const secrets = start();
    expect(await secrets.list(ID)).toEqual([]);
    expect(log).toHaveBeenCalledWith(`the secrets of plugin ${ID} could not be read`, expect.any(Error));
    await secrets.set(secret('token', 'new'));
    expect(await secrets.get(ID, 'token')).toBe('new');
  });

  it('go to the Trash with the plugin, and none come after that', async () => {
    const secrets = start();
    await secrets.remove(ID);
    expect(trashItem).not.toHaveBeenCalled();
    await secrets.set(secret('token', 'old'));
    removed.add(ID);
    await Promise.all([secrets.remove(ID), secrets.set(secret('token', 'new'))]);
    expect(trashItem).toHaveBeenCalledExactlyOnceWith(join(folder, `${ID}.json`));
    expect(await readdir(folder)).toEqual([]);
  });
});
