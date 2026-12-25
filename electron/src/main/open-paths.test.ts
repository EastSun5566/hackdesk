import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HackDeskOpenTarget } from '../../../src/lib/electron-api';
import type { LocalVaultEntry } from '../../../src/lib/settings';
import { createPathOpener } from './open-paths';

let root: string;
let vault: string;
let vaults: LocalVaultEntry[];
let opened: HackDeskOpenTarget[];
let refused: string[];
const readFolderId = vi.fn(async (id: string) => (id === 'entry-1' || id === 'inner' ? 'manifest-1' : null));
const notes: Record<string, string> = { 'Plans/Weekly.md': 'note-weekly', 'Plans/Two Words.md': 'note-two-words' };
const findNote = vi.fn(async (_vault: string, relativePath: string) => (notes[relativePath] ? { vaultId: 'manifest-1', noteId: notes[relativePath] } : null));

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-open-')));
  vault = join(root, 'vault');
  await mkdir(join(vault, 'Plans'), { recursive: true });
  await writeFile(join(vault, 'Plans', 'Weekly.md'), '# Weekly\n');
  await writeFile(join(vault, 'Plans', 'Two Words.md'), '# Two Words\n');
  await writeFile(join(vault, 'Plans', 'photo.png'), '');
  await mkdir(join(root, 'elsewhere'));
  await writeFile(join(root, 'elsewhere', 'Loose.md'), '# Loose\n');
  vaults = [{ id: 'entry-1', path: vault }];
  opened = [];
  refused = [];
  findNote.mockClear();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function createOpener({ defaultApp = false } = {}) {
  return createPathOpener({
    readVaults: async () => vaults,
    findNote,
    readFolderId,
    defaultApp,
    open: target => opened.push(target),
    refuse: async message => refused.push(message),
    log: () => undefined,
  });
}

/** Opens `paths` as open-file events do once the app runs, and waits for the outcome. */
async function open(...paths: string[]) {
  const before = opened.length + refused.length;
  const opener = createOpener();
  opener.start(['HackDesk'], root);
  opener.openPaths(paths);
  await vi.waitFor(() => expect(opened.length + refused.length).toBe(before + paths.length));
}

describe('command lines', () => {
  it('opens a second launch’s paths, relative to its working folder', async () => {
    const opener = createOpener();
    opener.start(['HackDesk'], '/');
    expect(opener.openCommandLine(['/opt/HackDesk/hackdesk', '--allow-file-access-from-files', '-psn_0_1', 'vault'], root)).toBe(true);
    await vi.waitFor(() => expect(opened).toEqual([{ kind: 'vault', vaultId: 'entry-1', folderId: 'manifest-1' }]));
  });

  it('opens a file a Linux file manager hands over as a file URL', async () => {
    const opener = createOpener();
    opener.start(['HackDesk'], '/');
    // The desktop entry's %U: what Files or Dolphin passes for ~/vault/Plans/Two Words.md.
    const url = pathToFileURL(join(vault, 'Plans', 'Two Words.md')).href;
    expect(url).toContain('Two%20Words.md');
    expect(opener.openCommandLine(['/opt/HackDesk/hackdesk', url], '/')).toBe(true);
    await vi.waitFor(() => expect(opened).toEqual([{ kind: 'vault', vaultId: 'entry-1', folderId: 'manifest-1', note: { vaultId: 'manifest-1', noteId: 'note-two-words' } }]));
  });

  it('only reports a second launch without paths, so the window just comes forward', () => {
    const opener = createOpener();
    opener.start(['HackDesk'], root);
    expect(opener.openCommandLine(['HackDesk.exe', '--user-data-dir=/u'], root)).toBe(false);
  });

  it('skips the app folder a development run names first', async () => {
    const opener = createOpener({ defaultApp: true });
    // Playwright's launch: only the app folder, which must not open as a vault.
    opener.start(['electron', root, `--user-data-dir=${root}/u`, `--hackdesk-home=${root}`], '/');
    expect(opener.openCommandLine(['electron', '.', '--hackdesk-home=/h', 'vault/Plans/Weekly.md'], root)).toBe(true);
    await vi.waitFor(() => expect(opened).toEqual([{ kind: 'vault', vaultId: 'entry-1', folderId: 'manifest-1', note: { vaultId: 'manifest-1', noteId: 'note-weekly' } }]));
  });

  it('holds paths that arrive before the first window, then opens them with the first launch’s', async () => {
    const opener = createOpener();
    opener.openPaths([join(root, 'elsewhere')]);
    expect(opener.openCommandLine(['HackDesk', 'vault'], root)).toBe(true);
    await new Promise(done => setTimeout(done, 20));
    expect(opened).toEqual([]);
    opener.start(['HackDesk', join('elsewhere', 'Loose.md')], root);
    await vi.waitFor(() => expect(opened).toHaveLength(3));
    expect(opened).toEqual(expect.arrayContaining([
      { kind: 'new-folder', path: join(root, 'elsewhere') },
      { kind: 'vault', vaultId: 'entry-1', folderId: 'manifest-1' },
      { kind: 'new-folder', path: join(root, 'elsewhere'), notePath: 'Loose.md' },
    ]));
  });
});

