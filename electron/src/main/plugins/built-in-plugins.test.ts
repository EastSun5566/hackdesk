import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuiltInMainApi, CommandRun, HackmdRequestInit } from '../../../../src/core/plugin-main-api-proposed';
import type { PluginData, PluginDataUpdate, PluginDataUpdateResult } from '../../../../src/lib/user-plugins';
import { startBuiltInPlugins, type BuiltInPlugins } from './built-in-plugins';

const vaultApi = vi.hoisted(() => ({ hd: null as BuiltInMainApi | null }));
vi.mock('../../../../plugins/hackdesk.vault/main', async (importOriginal) => {
  const { default: startVault } = await importOriginal<{ default: (hd: BuiltInMainApi) => void }>();
  return { default: (hd: BuiltInMainApi) => { vaultApi.hd = hd; startVault(hd); } };
});
// No built-in plugin has a command in its main.ts yet.
vi.mock('../../../../plugins/hackdesk.vault/plugin.json', async (importOriginal) => {
  const { default: manifest } = await importOriginal<{ default: { contributes: object } }>();
  return { default: { ...manifest, contributes: { ...manifest.contributes, commands: [{ id: 'hackdesk.vault.ask', title: 'Ask' }] } } };
});

const request = vi.fn(async (_path: string, _init?: HackmdRequestInit): Promise<{ status: number; etag: string | null; data: unknown }> => ({ status: 200, etag: null, data: undefined }));
const cache = {
  load: vi.fn(async (_key: string, promise: Promise<unknown>) => ({ source: 'remote', data: await promise })),
  remember: vi.fn(),
  invalidate: vi.fn(),
};

const data = {
  readAll: vi.fn(async (): Promise<Record<string, PluginData>> => ({})),
  set: vi.fn(async ({ value }: PluginDataUpdate): Promise<PluginDataUpdateResult> => ({ value })),
};

let folder: string;
let plugins: BuiltInPlugins;
beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-built-in-')));
  await writeFile(join(folder, 'One.md'), 'First');
  vi.clearAllMocks();
  plugins = startBuiltInPlugins({
    app: { version: '1.0.0', isPackaged: true, dataFolder: folder, userDataFolder: folder, findHelper: () => null, getPreferredLanguages: () => [] },
    fetch: vi.fn(),
    microphone: { record: vi.fn() },
    processes: { start: vi.fn() },
    data,
    hackmd: { request, cache } as unknown as Parameters<typeof startBuiltInPlugins>[0]['hackmd'],
    listFolders: async () => [{ id: 'stored', path: folder }],
    files: { trash: vi.fn(), show: vi.fn(), copy: vi.fn(), open: vi.fn() },
    log: vi.fn(),
  });
});
afterEach(async () => {
  plugins.stop();
  await rm(folder, { recursive: true, force: true });
});

