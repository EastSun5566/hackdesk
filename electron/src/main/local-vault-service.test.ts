import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronMock = vi.hoisted(() => ({
  homePath: '',
}));
const fsProbe = vi.hoisted(() => ({
  afterRead: vi.fn<(path: string) => Promise<void>>(),
  beforeMutation: vi.fn<() => void>(),
  realpathOverride: vi.fn<(path: string) => string | undefined>(),
  call: vi.fn<(name: 'lstat' | 'readdir' | 'realpath', path: string) => void>(),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const read = vi.fn(async (...args: Parameters<typeof fs.readFile>) => {
    const result = await fs.readFile(...args);
    await fsProbe.afterRead(String(args[0]));
    return result;
  });
  const mutations = {
    mkdir: async (...args: Parameters<typeof fs.mkdir>) => {
      fsProbe.beforeMutation();
      return fs.mkdir(...args);
    },
    rename: async (...args: Parameters<typeof fs.rename>) => {
      fsProbe.beforeMutation();
      return fs.rename(...args);
    },
    realpath: async (...args: Parameters<typeof fs.realpath>) => {
      fsProbe.call('realpath', String(args[0]));
      return fsProbe.realpathOverride(String(args[0])) ?? await fs.realpath(...args);
    },
  };
  const counted = {
    lstat: ((...args: Parameters<typeof fs.lstat>) => {
      fsProbe.call('lstat', String(args[0]));
      return fs.lstat(...args);
    }) as typeof fs.lstat,
    readdir: ((...args: Parameters<typeof fs.readdir>) => {
      fsProbe.call('readdir', String(args[0]));
      return fs.readdir(...args);
    }) as typeof fs.readdir,
  };
  return { ...fs, ...mutations, ...counted, readFile: read, default: { ...fs, ...mutations, ...counted, readFile: read } };
});

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => electronMock.homePath),
  },
}));

import { getSettingsPath } from './paths';
import {
  browseLocalDirectories,
  createLocalDirectory,
  createLocalFolder,
  resolveLocalDirectory,
  createLocalNote,
  findLocalNoteId,
  locateLocalNote,
  measureLocalVaultFolder,
  importLocalVaultAttachment,
  moveLocalNote,
  moveLocalFolder,
  readLocalNote,
  readLocalVaultImage,
  revealLocalVaultFolder,
  revealLocalVaultNote,
  revealLocalVaultRoot,
  renameLocalFolder,
  scanLocalVault,
  scanLocalVaultFolder,
  trashLocalNote,
  trashLocalFolder,
  watchLocalVault,
  writeLocalNote,
} from './local-vault-service';

