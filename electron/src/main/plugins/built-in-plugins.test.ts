import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startBuiltInPlugins, type BuiltInPlugins } from './built-in-plugins';

let folder: string;
let plugins: BuiltInPlugins;
beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-built-in-')));
  await writeFile(join(folder, 'One.md'), 'First');
  plugins = startBuiltInPlugins({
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
});