describe('the built-in plugins of the main process', () => {
  it('give the Local Vault, and tell what other programs change until they stop', async () => {
    const onChange = vi.fn();
    plugins.onDidChange(onChange);
    const { workspace } = await plugins.vault.list('stored');
    await writeFile(join(folder, 'Two.md'), 'Second');
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5000 });
    expect(onChange.mock.lastCall).toMatchObject(['vault', { workspace, notes: expect.arrayContaining([expect.objectContaining({ title: 'Two' })]) }]);

    plugins.stop();
    onChange.mockClear();
    await mkdir(join(folder, 'Later'));
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('give the notes on HackMD, and tell of each change made to them', async () => {
    const onChange = vi.fn();
    plugins.onDidChangeNotes(onChange);
    const hackmd = plugins.notes.get('hackmd')!;
    request.mockResolvedValueOnce({ status: 200, etag: null, data: [{ id: 'n1', title: 'Plan' }] });
    expect(await hackmd.listNotes('team-a')).toMatchObject({ source: 'remote', data: [{ id: 'n1', title: 'Plan', provider: 'hackmd' }] });
    expect(request.mock.lastCall![0]).toBe('/teams/team-a/notes');
    expect(cache.load).toHaveBeenCalledExactlyOnceWith('team:team-a:notes', expect.any(Promise));
    expect(onChange).not.toHaveBeenCalled();

    await hackmd.deleteNote({ provider: 'hackmd', workspace: 'team-a', id: 'n1' });
    expect(request).toHaveBeenLastCalledWith('/teams/team-a/notes/n1', { method: 'DELETE' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('hackmd', { workspace: 'team-a', lists: ['notes', 'trash'], noteIds: ['n1'] });
  });

  it('run the commands they handle', async () => {
    const { commands } = vaultApi.hd!;
    expect(await plugins.runCommand('hackdesk.vault.ask', 1)).toBeNull();
    commands.handle('hackdesk.vault.ask', async (args, { signal, progress }) => {
      progress('Hel');
      signal.throwIfAborted();
      return args;
    });
    const progress = vi.fn();
    const controller = new AbortController();
    expect(await plugins.runCommand('hackdesk.vault.ask', 1, { signal: controller.signal, progress })).toEqual({ handled: true, value: 1 });
    expect(progress).toHaveBeenCalledExactlyOnceWith('Hel');
    controller.abort(new Error('Stop'));
    await expect(plugins.runCommand('hackdesk.vault.ask', 1, { signal: controller.signal, progress })).rejects.toThrow('Stop');
    // An agent only waits for the answer.
    expect(await plugins.runCommand('hackdesk.vault.ask', 2)).toEqual({ handled: true, value: 2 });
    expect(() => commands.handle('hackdesk.vault.other', () => 1)).toThrow("hackdesk.vault.other is not a command in hackdesk.vault's plugin.json.");
  });

  it('stop one that is turned off, with what it was doing, and start it again', async () => {
    const { commands, onStop } = vaultApi.hd!;
    const first = vaultApi.hd;
    const onStopped = vi.fn();
    onStop(onStopped);
    const handler = vi.fn((_args: unknown, { signal }: CommandRun) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); }));
    commands.handle('hackdesk.vault.ask', handler);
    const ask = () => expect(plugins.runCommand('hackdesk.vault.ask', 1)).rejects.toThrow('hackdesk.vault was turned off.');
    const asked = [ask()];
    await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce());
    // One that has not started yet.
    asked.push(ask());

    plugins.setOff(['hackdesk.vault']);
    await Promise.all(asked);
    expect(handler).toHaveBeenCalledOnce();
    expect(onStopped).toHaveBeenCalledOnce();
    expect(await plugins.runCommand('hackdesk.vault.ask', 1)).toBeNull();
    plugins.setOff(['hackdesk.vault']);
    expect(onStopped).toHaveBeenCalledOnce();

    plugins.setOff([]);
    const second = vaultApi.hd!;
    expect(second === first).toBe(false);
    second.commands.handle('hackdesk.vault.ask', () => 'back');
    plugins.setOff([]);
    expect(vaultApi.hd === second).toBe(true);
    expect(await plugins.runCommand('hackdesk.vault.ask', 1)).toEqual({ handled: true, value: 'back' });
  });

  it('have what they stored once a command runs, with what changed since, and follow it', async () => {
    const { commands, storage } = vaultApi.hd!;
    const kept = (value: unknown, id = 'hackdesk.vault'): Record<string, PluginData> => ({ [id]: { settings: {}, storage: { count: value } } });
    const change = (value: unknown) => ({ id: 'hackdesk.vault', kind: 'storage' as const, key: 'count', value });
    commands.handle('hackdesk.vault.ask', () => storage.get('count'));
    const ask = async () => (await plugins.runCommand('hackdesk.vault.ask', undefined))!.value;
    // What is read later has it.
    plugins.receiveData(change(0));
    expect(data.readAll).not.toHaveBeenCalled();

    const read = Promise.withResolvers<Record<string, PluginData>>();
    data.readAll.mockReturnValueOnce(read.promise);
    const asked = ask();
    plugins.receiveData(change(2));
    read.resolve(kept(1));
    expect(await asked).toBe(2);

    const onChange = vi.fn();
    storage.onDidChange(onChange);
    plugins.receiveData({ ...change(9), id: 'hackdesk.hackmd' });
    expect(onChange).not.toHaveBeenCalled();
    plugins.receiveData(change(3));
    expect(onChange).toHaveBeenCalledOnce();
    expect(await ask()).toBe(3);

    await storage.set('count', 4);
    expect(data.set).toHaveBeenCalledExactlyOnceWith(change(4));
    expect(await ask()).toBe(4);
    expect(data.readAll).toHaveBeenCalledOnce();
  });

  it('let no other plugin ask HackMD, or have notes it does not declare', () => {
    const { proposed } = vaultApi.hd!;
    expect(() => proposed.hackmd).toThrow("hackdesk.vault can't use hd.proposed.hackmd.");
    expect(() => proposed.providers.registerNotes('hackmd', plugins.notes.get('hackmd')!)).toThrow("hackmd is not a provider in hackdesk.vault's plugin.json.");
    expect(() => proposed.providers.register('hackmd', plugins.vault)).toThrow('is not a provider');
  });
});
