import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { browseLocalDirectories, createLocalDirectory, resolveLocalDirectory } from './folder-picker';

describe('folder picker', () => {
  let folder = '';
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'hackdesk-folder-picker-')); });
  afterEach(() => rm(folder, { force: true, recursive: true }));

  it('browses folders, resolving links and sorting dotfiles last', async () => {
    await mkdir(join(folder, 'Projects'), { recursive: true });
    await mkdir(join(folder, '.hidden'), { recursive: true });
    await writeFile(join(folder, 'note.md'), '# Note');
    await symlink(join(folder, 'Projects'), join(folder, 'Alias'));

    const listing = await browseLocalDirectories(folder);
    expect(listing.path).toBe(await realpath(folder));
    expect(listing.parent).toBe(await realpath(join(folder, '..')));
    expect(listing.entries.map((entry) => entry.name)).toEqual(['Alias', 'Projects', '.hidden']);
    expect(listing.entries.find((entry) => entry.name === 'Projects')).toMatchObject({ hasSubdirectories: false });
    expect(listing.entries.find((entry) => entry.name === 'Alias')).toMatchObject({ hasSubdirectories: false });

    await writeFile(join(folder, 'Projects', 'Plan.md'), '# Plan');
    expect((await browseLocalDirectories(join(folder, 'Projects'))).entries).toEqual([]);
    const nested = await browseLocalDirectories(join(folder, 'Projects', '..', 'Projects'));
    expect(nested.path).toBe(await realpath(join(folder, 'Projects')));
    expect(nested.entries).toEqual([]);

    const withChild = await browseLocalDirectories(folder);
    expect(withChild.entries.find((entry) => entry.name === 'Projects')).toMatchObject({ hasSubdirectories: false });
    await mkdir(join(folder, 'Projects', 'Deep'));
    expect((await browseLocalDirectories(folder)).entries.find((entry) => entry.name === 'Projects')).toMatchObject({ hasSubdirectories: true });
  });

  it('rejects picker paths that are not openable folders', async () => {
    await expect(resolveLocalDirectory('relative/path')).rejects.toThrow('absolute');
    await expect(resolveLocalDirectory(join(folder, 'missing'))).rejects.toThrow('no longer exists');
    await writeFile(join(folder, 'note.md'), '# Note');
    await expect(resolveLocalDirectory(join(folder, 'note.md'))).rejects.toThrow('not a folder');
    await expect(browseLocalDirectories(join(folder, 'note.md'))).rejects.toThrow('not a folder');
  });

  it('creates one folder and rejects the rest', async () => {
    const { path } = await createLocalDirectory(folder, 'New Vault');
    expect(path).toBe(join(await realpath(folder), 'New Vault'));
    expect((await browseLocalDirectories(folder)).entries.some((entry) => entry.name === 'New Vault')).toBe(true);

    await expect(createLocalDirectory(folder, 'New Vault')).rejects.toThrow('already exists');
    await expect(createLocalDirectory(folder, '')).rejects.toThrow('cannot be used');
    await expect(createLocalDirectory(folder, '../escape')).rejects.toThrow('cannot be used');
    await expect(createLocalDirectory(join(folder, 'missing'), 'New')).rejects.toThrow('no longer exists');
  });
});
