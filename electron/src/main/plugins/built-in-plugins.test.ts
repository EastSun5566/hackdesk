import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuiltInMainApi, HackmdRequestInit } from '../../../../src/core/plugin-main-api-proposed';
import { startBuiltInPlugins, type BuiltInPlugins } from './built-in-plugins';

const vaultApi = vi.hoisted(() => ({ hd: null as BuiltInMainApi | null }));
vi.mock('../../../../plugins/hackdesk.vault/main', async (importOriginal) => {
  const { default: startVault } = await importOriginal<{ default: (hd: BuiltInMainApi) => void }>();
  return { default: (hd: BuiltInMainApi) => { vaultApi.hd = hd; startVault(hd); } };
});

const request = vi.fn(async (_path: string, _init?: HackmdRequestInit): Promise<{ status: number; etag: string | null; data: unknown }> => ({ status: 200, etag: null, data: undefined }));
const cache = {
  load: vi.fn(async (_key: string, promise: Promise<unknown>) => ({ source: 'remote', data: await promise })),
  remember: vi.fn(),
  invalidate: vi.fn(),
};

let folder: string;
let plugins: BuiltInPlugins;
beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-built-in-')));
  await writeFile(join(folder, 'One.md'), 'First');
  vi.clearAllMocks();
  plugins = startBuiltInPlugins({
    hackmd: { request, cache } as unknown as Parameters<typeof startBuiltInPlugins>[0]['hackmd'],
    listFolders: async () => [{ id: 'stored', path: folder }],
    files: { trash: vi.fn(), show: vi.fn(), open: vi.fn() },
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

  it('let no other plugin ask HackMD, or have notes it does not declare', () => {
    const { proposed } = vaultApi.hd!;
    expect(() => proposed.hackmd).toThrow("hackdesk.vault can't use hd.proposed.hackmd.");
    expect(() => proposed.resources.registerNotes('hackmd', plugins.notes.get('hackmd')!)).toThrow("hackmd is not a provider in hackdesk.vault's plugin.json.");
    expect(() => proposed.resources.registerProvider('hackmd', plugins.vault)).toThrow('is not a provider');
  });
});
