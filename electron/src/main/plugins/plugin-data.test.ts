import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PluginDataChange } from '../../../../src/lib/user-plugins';
import { renameOver } from '../../../../src/lib/rename-over';
import { createPluginData, type OldPluginData } from './plugin-data';

vi.mock('../../../../src/lib/rename-over', { spy: true });

const ID = 'acme.timer';
let folder: string;
let told: PluginDataChange[];
let removed: Set<string>;
const log = vi.fn();
const trashItem = vi.fn((path: string) => rm(path));

beforeEach(async () => {
  folder = join(await mkdtemp(join(tmpdir(), 'hackdesk-plugin-data-')), 'plugin-data');
  told = [];
  removed = new Set();
  vi.clearAllMocks();
});
afterEach(() => rm(join(folder, '..'), { recursive: true, force: true }));

const start = (old?: OldPluginData) => createPluginData({ old, folder, exists: (id) => !removed.has(id), trashItem, onDidChange: (change) => told.push(change), log });
const store = (key: string, value: unknown, id = ID) => ({ id, kind: 'storage' as const, key, value });
const onDisk = async (id = ID) => JSON.parse(await readFile(join(folder, `${id}.json`), 'utf8')) as unknown;

describe('what plugins keep', () => {
  it('is there after a restart, for each plugin on its own', async () => {
    const data = start();
    expect(await data.readAll()).toEqual({});
    expect(await data.set(store('done', { today: 3 }))).toEqual({ value: { today: 3 } });
    await data.set({ id: ID, kind: 'settings', key: 'minutes', value: 50 });
    await data.set(store('done', 1, 'acme.other'));
    expect(told).toHaveLength(3);
    expect(told[0]).toEqual(store('done', { today: 3 }));

    expect(await start().readAll()).toEqual({
      [ID]: { settings: { minutes: 50 }, storage: { done: { today: 3 } } },
      'acme.other': { settings: {}, storage: { done: 1 } },
    });
    if (process.platform !== 'win32') expect((await stat(join(folder, `${ID}.json`))).mode & 0o777).toBe(0o600);

    await data.set(store('done', undefined));
    expect(await onDisk()).toEqual({ settings: { minutes: 50 }, storage: {} });
  });

  it('gives a popup what its plugins keep, and nothing of others', async () => {
    const data = start();
    await data.set(store('done', 1));
    await data.set(store('done', 2, 'acme.other'));
    expect(await data.read([ID, 'acme.new'])).toEqual({
      [ID]: { settings: {}, storage: { done: 1 } },
      'acme.new': { settings: {}, storage: {} },
    });
  });

  it('has the last of many changes made at once, and leaves no other file', async () => {
    const data = start();
    const answers = await Promise.all(Array.from({ length: 20 }, (_, count) => data.set(store('count', count))));
    expect(answers.at(-1)).toEqual({ value: 19 });
    expect(await onDisk()).toMatchObject({ storage: { count: 19 } });
    expect(await readdir(folder)).toEqual([`${ID}.json`]);
  });

  it('is 1 MB at most: what does not fit changes nothing', async () => {
    const data = start();
    await data.set(store('text', 'small'));
    expect(await data.set(store('text', 'é'.repeat(600_000)))).toEqual({ value: 'small', error: 'A plugin can store 1 MB at most.' });
    expect(told).toHaveLength(1);
    expect(await data.readAll()).toEqual({ [ID]: { settings: {}, storage: { text: 'small' } } });
    expect(await data.set(store('text', 'e'.repeat(600_000)))).not.toHaveProperty('error');
  });

  it('counts settings in that, too', async () => {
    const data = start();
    const text = 'e'.repeat(600_000);
    await data.set({ id: ID, kind: 'settings', key: 'label', value: text });
    expect(await data.set(store('text', text))).toEqual({ value: undefined, error: 'A plugin can store 1 MB at most.' });
  });

  it('starts empty when the file is damaged, and keeps that file', async () => {
    await mkdir(folder);
    await writeFile(join(folder, `${ID}.json`), '{"storage": {"done": 3');
    const data = start();
    expect(await data.readAll()).toEqual({ [ID]: { settings: {}, storage: {} } });
    expect(log).toHaveBeenCalledOnce();
    await data.set(store('done', 1));
    expect(await readFile(join(folder, `${ID}.damaged.json`), 'utf8')).toBe('{"storage": {"done": 3');
    expect(await start().readAll()).toEqual({ [ID]: { settings: {}, storage: { done: 1 } } });
  });

  describe('from before a plugin kept it', () => {
    it('is copied once, so that it does not come back when the plugin changes it', async () => {
      const old = vi.fn(async () => ({ storage: { language: 'Japanese', chip: false } }));
      expect(await start({ [ID]: old }).readAll()).toEqual({ [ID]: { settings: {}, storage: { language: 'Japanese', chip: false } } });
      await vi.waitFor(async () => expect(await onDisk()).toMatchObject({ storage: { language: 'Japanese' } }));

      const data = start({ [ID]: old });
      await data.set(store('language', undefined));
      expect(old).toHaveBeenCalledOnce();
      expect(await start({ [ID]: old }).readAll()).toEqual({ [ID]: { settings: {}, storage: { chip: false } } });
    });

    it('can be settings, too', async () => {
      const data = start({ [ID]: async () => ({ settings: { keepOpen: true } }) });
      expect(await data.read([ID])).toEqual({ [ID]: { settings: { keepOpen: true }, storage: {} } });
    });

    it('is there for a change that comes first', async () => {
      await start({ [ID]: async () => ({ storage: { language: 'Japanese', chip: false } }) }).set(store('chip', true));
      expect(await onDisk()).toEqual({ settings: {}, storage: { language: 'Japanese', chip: true } });
    });

    it('is nothing when there was none, or it can not be read', async () => {
      const empty = { [ID]: { settings: {}, storage: {} } };
      expect(await start({ [ID]: async () => null }).readAll()).toEqual(empty);
      expect(log).not.toHaveBeenCalled();
      expect(await start({ [ID]: async () => ({ storage: 'damaged' }) }).readAll()).toEqual(empty);
      expect(await start({ [ID]: async () => { throw new Error('No.'); } }).readAll()).toEqual(empty);
      expect(log).toHaveBeenCalledTimes(2);
      expect(existsSync(folder)).toBe(false);
    });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says when it could not be written', async () => {
    await mkdir(folder, { mode: 0o500 });
    expect(await start().set(store('done', 1))).toEqual({ value: 1, error: 'What the plugin stored could not be written to disk.' });
    await chmod(folder, 0o700);
  });

  it('goes to the Trash with its plugin, which can store nothing after that', async () => {
    const data = start();
    await data.set(store('done', 3));
    removed.add(ID);
    await data.remove(ID);
    expect(trashItem).toHaveBeenCalledWith(join(folder, `${ID}.json`));
    expect(told.at(-1)).toEqual({ id: ID });
    expect(await data.set(store('done', 4))).toEqual({ value: undefined });
    expect(await data.readAll()).toEqual({});
    // One that was on its way brings nothing back either.
    removed.clear();
    const late = data.set(store('done', 5));
    removed.add(ID);
    expect(await late).toEqual({ value: undefined });
    expect(await readdir(folder)).toEqual([]);
    await data.remove('acme.never-stored');
    expect(trashItem).toHaveBeenCalledOnce();
  });

  it('writes what is on its way when HackDesk quits', async () => {
    const data = start();
    await data.set(store('done', 1));
    const later = data.set(store('done', 2));
    // Not a moment longer, so that the write is still going on.
    while (told.length < 2) await Promise.resolve();
    vi.mocked(renameOver).mockClear();
    data.dispose();
    expect(existsSync(join(folder, `${ID}.json`))).toBe(true);
    expect(await onDisk()).toMatchObject({ storage: { done: 2 } });
    // The write that was going on would put an older file back.
    await later;
    expect(renameOver).not.toHaveBeenCalled();
    expect(await readdir(folder)).toEqual([`${ID}.json`]);
  });

  it('forgets a plugin that is removed while its data is being read', async () => {
    await start().set(store('done', 1));
    const data = start();
    const late = data.set(store('done', 2));
    removed.add(ID);
    await data.remove(ID);
    expect(await late).toEqual({ value: undefined });
    expect(await data.readAll()).toEqual({});
    // One made again under the same id starts empty.
    removed.clear();
    await data.set(store('fresh', true));
    expect(await onDisk()).toEqual({ settings: {}, storage: { fresh: true } });
  });

  it('tells a window that opens while a plugin is removed that its data is gone', async () => {
    const data = start();
    await data.set(store('done', 1));
    trashItem.mockImplementationOnce(async (path) => {
      await data.readAll();
      told = [];
      await rm(path);
    });
    removed.add(ID);
    await data.remove(ID);
    expect(told).toEqual([{ id: ID }]);
    expect(await data.readAll()).toEqual({});
  });

  it('keeps the last change when HackDesk quits as an older one takes its place on disk', async () => {
    const data = start();
    let go = () => {};
    const held = new Promise<void>((resolve) => { go = resolve; });
    vi.mocked(renameOver).mockImplementationOnce(async (from, to) => {
      await held;
      await rename(from, to);
    });
    const older = data.set(store('done', 1));
    await vi.waitFor(() => expect(renameOver).toHaveBeenCalled());
    const last = data.set(store('done', 2));
    while (told.length < 2) await Promise.resolve();
    data.dispose();
    go();
    expect(await Promise.all([older, last])).toEqual([{ value: 2 }, { value: 2 }]);
    expect(await onDisk()).toMatchObject({ storage: { done: 2 } });
    expect(await readdir(folder)).toEqual([`${ID}.json`]);
    expect(log).not.toHaveBeenCalled();
  });
});