describe('LocalVaultService', () => {
  let homePath = '';
  let vaultPath = '';

  beforeEach(async () => {
    fsProbe.afterRead.mockReset();
    fsProbe.beforeMutation.mockReset();
    fsProbe.realpathOverride.mockReset();
    fsProbe.call.mockReset();
    homePath = await mkdtemp(join(tmpdir(), 'hackdesk-local-home-'));
    vaultPath = await mkdtemp(join(tmpdir(), 'hackdesk-local-vault-'));
    electronMock.homePath = homePath;
    await mkdir(join(homePath, '.hackdesk'), { recursive: true });
    await writeFile(getSettingsPath(), JSON.stringify({
      title: 'HackDesk',
      hackmdApiToken: '',
      localVault: { path: vaultPath },
    }));
  });

  afterEach(async () => {
    await rm(homePath, { force: true, recursive: true });
    await rm(vaultPath, { force: true, recursive: true });
  });

  it('scans markdown notes, ignores hidden metadata, and rebuilds a manifest', async () => {
    await mkdir(join(vaultPath, 'Projects'), { recursive: true });
    await mkdir(join(vaultPath, '.hackdesk'), { recursive: true });
    await writeFile(join(vaultPath, 'Projects', 'Plan.md'), '# Plan');
    await writeFile(join(vaultPath, '.hackdesk', 'Ignored.md'), 'internal');

    const snapshot = await scanLocalVault(vaultPath);
    const manifest = await readFile(join(vaultPath, '.hackdesk', 'manifest.json'), 'utf8');

    expect(snapshot.notes).toHaveLength(1);
    expect(snapshot.notes[0]).toMatchObject({
      title: 'Plan',
      relativePath: 'Projects/Plan.md',
      parentPath: 'Projects',
    });
    expect(snapshot.folders.map((folder) => folder.relativePath)).toEqual(['Projects']);
    expect(manifest).toContain(snapshot.notes[0].id);
  });

  it('scans with filesystem calls per folder and note, not per file or path segment', async () => {
    // Every call is a round trip on a network or FSKit volume, so a scan must not stat the files it
    // skips, walk the tree twice, or check every segment of every note's path.
    await mkdir(join(vaultPath, 'Projects', 'Deep', 'Deeper'), { recursive: true });
    await mkdir(join(vaultPath, 'icons'), { recursive: true });
    for (const name of ['One', 'Two', 'Three']) {
      await writeFile(join(vaultPath, 'Projects', 'Deep', 'Deeper', `${name}.md`), `# ${name}`);
    }
    await writeFile(join(vaultPath, 'Top.md'), '# Top');
    for (let index = 0; index < 20; index += 1) {
      await writeFile(join(vaultPath, 'icons', `icon-${index}.svg`), '<svg/>');
    }
    await scanLocalVault(vaultPath);
    const manifest = await readFile(join(vaultPath, '.hackdesk', 'manifest.json'), 'utf8');
    const root = await realpath(vaultPath);
    fsProbe.call.mockClear();

    const snapshot = await scanLocalVault(vaultPath);

    expect(snapshot.notes).toHaveLength(4);
    expect(snapshot.folders.map((folder) => folder.relativePath)).toEqual(['icons', 'Projects', 'Projects/Deep', 'Projects/Deep/Deeper']);
    // The manifest keeps its order, so an unchanged vault is not rewritten.
    expect(await readFile(join(vaultPath, '.hackdesk', 'manifest.json'), 'utf8')).toBe(manifest);
    const calls = (name: string, matches: (path: string) => boolean = () => true) => (
      fsProbe.call.mock.calls.filter(([callName, path]) => callName === name && matches(path)).length
    );
    expect(calls('lstat', (path) => path.endsWith('.svg'))).toBe(0);
    expect(calls('readdir')).toBe(5);
    // A note is stat'ed before and after its read, and once more before the snapshot is published.
    expect(calls('lstat', (path) => path.endsWith('Three.md'))).toBe(3);
    // Once by the walk and once by the check of the deepest folder, not once per note below it.
    expect(calls('lstat', (path) => path === join(root, 'Projects'))).toBe(2);
    expect(calls('realpath', (path) => path.endsWith('.md'))).toBe(0);
    // Once by the folder check, then once per note to catch a folder swapped for a symlink mid-scan.
    expect(calls('realpath', (path) => path === join(root, 'Projects', 'Deep', 'Deeper'))).toBe(4);
  });

  it('skips notes whose folder is swapped for a symlink after the folder was checked', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'hackdesk-local-outside-'));
    try {
      await mkdir(join(vaultPath, 'Notes'), { recursive: true });
      for (const name of ['One.md', 'Two.md', 'Three.md']) {
        await writeFile(join(vaultPath, 'Notes', name), 'inside');
        await writeFile(join(outside, name), 'outside');
      }
      const folder = join(await realpath(vaultPath), 'Notes');
      let swapped = false;
      // The folder check passes, then the folder is swapped before any of its notes is read.
      fsProbe.realpathOverride.mockImplementation((path) => {
        if (swapped || path !== folder) return undefined;
        swapped = true;
        renameSync(folder, join(vaultPath, 'Moved'));
        symlinkSync(outside, folder, process.platform === 'win32' ? 'junction' : 'dir');
        return folder;
      });

      const snapshot = await scanLocalVault(vaultPath);

      expect(swapped).toBe(true);
      expect(snapshot.notes.map((note) => note.relativePath).sort()).toEqual(['Moved/One.md', 'Moved/Three.md', 'Moved/Two.md']);
      const outsideHash = createHash('sha256').update('outside').digest('hex');
      expect(snapshot.notes.some((note) => note.revision === outsideHash)).toBe(false);
    } finally {
      await rm(outside, { force: true, recursive: true });
    }
  });

  it('creates notes with collision-safe names and preserves stable IDs after reads', async () => {
    const { document: first } = await createLocalNote({ title: 'Untitled', content: 'one' });
    const { document: second } = await createLocalNote({ title: 'Untitled', content: 'two' });
    const reread = await readLocalNote(first.id);

    expect(first.relativePath).toBe('Untitled.md');
    expect(second.relativePath).toBe('Untitled 2.md');
    expect(reread.id).toBe(first.id);
    expect(reread.content).toBe('one');
  });

  it('loads note-relative images, URL-encoded filenames and parent folders without scanning notes', async () => {
    await mkdir(join(vaultPath, 'notes', 'images'), { recursive: true });
    await writeFile(join(vaultPath, 'notes', 'Note.md'), '![Image](images/圖%20%23%25.png)');
    const image = Buffer.from([137, 80, 78, 71]);
    await writeFile(join(vaultPath, 'notes', 'images', '圖 #%.png'), image);
    await writeFile(join(vaultPath, 'shared.jpg'), image);
    const snapshot = await scanLocalVault(vaultPath);
    const context = { vaultId: snapshot.vaultId, noteId: snapshot.notes[0].id, relativePath: 'notes/Note.md' };
    fsProbe.afterRead.mockClear();
    for (const src of ['images/圖%20%23%25.png', './images/圖%20%23%25.png', 'images/圖%20%23%25.png?size=1#preview']) {
      expect(await readLocalVaultImage({ ...context, src })).toEqual({ bytes: new Uint8Array(image), mimeType: 'image/png' });
    }
    await writeFile(join(vaultPath, 'notes', 'my image.png'), image);
    expect((await readLocalVaultImage({ ...context, src: 'my image.png' })).bytes).toEqual(new Uint8Array(image));
    expect((await readLocalVaultImage({ ...context, src: '../shared.jpg' })).mimeType).toBe('image/jpeg');
    expect(fsProbe.afterRead.mock.calls.some(([path]) => path.endsWith('.md'))).toBe(false);
    for (const [name, mimeType] of [['gif', 'image/gif'], ['webp', 'image/webp'], ['svg', 'image/svg+xml']]) {
      await writeFile(join(vaultPath, `image.${name}`), image);
      expect((await readLocalVaultImage({ ...context, src: `../image.${name}` })).mimeType).toBe(mimeType);
    }
  });

  it('rejects unsafe paths, missing or non-image files and oversized images', async () => {
    const { document, snapshot } = await createLocalNote({ title: 'Note' });
    const context = { vaultId: snapshot.vaultId, noteId: document.id, relativePath: document.relativePath };
    await writeFile(join(vaultPath, 'large.png'), '');
    await truncate(join(vaultPath, 'large.png'), 25 * 1024 * 1024 + 1);
    await mkdir(join(vaultPath, 'directory.png'));
    for (const src of ['../outside.png', '%2e%2e/outside.png', '/tmp/image.png', '//server/image.png', 'C:/image.png', 'file:///image.png', 'images\\image.png', '%00.png', '%ZZ.png', '.hackdesk/image.png', '.git/image.png', 'Note.md', 'missing.png', 'directory.png', 'large.png']) {
      await expect(readLocalVaultImage({ ...context, src })).rejects.toThrow();
    }
  });

  it('rejects symlink images and symlink directories', async () => {
    const { document, snapshot } = await createLocalNote({ title: 'Note' });
    const context = { vaultId: snapshot.vaultId, noteId: document.id, relativePath: document.relativePath };
    await writeFile(join(homePath, 'outside.png'), 'outside');
    await symlink(join(homePath, 'outside.png'), join(vaultPath, 'alias.png'), 'file');
    await symlink(homePath, join(vaultPath, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    for (const src of ['alias.png', 'alias/outside.png']) {
      await expect(readLocalVaultImage({ ...context, src })).rejects.toThrow('symbolic links');
    }
  });

  it('rejects stale note paths and vault identities, including a vault forgotten during a read', async () => {
    const { document, snapshot } = await createLocalNote({ title: 'Note' });
    await writeFile(join(vaultPath, 'image.png'), 'image');
    const input = { vaultId: snapshot.vaultId, noteId: document.id, relativePath: document.relativePath, src: 'image.png' };
    for (const change of [{ vaultId: 'old-vault' }, { noteId: 'missing-note' }, { relativePath: 'Old.md' }]) {
      await expect(readLocalVaultImage({ ...input, ...change })).rejects.toThrow('context');
    }
    fsProbe.afterRead.mockImplementation(async path => {
      if (path.endsWith('manifest.json')) {
        await writeFile(getSettingsPath(), JSON.stringify({ localVault: { path: homePath } }));
      }
    });
    await expect(readLocalVaultImage(input)).rejects.toThrow('context');
  });

  it('reads, saves and renames a note in a configured folder that is not active', async () => {
    // Create the note while B is active, then make A active again: B stays configured.
    const otherPath = await mkdtemp(join(tmpdir(), 'hackdesk-local-other-'));
    try {
      const writeVaults = (activeVaultId: string) => writeFile(getSettingsPath(), JSON.stringify({
        title: 'HackDesk',
        hackmdApiToken: '',
        localVault: {
          vaults: [{ id: 'vault-a', path: vaultPath }, { id: 'vault-b', path: otherPath }],
          activeVaultId,
        },
      }));
      await writeVaults('vault-b');
      const { document, snapshot } = await createLocalNote({ title: 'In B', content: 'B body' });
      await writeFile(join(otherPath, 'image.png'), 'image');
      await writeVaults('vault-a');

      expect(await readLocalNote(document.id)).toMatchObject({ id: document.id, content: 'B body' });
      const saved = await writeLocalNote({ noteId: document.id, content: 'B edited', expectedRevision: document.revision });
      expect(saved.snapshot.vaultId).toBe(snapshot.vaultId);
      expect(await readFile(join(otherPath, 'In B.md'), 'utf8')).toBe('B edited');
      const renamed = await writeLocalNote({ noteId: document.id, title: 'Renamed in B', content: 'B edited', expectedRevision: saved.document.revision });
      expect(renamed.document.relativePath).toBe('Renamed in B.md');
      expect(await locateLocalNote(document.id)).toEqual({ vaultId: snapshot.vaultId, relativePath: 'Renamed in B.md' });
      expect(await locateLocalNote('missing-note')).toBeNull();
      const find = (relativePath: string, vaultId = snapshot.vaultId) => findLocalNoteId({ vaultId, relativePath });
      expect(await find('Renamed in B.md')).toBe(document.id);
      // Another program made this one since the last scan.
      await writeFile(join(otherPath, 'Newer.md'), 'Newer');
      expect(await readLocalNote((await find('Newer.md'))!)).toMatchObject({ content: 'Newer' });
      expect(await find('Missing.md')).toBeNull();
      expect(await find('constructor')).toBeNull();
      expect(await find('Renamed in B.md', 'another-folder')).toBeNull();
      await expect(readLocalVaultImage({
        vaultId: snapshot.vaultId, noteId: document.id, relativePath: 'Renamed in B.md', src: 'image.png',
      })).resolves.toMatchObject({ mimeType: 'image/png' });
      // A folder outside the configuration is never searched.
      await expect(readLocalNote('missing-note')).rejects.toThrow();
    } finally {
      await rm(otherPath, { force: true, recursive: true });
    }
  });

  it('creates notes and folders in the folder a call names, not the active one', async () => {
    // Two windows: one shows A while the other made B the app-wide active folder.
    const otherPath = await mkdtemp(join(tmpdir(), 'hackdesk-local-other-'));
    try {
      const writeVaults = (activeVaultId: string) => writeFile(getSettingsPath(), JSON.stringify({
        title: 'HackDesk',
        hackmdApiToken: '',
        localVault: {
          vaults: [{ id: 'vault-a', path: vaultPath }, { id: 'vault-b', path: otherPath }],
          activeVaultId,
        },
      }));
      await writeVaults('vault-b');
      const folderA = await scanLocalVaultFolder('vault-a');

      const { snapshot } = await createLocalNote({ title: 'Written in A', vaultId: folderA.vaultId });
      expect(snapshot.vaultId).toBe(folderA.vaultId);
      expect(await readFile(join(vaultPath, 'Written in A.md'), 'utf8')).toBe('');
      await createLocalFolder({ name: 'Folder in A', vaultId: folderA.vaultId });
      // A folder answers to its own id as well as the one in the settings.
      expect((await scanLocalVaultFolder(folderA.vaultId)).folders.map((folder) => folder.relativePath)).toContain('Folder in A');
      expect(await readdir(otherPath)).not.toContain('Written in A.md');
      // A folder that is no longer configured is never replaced by the active one.
      await expect(createLocalNote({ title: 'Lost', vaultId: 'gone' })).rejects.toThrow('no longer available');
      await expect(scanLocalVaultFolder('gone')).rejects.toThrow('no longer available');
    } finally {
      await rm(otherPath, { force: true, recursive: true });
    }
  });

  it('measures what choosing a folder would scan, and stops at the limit', async () => {
    await mkdir(join(vaultPath, 'notes', 'deep'), { recursive: true });
    await mkdir(join(vaultPath, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(join(vaultPath, 'a.md'), '');
    await writeFile(join(vaultPath, 'notes', 'b.MD'), '');
    await writeFile(join(vaultPath, 'notes', 'deep', 'c.md'), '');
    await writeFile(join(vaultPath, 'notes', 'image.png'), '');
    await writeFile(join(vaultPath, 'node_modules', 'pkg', 'readme.md'), '');

    expect(await measureLocalVaultFolder(vaultPath)).toEqual({ notes: 3, entries: 6, exceedsLimit: false });
    expect(await measureLocalVaultFolder(vaultPath, 3)).toMatchObject({ entries: 3, exceedsLimit: true });
  });

  it('does not return an image that changes during its read', async () => {
    const { document, snapshot } = await createLocalNote({ title: 'Note' });
    const imagePath = join(await realpath(vaultPath), 'image.png');
    await writeFile(imagePath, 'original image');
    let checks = 0;
    fsProbe.realpathOverride.mockImplementation(path => {
      if (path === imagePath && ++checks === 2) writeFileSync(imagePath, 'changed image bytes');
      return undefined;
    });
    await expect(readLocalVaultImage({ vaultId: snapshot.vaultId, noteId: document.id, relativePath: document.relativePath, src: 'image.png' })).rejects.toThrow('Image changed');
  });

  it('preserves IDs for external rename, move and folder rename across scans and reads', async () => {
    const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
    await rename(join(vaultPath, 'Original.md'), join(vaultPath, 'Renamed.md'));
    expect((await scanLocalVault(vaultPath)).notes).toContainEqual(expect.objectContaining({ id: document.id, relativePath: 'Renamed.md' }));
    await mkdir(join(vaultPath, 'Folder'));
    await rename(join(vaultPath, 'Renamed.md'), join(vaultPath, 'Folder', 'Renamed.md'));
    expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(document.id);
    await rename(join(vaultPath, 'Folder'), join(vaultPath, 'Moved'));
    expect((await scanLocalVault(vaultPath)).notes[0]).toMatchObject({ id: document.id, relativePath: 'Moved/Renamed.md' });
    expect(await readLocalNote(document.id)).toMatchObject({ id: document.id, relativePath: 'Moved/Renamed.md', content: 'Body' });
  });

  it('rescans stale manifest paths inside read and write operations before watcher delivery', async () => {
    const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
    await rename(join(vaultPath, 'Original.md'), join(vaultPath, 'Renamed.md'));
    expect(await readLocalNote(document.id)).toMatchObject({ id: document.id, title: 'Renamed' });
    await rename(join(vaultPath, 'Renamed.md'), join(vaultPath, 'Moved.md'));
    const saved = await writeLocalNote({ noteId: document.id, content: 'Draft', expectedRevision: document.revision });
    expect(saved.document).toMatchObject({ id: document.id, relativePath: 'Moved.md', content: 'Draft' });
  });

  it.each(['Body', 'Replacement'])('keeps a moved note ID when its old path is recreated with %s', async (replacement) => {
    const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
    await rename(join(vaultPath, 'Original.md'), join(vaultPath, 'Renamed.md'));
    await writeFile(join(vaultPath, 'Original.md'), replacement);
    const snapshot = await scanLocalVault(vaultPath);
    expect(snapshot.notes.find((note) => note.relativePath === 'Renamed.md')?.id).toBe(document.id);
    expect(snapshot.notes.find((note) => note.relativePath === 'Original.md')?.id).not.toBe(document.id);
    await writeLocalNote({ noteId: document.id, content: 'Draft', expectedRevision: document.revision });
    expect(await readFile(join(vaultPath, 'Renamed.md'), 'utf8')).toBe('Draft');
    expect(await readFile(join(vaultPath, 'Original.md'), 'utf8')).toBe(replacement);
  });

  it('does not confuse identical-content notes, copies, or delete-and-create operations', async () => {
    const { document: a } = await createLocalNote({ title: 'A', content: 'Same' });
    const { document: b } = await createLocalNote({ title: 'B', content: 'Same' });
    await rename(join(vaultPath, 'A.md'), join(vaultPath, 'Renamed.md'));
    await writeFile(join(vaultPath, 'Copy.md'), 'Same');
    const moved = await scanLocalVault(vaultPath);
    expect(moved.notes.find((note) => note.relativePath === 'Renamed.md')?.id).toBe(a.id);
    expect(moved.notes.find((note) => note.relativePath === 'B.md')?.id).toBe(b.id);
    expect(moved.notes.find((note) => note.relativePath === 'Copy.md')?.id).not.toBe(a.id);
    await rm(join(vaultPath, 'Renamed.md'));
    await writeFile(join(vaultPath, 'Replacement.md'), 'Same');
    expect((await scanLocalVault(vaultPath)).notes.find((note) => note.relativePath === 'Replacement.md')?.id).not.toBe(a.id);
  });

  it('never matches hard links or a rename with changed content', async () => {
    const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
    await link(join(vaultPath, 'Original.md'), join(vaultPath, 'Link.md'));
    await scanLocalVault(vaultPath);
    await rename(join(vaultPath, 'Original.md'), join(vaultPath, 'Renamed.md'));
    const snapshot = await scanLocalVault(vaultPath);
    expect(snapshot.notes.find((note) => note.relativePath === 'Renamed.md')?.id).not.toBe(document.id);
    const { document: edited } = await createLocalNote({ title: 'Edited', content: 'Before' });
    await rename(join(vaultPath, 'Edited.md'), join(vaultPath, 'Changed.md'));
    await writeFile(join(vaultPath, 'Changed.md'), 'After');
    expect((await scanLocalVault(vaultPath)).notes.find((note) => note.relativePath === 'Changed.md')?.id).not.toBe(edited.id);
  });

  it('keeps same-path IDs through normal edits and atomic replacement, then uses the refreshed identity for moves', async () => {
    const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
    await writeFile(join(vaultPath, 'Original.md'), 'Edited');
    expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(document.id);
    await writeFile(join(vaultPath, 'replacement.tmp'), 'Atomic');
    await rename(join(vaultPath, 'replacement.tmp'), join(vaultPath, 'Original.md'));
    expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(document.id);
    await rename(join(vaultPath, 'Original.md'), join(vaultPath, 'Moved.md'));
    expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(document.id);
  });

  it.each([undefined, { dev: '0', ino: '0', birthtimeNs: '1' }, { dev: 1, ino: '2', birthtimeNs: '3' }])(
    'does not guess missing or invalid file identities, but fills them on a successful same-path scan: %j', async (identity) => {
      const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
      const path = join(vaultPath, '.hackdesk', 'manifest.json');
      const manifest = JSON.parse(await readFile(path, 'utf8'));
      manifest.notes['Original.md'].fileIdentity = identity;
      await writeFile(path, JSON.stringify(manifest));
      await rename(join(vaultPath, 'Original.md'), join(vaultPath, 'Moved.md'));
      const moved = (await scanLocalVault(vaultPath)).notes[0];
      expect(moved.id).not.toBe(document.id);
      expect(JSON.parse(await readFile(path, 'utf8')).notes['Moved.md'].fileIdentity).toMatchObject({ ino: expect.any(String), birthtimeNs: expect.any(String) });
      await rename(join(vaultPath, 'Moved.md'), join(vaultPath, 'Again.md'));
      expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(moved.id);
    },
  );

  it('upgrades legacy manifest entries without changing IDs', async () => {
    const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
    const path = join(vaultPath, '.hackdesk', 'manifest.json');
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    delete manifest.notes['Original.md'].fileIdentity;
    await writeFile(path, JSON.stringify(manifest));
    expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(document.id);
    await rename(join(vaultPath, 'Original.md'), join(vaultPath, 'Moved.md'));
    expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(document.id);
  });

  it('skips an oversized Markdown file without hiding the rest of the vault, and keeps its ID', async () => {
    const { document: normal } = await createLocalNote({ title: 'Normal', content: 'Body' });
    const { document: big } = await createLocalNote({ title: 'Big', content: 'Small for now' });
    const bigPath = join(vaultPath, big.relativePath);
    await writeFile(bigPath, 'x'.repeat(10 * 1024 * 1024 + 1));
    fsProbe.afterRead.mockClear();

    const snapshot = await scanLocalVault(vaultPath);
    expect(snapshot.notes.map((note) => note.id)).toEqual([normal.id]);
    expect(snapshot.skippedFiles).toEqual([{ relativePath: 'Big.md', reason: 'Larger than 10 MiB' }]);
    // The oversized file is never read.
    expect(fsProbe.afterRead.mock.calls.map(([path]) => path)).not.toContain(bigPath);
    await expect(readLocalNote(big.id)).rejects.toThrow('Markdown file exceeds 10 MiB: Big.md');

    await writeFile(bigPath, 'Small again');
    const restored = await scanLocalVault(vaultPath);
    expect(restored.notes.find((note) => note.relativePath === 'Big.md')?.id).toBe(big.id);
    expect(restored.skippedFiles).toEqual([]);
    await expect(readLocalNote(big.id)).resolves.toMatchObject({ content: 'Small again' });
  });

  it('retries an unstable scan once and never writes a partial manifest', async () => {
    const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
    const path = join(vaultPath, '.hackdesk', 'manifest.json');
    const before = await readFile(path, 'utf8');
    let reads = 0;
    fsProbe.afterRead.mockImplementation(async (path) => {
      // Change the size each time: Windows mtime can repeat within one clock tick.
      if (path.endsWith('Original.md')) await writeFile(path, `External ${'x'.repeat(++reads)}`);
    });
    await expect(scanLocalVault(vaultPath)).rejects.toThrow('changed during scanning');
    expect(reads).toBe(2);
    expect(await readFile(path, 'utf8')).toBe(before);
    fsProbe.afterRead.mockReset();
    expect((await scanLocalVault(vaultPath)).notes[0].id).toBe(document.id);
  });

  it('bounds overlapping file reads while still scanning every note', async () => {
    for (let i = 0; i < 32; i++) await writeFile(join(vaultPath, `Note-${i}.md`), `Body ${i}`);
    let active = 0;
    let peak = 0;
    fsProbe.afterRead.mockImplementation(async (path) => {
      if (!path.endsWith('.md')) return;
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
    });
    const snapshot = await scanLocalVault(vaultPath);
    expect(snapshot.notes).toHaveLength(32);
    expect(peak).toBeLessThanOrEqual(16);
    expect(active).toBe(0);
  });

  it('drains started reads before a failed scan releases the vault queue', async () => {
    for (let i = 0; i < 8; i++) await writeFile(join(vaultPath, `Note-${i}.md`), `Body ${i}`);
    const manifestPath = join(vaultPath, '.hackdesk', 'manifest.json');
    await scanLocalVault(vaultPath);
    const manifest = await readFile(manifestPath, 'utf8');
    let active = 0;
    let activeAtFailure = -1;
    let signalStarted!: () => void;
    let releaseReads!: () => void;
    const allStarted = new Promise<void>((resolve) => { signalStarted = resolve; });
    const released = new Promise<void>((resolve) => { releaseReads = resolve; });
    fsProbe.afterRead.mockImplementation(async (path) => {
      if (!path.endsWith('.md')) return;
      if (++active === 8) signalStarted();
      try {
        if (path.endsWith('Note-0.md')) {
          await allStarted;
          throw new Error('fixture read failure');
        }
        await released;
      } finally {
        active--;
      }
    });
    const failed = scanLocalVault(vaultPath).catch((error: unknown) => {
      activeAtFailure = active;
      return error;
    });
    try {
      await allStarted;
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      releaseReads();
    }
    expect(await failed).toEqual(new Error('fixture read failure'));
    expect(activeAtFailure).toBe(0);
    expect(await readFile(manifestPath, 'utf8')).toBe(manifest);
    fsProbe.afterRead.mockReset();
    expect((await scanLocalVault(vaultPath)).notes).toHaveLength(8);
  });

  it('rejects stale writes when the file changed on disk', async () => {
    const { document: note } = await createLocalNote({ title: 'Draft', content: 'base' });
    await writeFile(join(vaultPath, note.relativePath), 'external');

    await expect(writeLocalNote({
      noteId: note.id,
      content: 'mine',
      expectedRevision: note.revision,
    })).rejects.toThrow('File changed on disk');
  });

  it('takes a file that already has the very text as written', async () => {
    const { document: note } = await createLocalNote({ title: 'Draft', content: 'base' });
    await writeFile(join(vaultPath, note.relativePath), 'mine');
    const { document } = await writeLocalNote({ noteId: note.id, content: 'mine', expectedRevision: note.revision });
    expect(document.content).toBe('mine');
    await expect(writeLocalNote({ noteId: note.id, content: 'next', expectedRevision: document.revision })).resolves.toMatchObject({ document: { content: 'next' } });
  });

  it('writes atomically when the expected revision matches', async () => {
    const { document: note } = await createLocalNote({ title: 'Draft', content: 'base' });
    const { document: updated } = await writeLocalNote({
      noteId: note.id,
      content: 'next',
      expectedRevision: note.revision,
    });

    expect(updated.content).toBe('next');
    await expect(readFile(join(vaultPath, note.relativePath), 'utf8')).resolves.toBe('next');
  });

  it('saves a changed title and content in one operation', async () => {
    const { document: note } = await createLocalNote({ title: 'Draft', content: 'base' });
    const { document: updated } = await writeLocalNote({
      noteId: note.id,
      title: 'Renamed',
      content: 'next',
      expectedRevision: note.revision,
    });

    expect(updated).toMatchObject({
      id: note.id,
      title: 'Renamed',
      relativePath: 'Renamed.md',
      content: 'next',
    });
    await expect(readFile(join(vaultPath, 'Draft.md'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(vaultPath, 'Renamed.md'), 'utf8')).resolves.toBe('next');
  });

  it('does not rename a note when its content cannot be written', async () => {
    const { document: note } = await createLocalNote({ title: 'Draft', content: 'base' });

    await expect(writeLocalNote({
      noteId: note.id,
      title: 'Renamed',
      content: 'x'.repeat(10 * 1024 * 1024 + 1),
      expectedRevision: note.revision,
    })).rejects.toThrow('cannot exceed 10 MiB');

    await expect(readFile(join(vaultPath, 'Draft.md'), 'utf8')).resolves.toBe('base');
    await expect(readFile(join(vaultPath, 'Renamed.md'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('moves deleted notes to the provided trash implementation', async () => {
    const { document: note } = await createLocalNote({ title: 'Delete me', content: 'bye' });
    const trashItem = vi.fn(async (path: string) => {
      await rm(path, { force: true });
    });

    const snapshot = await trashLocalNote({ noteId: note.id }, trashItem);
    const canonicalVaultPath = await realpath(vaultPath);

    expect(trashItem).toHaveBeenCalledWith(join(canonicalVaultPath, note.relativePath));
    expect(snapshot.notes).toHaveLength(0);
  });

  it('reveals only paths inside a local vault', async () => {
    await mkdir(join(vaultPath, 'Projects'), { recursive: true });
    const { document: note, snapshot: { vaultId } } = await createLocalNote({ title: 'Reveal me', parentPath: 'Projects', content: 'hello' });
    const openPath = vi.fn(async () => '');
    const showItemInFolder = vi.fn();

    await revealLocalVaultRoot(vaultId, openPath);
    await revealLocalVaultNote(note.id, showItemInFolder);
    await revealLocalVaultFolder({ vaultId, relativePath: 'Projects' }, showItemInFolder);
    const canonicalVaultPath = await realpath(vaultPath);

    expect(openPath).toHaveBeenCalledWith(canonicalVaultPath);
    expect(showItemInFolder).toHaveBeenCalledWith(join(canonicalVaultPath, note.relativePath));
    expect(showItemInFolder).toHaveBeenCalledWith(join(canonicalVaultPath, 'Projects'));
    await expect(revealLocalVaultFolder({ vaultId, relativePath: '../outside' }, showItemInFolder)).rejects.toThrow('outside the local vault');
  });

  it('imports attachments beside the note and returns an encoded relative link', async () => {
    await mkdir(join(vaultPath, 'Projects'), { recursive: true });
    const { document: note } = await createLocalNote({ title: 'With image', parentPath: 'Projects', content: 'hello' });

    const { attachment: first } = await importLocalVaultAttachment({
      noteId: note.id,
      fileName: 'My Diagram.png',
      mimeType: 'image/png',
      bytes: new TextEncoder().encode('image-one').buffer,
    });
    const { attachment: second } = await importLocalVaultAttachment({
      noteId: note.id,
      fileName: 'My Diagram.png',
      mimeType: 'image/png',
      bytes: new TextEncoder().encode('image-two').buffer,
    });

    expect(first).toEqual({
      link: 'attachments/My%20Diagram.png',
      relativePath: 'Projects/attachments/My Diagram.png',
    });
    expect(second).toEqual({
      link: 'attachments/My%20Diagram%202.png',
      relativePath: 'Projects/attachments/My Diagram 2.png',
    });
    await expect(readFile(join(vaultPath, first.relativePath), 'utf8')).resolves.toBe('image-one');
    await expect(readFile(join(vaultPath, second.relativePath), 'utf8')).resolves.toBe('image-two');
  });

  it('fails explicitly when the manifest is corrupt', async () => {
    await mkdir(join(vaultPath, '.hackdesk'), { recursive: true });
    await writeFile(join(vaultPath, '.hackdesk', 'manifest.json'), '{broken', 'utf8');

    await expect(scanLocalVault(vaultPath)).rejects.toThrow();
  });

  it('returns the created folder identity when another parent has the same folder name', async () => {
    await mkdir(join(vaultPath, 'Archive', 'Design-Specs'), { recursive: true });
    await mkdir(join(vaultPath, 'Projects'), { recursive: true });

    const { folder, snapshot } = await createLocalFolder({
      parentPath: 'Projects',
      name: 'Design/Specs',
    });

    expect(folder).toMatchObject({
      id: 'local-folder:Projects/Design-Specs',
      name: 'Design-Specs',
      relativePath: 'Projects/Design-Specs',
      parentPath: 'Projects',
    });
    expect(snapshot.folders.filter((candidate) => candidate.name === 'Design-Specs')).toHaveLength(2);
  });

  it('rejects ignored folder names before changing the filesystem', async () => {
    await expect(createLocalFolder({ name: ' node_modules ' })).rejects.toThrow('reserved by the local vault');
    await expect(realpath(join(vaultPath, 'node_modules'))).rejects.toMatchObject({ code: 'ENOENT' });

    await mkdir(join(vaultPath, 'Projects'));
    await expect(renameLocalFolder({ relativePath: 'Projects', name: '.git' })).rejects.toThrow('reserved by the local vault');
    await expect(realpath(join(vaultPath, 'Projects'))).resolves.toEqual(expect.any(String));
    await expect(realpath(join(vaultPath, '.git'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['', '/', '.', 'Projects/..', 'Projects\\..'])('rejects root folder mutations for %j before changing files', async (relativePath) => {
    const { document } = await createLocalNote({ title: 'Stable', content: 'Body' });
    const manifestPath = join(vaultPath, '.hackdesk', 'manifest.json');
    const manifest = await readFile(manifestPath, 'utf8');
    const entries = await readdir(vaultPath);
    const mutation = fsProbe.beforeMutation.mockClear().mockImplementation(() => { throw new Error('Unexpected filesystem mutation'); });
    const trash = vi.fn(async (_path: string) => {});

    await expect(renameLocalFolder({ relativePath, name: 'Renamed' })).rejects.toThrow();
    await expect(moveLocalFolder({ relativePath, parentPath: 'New/Target' })).rejects.toThrow();
    await expect(trashLocalFolder({ relativePath }, trash)).rejects.toThrow();

    expect(mutation).not.toHaveBeenCalled();
    expect(trash).not.toHaveBeenCalled();
    expect(await readdir(vaultPath)).toEqual(entries);
    expect(await readFile(join(vaultPath, document.relativePath), 'utf8')).toBe('Body');
    expect(await readFile(manifestPath, 'utf8')).toBe(manifest);
  });

  it.each(['.', '..', ' . ', ' .. '])('rejects reserved folder name %j before creating or renaming', async (name) => {
    await mkdir(join(vaultPath, 'Projects'));
    const mutation = fsProbe.beforeMutation.mockClear().mockImplementation(() => { throw new Error('Unexpected filesystem mutation'); });

    await expect(createLocalFolder({ name })).rejects.toThrow('reserved by the local vault');
    await expect(createLocalFolder({ name, parentPath: 'Projects' })).rejects.toThrow('reserved by the local vault');
    await expect(renameLocalFolder({ relativePath: 'Projects', name })).rejects.toThrow('reserved by the local vault');

    expect(mutation).not.toHaveBeenCalled();
    expect(await readdir(vaultPath)).toEqual(['Projects']);
  });

  it('rejects a child path that resolves to the canonical vault root', async () => {
    await mkdir(join(vaultPath, 'Alias'));
    await mkdir(join(vaultPath, 'Other'));
    const canonicalRoot = await realpath(vaultPath);
    fsProbe.realpathOverride.mockImplementation((path) => (
      path === join(canonicalRoot, 'Alias') ? canonicalRoot : undefined
    ));
    const mutation = fsProbe.beforeMutation.mockClear().mockImplementation(() => { throw new Error('Unexpected filesystem mutation'); });
    const trash = vi.fn(async (_path: string) => {});

    await expect(createLocalFolder({ name: 'Alias' })).rejects.toThrow('root cannot be modified');
    await expect(renameLocalFolder({ relativePath: 'Alias', name: 'Renamed' })).rejects.toThrow('root cannot be modified');
    await expect(renameLocalFolder({ relativePath: 'Other', name: 'Alias' })).rejects.toThrow('root cannot be modified');
    await expect(moveLocalFolder({ relativePath: 'Alias', parentPath: 'New' })).rejects.toThrow('root cannot be modified');
    await expect(trashLocalFolder({ relativePath: 'Alias' }, trash)).rejects.toThrow('root cannot be modified');

    expect(mutation).not.toHaveBeenCalled();
    expect(trash).not.toHaveBeenCalled();
    expect(await readdir(vaultPath)).toEqual(['Alias', 'Other']);
  });

  it('rejects dot segments in mutation parent paths before changing files', async () => {
    const { document } = await createLocalNote({ title: 'Stable', parentPath: 'Projects', content: 'Body' });
    const mutation = fsProbe.beforeMutation.mockClear().mockImplementation(() => { throw new Error('Unexpected filesystem mutation'); });

    for (const parentPath of ['.', 'Projects/..', 'Projects\\..']) {
      await expect(createLocalNote({ title: 'New', parentPath })).rejects.toThrow();
      await expect(createLocalFolder({ name: 'New', parentPath })).rejects.toThrow();
      await expect(moveLocalNote({ noteId: document.id, parentPath })).rejects.toThrow();
      await expect(moveLocalFolder({ relativePath: 'Projects', parentPath })).rejects.toThrow();
    }

    expect(mutation).not.toHaveBeenCalled();
    expect(await readFile(join(vaultPath, document.relativePath), 'utf8')).toBe('Body');
  });

  it('allows creating at the root and moving children into it', async () => {
    const { folder } = await createLocalFolder({ name: 'Projects', parentPath: null });
    await createLocalFolder({ name: 'Nested', parentPath: folder.relativePath });
    const { document } = await createLocalNote({ title: 'Stable', parentPath: 'Projects/Nested', content: 'Body' });

    const snapshot = await moveLocalFolder({ relativePath: 'Projects/Nested', parentPath: null });
    expect(snapshot.notes).toContainEqual(expect.objectContaining({ id: document.id, relativePath: 'Nested/Stable.md' }));
    const moved = await moveLocalNote({ noteId: document.id, parentPath: null });
    expect(moved.document).toMatchObject({ id: document.id, relativePath: 'Stable.md', content: 'Body' });

    const trash = vi.fn(async (path: string) => rm(path, { recursive: true }));
    await trashLocalFolder({ relativePath: 'Nested' }, trash);
    expect(trash).toHaveBeenCalledWith(join(await realpath(vaultPath), 'Nested'));
    expect(await readLocalNote(document.id)).toMatchObject({ relativePath: 'Stable.md', content: 'Body' });
  });

  it('preserves descendant note ids when a folder is renamed', async () => {
    await mkdir(join(vaultPath, 'Projects', 'Nested'), { recursive: true });
    await mkdir(join(vaultPath, 'Archive', 'Renamed'), { recursive: true });
    const { document: note } = await createLocalNote({ title: 'Stable', parentPath: 'Projects/Nested', content: 'Body' });

    const { folder, snapshot } = await renameLocalFolder({ relativePath: 'Projects', name: 'Renamed' });

    expect(folder).toMatchObject({ id: 'local-folder:Renamed', relativePath: 'Renamed' });
    expect(snapshot.notes).toContainEqual(expect.objectContaining({
      id: note.id,
      relativePath: 'Renamed/Nested/Stable.md',
    }));
  });

  it('serializes scans and manifest mutations for the same vault', async () => {
    const { document: original } = await createLocalNote({ title: 'Original', content: 'Body' });

    const [, renamed, created] = await Promise.all([
      scanLocalVault(vaultPath),
      writeLocalNote({
        noteId: original.id,
        title: 'Renamed',
        content: 'Body',
        expectedRevision: original.revision,
      }),
      createLocalNote({ title: 'Second', content: 'Other' }),
    ]);
    const finalSnapshot = await scanLocalVault(vaultPath);

    expect(renamed.document.id).toBe(original.id);
    expect(finalSnapshot.notes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: original.id, relativePath: 'Renamed.md' }),
      expect.objectContaining({ id: created.document.id, relativePath: 'Second.md' }),
    ]));
  });

  it('continues queued vault operations after an earlier operation fails', async () => {
    const { document: note } = await createLocalNote({ title: 'Draft', content: 'base' });
    await writeFile(join(vaultPath, note.relativePath), 'external');

    const [failedWrite, created] = await Promise.allSettled([
      writeLocalNote({
        noteId: note.id,
        content: 'mine',
        expectedRevision: note.revision,
      }),
      createLocalNote({ title: 'After failure', content: 'saved' }),
    ]);

    expect(failedWrite.status).toBe('rejected');
    expect(created.status).toBe('fulfilled');
    const finalSnapshot = await scanLocalVault(vaultPath);
    expect(finalSnapshot.notes).toContainEqual(expect.objectContaining({
      title: 'After failure',
    }));
  });

  it('ignores scanner-excluded directories without scheduling a scan', async () => {
    vi.useFakeTimers();
    let notify!: (eventType: string, filename: string | Buffer | null) => void;
    const onChange = vi.fn();
    const watcher = watchLocalVault(vaultPath, onChange, (_path, _options, listener) => {
      notify = listener;
      return { close: vi.fn(), on: vi.fn() } as never;
    });
    try {
      for (const filename of [
        '.git/index', 'Projects/.git/HEAD', 'Projects\\.git\\HEAD',
        'node_modules/package/index.js', 'Projects\\node_modules\\package\\index.js',
        '.hackdesk/manifest.json', Buffer.from('Projects/.hackdesk/manifest.json'),
      ]) {
        notify('change', filename);
        expect(vi.getTimerCount()).toBe(0);
      }
      watcher.pause();
      notify('change', '.git/index');
      watcher.resume();
      // Flush any unexpected resume-triggered scan before checking notifications.
      await scanLocalVault(vaultPath);
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      watcher.close();
      vi.useRealTimers();
    }
  });

  it.each([
    'External.md', 'Projects\\External.md', Buffer.from('External.md'),
    '.github/Notes.md', 'node_modules.md', 'Projects/my-node_modules/Notes.md',
    null, '', Buffer.alloc(0),
  ])('keeps conservative debounced scans for event filename %s', async (filename) => {
    await writeFile(join(vaultPath, 'External.md'), '# External');
    vi.useFakeTimers();
    let notify!: (eventType: string, filename: string | Buffer | null) => void;
    let resolveChange!: (snapshot: Awaited<ReturnType<typeof scanLocalVault>>) => void;
    const changed = new Promise<Awaited<ReturnType<typeof scanLocalVault>>>((resolve) => {
      resolveChange = resolve;
    });
    const watcher = watchLocalVault(vaultPath, resolveChange, (_path, _options, listener) => {
      notify = listener;
      return { close: vi.fn(), on: vi.fn() } as never;
    });
    try {
      notify('change', filename);
      await vi.advanceTimersByTimeAsync(149);
      expect(vi.getTimerCount()).toBe(1);
      notify('rename', filename);
      await vi.advanceTimersByTimeAsync(149);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(changed).resolves.toMatchObject({
        notes: [expect.objectContaining({ title: 'External' })],
      });
    } finally {
      watcher.close();
      vi.useRealTimers();
    }
  });

  it('refreshes once after filesystem events arrive while the watcher is paused', async () => {
    let notify: ((eventType: string, filename: string | Buffer | null) => void) | undefined;
    let resolveChange!: (snapshot: Awaited<ReturnType<typeof scanLocalVault>>) => void;
    const changed = new Promise<Awaited<ReturnType<typeof scanLocalVault>>>((resolve) => {
      resolveChange = resolve;
    });
    const close = vi.fn();
    const watcher = watchLocalVault(
      vaultPath,
      resolveChange,
      (_path, _options, listener) => {
        notify = listener;
        return { close, on: vi.fn() } as never;
      },
    );

    watcher.pause();
    await writeFile(join(vaultPath, 'External.md'), '# External');
    notify?.('change', 'External.md');
    watcher.resume();

    await expect(changed).resolves.toMatchObject({
      notes: [expect.objectContaining({ title: 'External' })],
    });
    watcher.close();
  });

  it('rejects mutations through a symlink inside the vault', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'hackdesk-outside-'));
    try {
      await symlink(outside, join(vaultPath, 'escape'));
      await expect(createLocalNote({ title: 'Escape', parentPath: 'escape', content: 'Body' }))
        .rejects.toThrow('symbolic links');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('rejects linked destinations before creating directories or moving notes', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'hackdesk-outside-'));
    try {
      const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
      const manifest = await readFile(join(vaultPath, '.hackdesk', 'manifest.json'), 'utf8');
      await symlink(outside, join(vaultPath, 'escape'), 'junction');
      await expect(createLocalNote({ title: 'Escape', parentPath: 'escape/new', content: 'Body' })).rejects.toThrow();
      await expect(moveLocalNote({ noteId: document.id, parentPath: 'escape/new' })).rejects.toThrow();
      await expect(createLocalFolder({ parentPath: 'escape', name: 'New' })).rejects.toThrow();
      expect(await readdir(outside)).toEqual([]);
      expect(await readFile(join(vaultPath, 'Original.md'), 'utf8')).toBe('Body');
      expect(await readFile(join(vaultPath, '.hackdesk', 'manifest.json'), 'utf8')).toBe(manifest);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it('rejects a linked attachment directory without writing outside the vault', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'hackdesk-outside-'));
    try {
      const { document } = await createLocalNote({ title: 'Original', content: 'Body' });
      await symlink(outside, join(vaultPath, 'attachments'), 'junction');
      await expect(importLocalVaultAttachment({ noteId: document.id, fileName: 'image.png', mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]).buffer }))
        .rejects.toThrow('Local vault paths cannot traverse symbolic links.');
      expect(await readdir(outside)).toEqual([]);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it('rejects linked manifest storage without changing external metadata', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'hackdesk-outside-'));
    try {
      await symlink(outside, join(vaultPath, '.hackdesk'), 'junction');
      await writeFile(join(vaultPath, 'Original.md'), 'Body');
      await expect(scanLocalVault(vaultPath)).rejects.toThrow();
      expect(await readdir(outside)).toEqual([]);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it('rejects symlink aliases inside the vault and linked folder deletion', async () => {
    await mkdir(join(vaultPath, 'Real'));
    await writeFile(join(vaultPath, 'Real', 'Original.md'), 'Body');
    await symlink(join(vaultPath, 'Real'), join(vaultPath, 'Alias'), 'junction');
    const trash = vi.fn();
    await expect(createLocalFolder({ parentPath: 'Alias', name: 'New' })).rejects.toThrow('symbolic links');
    await expect(trashLocalFolder({ relativePath: 'Alias' }, trash)).rejects.toThrow('symbolic links');
    expect(trash).not.toHaveBeenCalled();
    await expect(moveLocalFolder({ relativePath: 'Real', parentPath: 'Alias/nested' })).rejects.toThrow('symbolic links');
    expect(await readdir(join(vaultPath, 'Real'))).toEqual(['Original.md']);
  });

  it('does not recreate a missing configured vault path', async () => {
    await rm(vaultPath, { force: true, recursive: true });

    await expect(scanLocalVault(vaultPath)).rejects.toThrow();
    await expect(createLocalNote({ title: 'Nope' })).rejects.toThrow();
  });

  it('browses folders for the in-app picker, resolving links and sorting dotfiles last', async () => {
    await mkdir(join(vaultPath, 'Projects'), { recursive: true });
    await mkdir(join(vaultPath, '.hidden'), { recursive: true });
    await writeFile(join(vaultPath, 'note.md'), '# Note');
    await symlink(join(vaultPath, 'Projects'), join(vaultPath, 'Alias'));

    const listing = await browseLocalDirectories(vaultPath);
    expect(listing.path).toBe(await realpath(vaultPath));
    expect(listing.parent).toBe(await realpath(join(vaultPath, '..')));
    expect(listing.entries.map((entry) => entry.name)).toEqual(['Alias', 'Projects', '.hidden']);
    expect(listing.entries.find((entry) => entry.name === 'Projects')).toMatchObject({ hasSubdirectories: false });
    expect(listing.entries.find((entry) => entry.name === 'Alias')).toMatchObject({ hasSubdirectories: false });

    await writeFile(join(vaultPath, 'Projects', 'Plan.md'), '# Plan');
    expect((await browseLocalDirectories(join(vaultPath, 'Projects'))).entries).toEqual([]);
    const nested = await browseLocalDirectories(join(vaultPath, 'Projects', '..', 'Projects'));
    expect(nested.path).toBe(await realpath(join(vaultPath, 'Projects')));
    expect(nested.entries).toEqual([]);

    const withChild = await browseLocalDirectories(vaultPath);
    expect(withChild.entries.find((entry) => entry.name === 'Projects')).toMatchObject({ hasSubdirectories: false });
    await mkdir(join(vaultPath, 'Projects', 'Deep'));
    expect((await browseLocalDirectories(vaultPath)).entries.find((entry) => entry.name === 'Projects')).toMatchObject({ hasSubdirectories: true });
  });

  it('rejects picker paths that are not openable folders', async () => {
    await expect(resolveLocalDirectory('relative/path')).rejects.toThrow('absolute');
    await expect(resolveLocalDirectory(join(vaultPath, 'missing'))).rejects.toThrow('no longer exists');
    await writeFile(join(vaultPath, 'note.md'), '# Note');
    await expect(resolveLocalDirectory(join(vaultPath, 'note.md'))).rejects.toThrow('not a folder');
    await expect(browseLocalDirectories(join(vaultPath, 'note.md'))).rejects.toThrow('not a folder');
  });

  it('creates one folder for the in-app picker and rejects the rest', async () => {
    const { path } = await createLocalDirectory(vaultPath, 'New Vault');
    expect(path).toBe(join(await realpath(vaultPath), 'New Vault'));
    expect((await browseLocalDirectories(vaultPath)).entries.some((entry) => entry.name === 'New Vault')).toBe(true);

    await expect(createLocalDirectory(vaultPath, 'New Vault')).rejects.toThrow('already exists');
    await expect(createLocalDirectory(vaultPath, '')).rejects.toThrow('cannot be used');
    await expect(createLocalDirectory(vaultPath, '../escape')).rejects.toThrow('cannot be used');
    await expect(createLocalDirectory(join(vaultPath, 'missing'), 'New')).rejects.toThrow('no longer exists');
  });
});
