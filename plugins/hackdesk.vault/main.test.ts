import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BuiltInMainApi, SettingsFolder, WorkspaceProvider } from '@hackdesk/plugin/main/proposed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import startVault from './main';
import { watchVault, type VaultWatcher } from './watch';

vi.mock('./watch', () => ({
  watchVault: vi.fn<typeof watchVault>(() => ({ close: vi.fn(), pause: vi.fn(), resume: vi.fn() })),
}));

/** What follows each folder, in the order they were read. */
const watchers = () => vi.mocked(watchVault).mock.results.map(({ value }) => value as { [Name in keyof VaultWatcher]: ReturnType<typeof vi.fn> });

let root: string;
let settings: SettingsFolder[];
let vault: WorkspaceProvider;
let stop: () => void;
const changed = vi.fn();
const files = { trash: vi.fn(async (path: string) => rm(path, { recursive: true })), show: vi.fn(), copy: vi.fn(async () => undefined), open: vi.fn(async () => undefined) };

beforeEach(async () => {
  vi.clearAllMocks();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-vault-')));
  settings = ['a', 'b'].map((name) => ({ id: `stored-${name}`, path: join(root, name) }));
  for (const { path } of settings) await mkdir(path);
  await writeFile(join(root, 'a', 'One.md'), 'First');
  startVault({
    onStop: (callback) => { stop = callback as () => void; },
    storage: null as never,
    commands: { handle: vi.fn() },
    proposed: {
      app: null as never,
      hackmd: null as never,
      fetch: null as never,
      microphone: null as never,
      processes: null as never,
      files,
      folders: { list: async () => settings },
      log: vi.fn(),
      providers: { register: (_scheme, provider) => { vault = provider; return { changed }; }, registerNotes: vi.fn() },
    },
  } satisfies BuiltInMainApi);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('the Local Vault', () => {
  it('gives what a folder holds, by its id in Settings or its own', async () => {
    await mkdir(join(root, 'a', 'Plans', 'Old'), { recursive: true });
    await writeFile(join(root, 'a', 'Plans', 'Two.md'), 'Second');
    const lists = await vault.list('stored-a');
    expect(lists.workspace).toBe(await vault.getWorkspace('stored-a'));
    expect(lists.notes.map(({ title, path, folder }) => [title, path, folder]).sort()).toEqual([
      ['One', 'One.md', null], ['Two', 'Plans/Two.md', 'local-folder:Plans'],
    ]);
    expect(lists.folders.map(({ id, name, parent }) => [id, name, parent])).toEqual([
      ['local-folder:Plans', 'Plans', null], ['local-folder:Plans/Old', 'Old', 'local-folder:Plans'],
    ]);
    expect(await vault.list(lists.workspace)).toEqual(lists);
    expect(await vault.getWorkspace('stored-gone')).toBeNull();
  });

  it('follows a folder once it was read, and tells of what others change', async () => {
    const lists = await vault.list('stored-a');
    await vault.list('stored-a');
    expect(watchVault).toHaveBeenCalledExactlyOnceWith(join(root, 'a'), expect.any(Function), expect.any(Function));
    expect(changed).not.toHaveBeenCalled();
    vi.mocked(watchVault).mock.calls[0][1]({ vaultId: lists.workspace, rootPath: join(root, 'a'), notes: [], folders: [], skippedFiles: [] });
    expect(changed).toHaveBeenCalledExactlyOnceWith({ workspace: lists.workspace, notes: [], folders: [], skippedFiles: [] });
    stop();
    expect(watchers()[0].close).toHaveBeenCalledOnce();
  });

  it('follows no folder that cannot be read', async () => {
    await expect(vault.list('stored-gone')).rejects.toThrow('no longer available');
    await expect(vault.openFolder(join(root, 'gone'))).rejects.toThrow();
    expect(watchVault).not.toHaveBeenCalled();
  });

  it('follows a folder before it is in Settings, and measures one without following it', async () => {
    settings = [];
    expect(await vault.measureFolder(join(root, 'a'))).toEqual({ notes: 1, exceedsLimit: false, limit: 20_000 });
    expect(watchVault).not.toHaveBeenCalled();
    expect((await vault.openFolder(join(root, 'a'))).notes).toHaveLength(1);
    expect(watchVault).toHaveBeenCalledOnce();
  });

  it('changes notes and folders, and gives what the folder holds then', async () => {
    const { workspace, notes: [{ id, revision }] } = await vault.list('stored-a');
    const written = await vault.write(id, { title: 'Renamed', text: 'Edited', revision });
    expect(written).toMatchObject({ note: { id, title: 'Renamed', path: 'Renamed.md' }, text: 'Edited', lists: { workspace, notes: [{ id, title: 'Renamed' }] } });
    expect(await vault.read(id)).toEqual({ title: 'Renamed', text: 'Edited', revision: written.note.revision });

    const plans = await vault.createFolder(workspace, { name: 'Plans', parent: null });
    expect(plans).toMatchObject({ id: 'local-folder:Plans', lists: { folders: [{ name: 'Plans' }] } });
    expect((await vault.moveNote(id, plans.id)).note).toMatchObject({ folder: plans.id, path: 'Plans/Renamed.md' });
    expect(await vault.locate(id)).toEqual({ workspace, path: 'Plans/Renamed.md' });
    expect(await vault.find(workspace, 'Plans/Renamed.md')).toBe(id);
    const made = await vault.create(workspace, { title: 'New', text: 'Text', folder: plans.id });
    expect(made.note).toMatchObject({ title: 'New', path: 'Plans/New.md' });

    const image = { fileName: 'a.png', mimeType: 'image/png', bytes: new Uint8Array([1, 2]).buffer };
    const { link, lists } = await vault.addImage(id, image);
    expect(link).toBe('attachments/a.png');
    expect(lists.folders.map(({ name }) => name)).toEqual(['Plans', 'attachments']);
    expect(await vault.readImage({ workspace, id, path: 'Plans/Renamed.md', link })).toEqual({ bytes: new Uint8Array([1, 2]), mimeType: 'image/png' });

    expect(await vault.updateFolder(workspace, plans.id, { name: 'Ideas' })).toMatchObject({ id: 'local-folder:Ideas' });
    const { id: archive } = await vault.createFolder(workspace, { name: 'Archive', parent: null });
    expect((await vault.moveFolder(workspace, 'local-folder:Ideas', archive)).lists.notes.map(({ path }) => path).sort()).toEqual(['Archive/Ideas/New.md', 'Archive/Ideas/Renamed.md']);
    expect((await vault.delete(made.note.id)).lists.notes).toHaveLength(1);
    expect((await vault.deleteFolder(workspace, archive)).lists).toMatchObject({ notes: [], folders: [] });
    expect(files.trash.mock.calls).toEqual([[join(root, 'a', 'Archive', 'Ideas', 'New.md')], [join(root, 'a', 'Archive')]]);
    // Whoever asked for a change tells of it.
    expect(changed).not.toHaveBeenCalled();
  });

  it('keeps only its own folders apart from others', async () => {
    const { workspace } = await vault.list('stored-a');
    await expect(vault.deleteFolder(workspace, 'folder-1')).rejects.toThrow('not in the Local Vault');
    await expect(vault.revealFolder(workspace, 'folder-1')).rejects.toThrow('not in the Local Vault');
    expect(files.trash).not.toHaveBeenCalled();
  });

  it('shows notes and folders where they are, and copies them', async () => {
    await mkdir(join(root, 'a', 'Plans'));
    const { workspace, notes: [{ id }] } = await vault.list('stored-a');
    await vault.revealNote(id);
    await vault.revealFolder(workspace, 'local-folder:Plans');
    await vault.revealFolder(workspace, null);
    expect(files.show.mock.calls).toEqual([[join(root, 'a', 'One.md')], [join(root, 'a', 'Plans')]]);
    expect(files.open).toHaveBeenCalledExactlyOnceWith(join(root, 'a'));
    const items = { notes: [id], folders: ['local-folder:Plans'] };
    const paths = [join(root, 'a', 'Plans'), join(root, 'a', 'One.md')];
    expect(await vault.getFiles(workspace, items)).toEqual(paths);
    await vault.copyFiles(workspace, items);
    expect(files.copy).toHaveBeenCalledExactlyOnceWith(paths);
  });

  it('reads many notes of a folder it has read', async () => {
    const { workspace, notes } = await vault.list('stored-a');
    expect(await vault.readMany(workspace, notes)).toEqual([{ id: notes[0].id, text: 'First', revision: notes[0].revision }]);
    expect(await vault.readMany('another', notes)).toEqual([]);
  });

  it('hears nothing of its own change, and looks again when one failed', async () => {
    const { workspace, notes: [{ id }] } = await vault.list('stored-a');
    const [{ pause, resume }] = watchers();
    await vault.create(workspace, { title: 'New', text: '', folder: null });
    expect(pause).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledExactlyOnceWith(false);
    await expect(vault.write(id, { text: 'Edited', revision: 'older' })).rejects.toThrow('changed on disk');
    expect(resume).toHaveBeenLastCalledWith(true);
    expect(watchVault).toHaveBeenCalledOnce();
  });

  it('stops following only the folder that was removed', async () => {
    const { workspace, notes } = await vault.list('stored-a');
    await vault.list('stored-b');
    const [a, b] = watchers();
    const { path } = settings.shift()!;
    expect(await vault.closeFolder(path)).toBe(workspace);
    expect(a.close).toHaveBeenCalledOnce();
    expect(b.close).not.toHaveBeenCalled();
    expect(await vault.readMany(workspace, notes)).toEqual([]);
    expect(await vault.closeFolder(join(root, 'gone'))).toBeNull();
  });

  it('does not follow a removed folder again when a change there ends', async () => {
    const { workspace, notes: [{ id }] } = await vault.list('stored-a');
    const trashed = Promise.withResolvers<void>();
    files.trash.mockImplementationOnce(() => trashed.promise);
    const change = vault.delete(id);
    const failed = expect(change).rejects.toThrow('active local vault changed');
    await vi.waitFor(() => expect(files.trash).toHaveBeenCalled());
    expect(await vault.closeFolder(settings.shift()!.path)).toBe(workspace);
    trashed.resolve();
    await failed;
    expect(watchers()[0].close).toHaveBeenCalledOnce();
    expect(watchVault).toHaveBeenCalledOnce();
    expect(await readFile(join(root, 'a', 'One.md'), 'utf8')).toBe('First');
  });
});