describe('what a path opens', () => {
  it('opens a configured vault, also from a folder inside it', async () => {
    await open(vault, join(vault, 'Plans'));
    expect(opened).toEqual([{ kind: 'vault', vaultId: 'entry-1', folderId: 'manifest-1' }, { kind: 'vault', vaultId: 'entry-1', folderId: 'manifest-1' }]);
    expect(findNote).not.toHaveBeenCalled();
  });

  it('opens a note of a configured vault by its id', async () => {
    await open(join(vault, 'Plans', 'Weekly.md'));
    expect(opened).toEqual([{ kind: 'vault', vaultId: 'entry-1', folderId: 'manifest-1', note: { vaultId: 'manifest-1', noteId: 'note-weekly' } }]);
    expect(findNote).toHaveBeenCalledWith('entry-1', 'Plans/Weekly.md');
  });

  it('matches a vault reached through a link, and the innermost of nested vaults', async () => {
    const link = join(root, 'link');
    await symlink(vault, link);
    vaults = [{ id: 'outer', path: root }, { id: 'inner', path: link }];
    await open(join(vault, 'Plans'));
    expect(opened).toEqual([{ kind: 'vault', vaultId: 'inner', folderId: 'manifest-1' }]);
  });

  it('offers to add a folder that is no vault yet', async () => {
    const folder = join(root, 'elsewhere');
    await open(folder);
    await open(join(folder, 'Loose.md'));
    expect(opened).toEqual([{ kind: 'new-folder', path: folder }, { kind: 'new-folder', path: folder, notePath: 'Loose.md' }]);
  });

  it('names a vault by its folder’s own id, and leaves it out for a folder not scanned yet', async () => {
    vaults = [{ id: 'fresh', path: join(root, 'elsewhere') }];
    await open(join(root, 'elsewhere'));
    expect(opened).toEqual([{ kind: 'vault', vaultId: 'fresh' }]);
  });

  it('ignores a configured vault whose folder is gone', async () => {
    vaults = [{ id: 'gone', path: join(root, 'gone') }];
    await open(join(root, 'elsewhere'));
    expect(opened).toEqual([{ kind: 'new-folder', path: join(root, 'elsewhere') }]);
  });

  it('refuses what HackDesk cannot open, saying why', async () => {
    await mkdir(join(vault, '.hidden'));
    await writeFile(join(vault, '.hidden', 'Secret.md'), '');
    await open(join(root, 'missing'));
    await open(join(vault, 'Plans', 'photo.png'));
    await open(join(vault, '.hidden', 'Secret.md'));
    expect(opened).toEqual([]);
    expect(refused).toEqual([
      expect.stringContaining('can’t find'),
      'HackDesk opens folders and Markdown (.md) files.',
      expect.stringContaining('doesn’t show “Secret.md”'),
    ]);
  });
});
