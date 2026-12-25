import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, FolderOrder, FolderSummary, RepositoryValue } from '@/lib/electron-api';

import type { WorkspaceProvider } from '../plugin-main-api-proposed';
import { createHackmdProvider, type HackmdNotes } from './hackmd-provider';
import { callProvider, type WorkspaceLists } from './note-provider';
import { createVaultProvider, type OnVaultLists } from './vault-provider';

/** How they save and read is tested with the notes: `documents/save-notes.test.ts` and `open-notes.test.ts`. */


describe('the HackMD provider', () => {
  const create = vi.fn<HackmdNotes['create']>(async (teamPath, { title }) => ({ id: 'made', workspace: teamPath, title }) as DocumentSummary);
  const hackmd = createHackmdProvider({ create } as Partial<HackmdNotes> as HackmdNotes);

  it.each([
    ['hackmd://note/1', { provider: 'hackmd', workspace: null, id: '1' }],
    ['hackmd://team/core/note/1', { provider: 'hackmd', workspace: 'core', id: '1' }],
  ])('names the note at %s', async (uri, note) => {
    expect(await hackmd.find(uri)).toEqual(note);
    expect(await hackmd.getUri(note)).toBe(uri);
  });

  it('knows only its own notes', async () => {
    expect(await hackmd.find('vault://v/A.md')).toBeNull();
  });

  it('gives what it wrote when HackMD answers without the text', async () => {
    const written = await hackmd.create({ workspace: null, folder: null }, { title: 'Plan', content: 'Text' });
    expect(create).toHaveBeenCalledExactlyOnceWith(null, { title: 'Plan', content: 'Text' });
    expect(written).toMatchObject({ uri: 'hackmd://note/made', title: 'Plan', saved: { document: { content: 'Text' } } });
  });
});

describe('the lists of a HackMD workspace', () => {
  const folders = ['a', 'b', 'c'].map((id) => ({ id, name: id, parentId: null }) as FolderSummary);
  const remote = <T>(data: T): RepositoryValue<T> => ({ source: 'remote', data });
  const offline = { source: 'error', error: 'Offline' } as const;
  const setup = (answers: { folders?: RepositoryValue<FolderSummary[]>; order?: RepositoryValue<FolderOrder> }) => {
    const ports = {
      listNotes: vi.fn(async () => remote([])),
      listFolders: vi.fn(async () => answers.folders ?? remote(folders)),
      readFolderOrder: vi.fn(async () => answers.order ?? remote({ root: ['c', 'a'] })),
    };
    return { ports, provider: createHackmdProvider(ports as Partial<HackmdNotes> as HackmdNotes) };
  };
  const inOrder = (...ids: string[]) => ids.map((id) => expect.objectContaining({ id }) as FolderSummary);

  it.each<[string, Parameters<typeof setup>[0], RepositoryValue<FolderSummary[]>]>([
    ['in the order HackMD has, then by name', {}, { source: 'remote', data: inOrder('c', 'a', 'b') }],
    ['by name, with why, when the order cannot be read', { order: offline }, { ...offline, data: inOrder('a', 'b', 'c') }],
    ['in the last order it knows, with why', { order: { ...offline, data: { root: ['b'] } } }, { ...offline, data: inOrder('b', 'a', 'c') }],
    ['as it last knew them, with why', { folders: { source: 'error', error: 'Too many requests', data: folders }, order: offline }, { source: 'error', error: 'Too many requests', data: inOrder('a', 'b', 'c') }],
    ['not at all when it knows none', { folders: offline }, offline],
  ])('gives the folders %s', async (_name, answers, expected) => {
    expect(await setup(answers).provider.listFolders(null)).toEqual(expected);
  });

  it('reads the folders and their order at the same time, and stops both', async () => {
    const { ports, provider } = setup({});
    const { signal } = new AbortController();
    const { promise, resolve } = Promise.withResolvers<RepositoryValue<FolderSummary[]>>();
    ports.listFolders.mockReturnValueOnce(promise);
    const listed = provider.listFolders('team-a', signal);
    expect(ports.readFolderOrder).toHaveBeenCalledExactlyOnceWith('team-a', signal);
    expect(ports.listFolders).toHaveBeenCalledExactlyOnceWith('team-a', signal);
    resolve(remote([]));
    expect(await listed).toEqual(remote([]));
    await provider.listNotes('team-a', signal);
    expect(ports.listNotes).toHaveBeenCalledExactlyOnceWith('team-a', signal);
  });
});

describe('the lists of a Local Vault folder', () => {
  const times = { createdAtMillis: 1, updatedAtMillis: 1 };
  const folder = (path: string) => {
    const [name, parent] = path.split('/').reverse();
    return { id: `local-folder:${path}`, name, parent: parent ? `local-folder:${parent}` : null, ...times };
  };
  const list = vi.fn<WorkspaceProvider['list']>(async (workspace) => ({
    workspace,
    folders: ['b', 'B2', 'a', 'b/z', 'b/c'].map(folder),
    notes: [{ id: 'plan', title: 'Plan', path: 'b/Plan.md', folder: 'local-folder:b', revision: 'hash', ...times }],
    skippedFiles: [],
  }));
  const vault = createVaultProvider({ list } as Partial<WorkspaceProvider> as WorkspaceProvider);

  it('gives its notes, and its folders by name', async () => {
    const { data: folders } = await vault.listFolders('vault-1');
    expect(folders?.map(({ id, parentId }) => [id, parentId])).toEqual([
      ['local-folder:a', null], ['local-folder:b', null], ['local-folder:B2', null], ['local-folder:b/c', 'local-folder:b'], ['local-folder:b/z', 'local-folder:b'],
    ]);
    const { data: notes } = await vault.listNotes('vault-1');
    expect(notes).toMatchObject([{ id: 'plan', title: 'Plan', provider: 'vault', workspace: null, folderPaths: [{ id: 'local-folder:b' }] }]);
    expect(list.mock.calls).toEqual([['vault-1'], ['vault-1']]);
  });

  it('never takes the folder another window shows', async () => {
    await expect(vault.listNotes(null)).rejects.toThrow('The Local Vault needs its folder.');
  });
});

describe('moving a folder on HackMD', () => {
  /** HackMD with this order of folders. It keeps what was asked of it, and answers only once `answer` is called. */
  function setup(order: RepositoryValue<FolderOrder> = { source: 'remote', data: { root: ['a', 'b', 'c'] } }) {
    const asked: unknown[][] = [];
    let waiting: (() => void)[] = [];
    const orders = new Map<unknown, RepositoryValue<FolderOrder>>();
    let latest = order;
    const ask = <T>(name: string, answer: (workspace: unknown) => T) => (...args: unknown[]) => new Promise<T>((resolve, reject) => {
      asked.push([name, ...args]);
      waiting.push(() => { try { resolve(answer(args[0])); } catch (error) { reject(error as Error); } });
    });
    const provider = createHackmdProvider({
      updateFolder: ask('updateFolder', () => ({ id: 'a' })),
      readFolderOrder: ask('readFolderOrder', (workspace) => orders.get(workspace) ?? latest),
      writeFolderOrder: (teamPath: string | null, data: FolderOrder) => ask('writeFolderOrder', () => { orders.set(teamPath, { source: 'remote', data }); })(teamPath, data),
    } as Partial<HackmdNotes> as HackmdNotes);
    const answer = async () => {
      const now = waiting;
      waiting = [];
      now.forEach((resolve) => resolve());
      await new Promise((resolve) => setTimeout(resolve));
    };
    const settle = async (done: Promise<unknown>) => {
      const result = done.then(() => null, (error: Error) => error.message);
      await new Promise((resolve) => setTimeout(resolve));
      while (waiting.length > 0) await answer();
      return result;
    };
    return { asked, provider, answer, settle, setOrder: (data: FolderOrder) => { latest = { source: 'remote', data }; } };
  }

  it('puts it in the order HackMD has by then', async () => {
    const { asked, provider, settle, setOrder } = setup();
    const moved = provider.moveFolder('team-a', 'a', { from: null, to: 'c', siblings: ['x', 'a'] });
    // Someone else changed the order after this window read it.
    setOrder({ root: ['c', 'b', 'a'], c: ['y', 'x', 'z'] });
    expect(await settle(moved)).toBeNull();
    expect(asked).toEqual([
      ['updateFolder', 'team-a', 'a', { parentFolderId: 'c' }],
      ['readFolderOrder', 'team-a'],
      ['writeFolderOrder', 'team-a', { root: ['c', 'b'], c: ['y', 'x', 'a', 'z'] }],
    ]);
  });

  it('asks only for what changes', async () => {
    const { asked, provider, settle } = setup();
    await settle(provider.moveFolder(null, 'a', { from: null, to: 'c' }));
    await settle(provider.moveFolder(null, 'a', { from: 'c', to: 'c', siblings: ['a'] }));
    expect(asked.map(([name]) => name)).toEqual(['updateFolder', 'readFolderOrder', 'writeFolderOrder']);
  });

  it.each<[RepositoryValue<FolderOrder>, string]>([
    [{ source: 'error', error: 'Unable to reach HackMD.', data: { root: ['old'] } }, 'Unable to reach HackMD.'],
    [{ source: 'cached', data: { root: ['old'] } }, 'HackMD did not give the order of the folders.'],
  ])('never writes an order made from an old one: %o', async (order, message) => {
    const { asked, provider, settle } = setup(order);
    expect(await settle(provider.moveFolder(null, 'a', { from: null, to: null, siblings: ['b', 'a'] }))).toBe(message);
    expect(asked.map(([name]) => name)).toEqual(['readFolderOrder']);
  });

  it('makes one move at a time in a workspace, and goes on after one that fails', async () => {
    const { asked, provider, settle } = setup();
    const first = provider.moveFolder('team-a', 'a', { from: null, to: null, siblings: ['b', 'c', 'a'] });
    const second = provider.moveFolder('team-a', 'b', { from: null, to: null, siblings: ['a', 'c', 'b'] });
    const other = provider.moveFolder(null, 'z', { from: null, to: null, siblings: ['z'] });
    await new Promise((resolve) => setTimeout(resolve));
    expect(asked).toEqual([['readFolderOrder', 'team-a'], ['readFolderOrder', null]]);
    expect(await settle(Promise.all([first, second, other]))).toBeNull();
    // The second one has the first one's order.
    expect(asked.filter(([name, workspace]) => name === 'writeFolderOrder' && workspace === 'team-a').map(([, , order]) => order))
      .toEqual([{ root: ['b', 'c', 'a'] }, { root: ['c', 'b', 'a'] }]);

    const failing = setup({ source: 'error', error: 'Offline' });
    const failed = failing.provider.moveFolder(null, 'a', { from: null, to: null, siblings: ['a'] });
    const next = failing.provider.moveFolder(null, 'a', { from: null, to: 'c' });
    expect(await failing.settle(failed)).toBe('Offline');
    expect(await failing.settle(next)).toBeNull();
  });
});

describe('the Local Vault provider', () => {
  const LISTS: WorkspaceLists = { workspace: 'v', notes: [], folders: [], skippedFiles: [] };
  const vault = {
    find: vi.fn<WorkspaceProvider['find']>(async (workspace, path) => (workspace === 'v' && path === 'Plans/A b.md' ? 'n1' : null)),
    locate: vi.fn<WorkspaceProvider['locate']>(async (id) => (id === 'n1' ? { workspace: 'v', path: 'Plans/A b.md' } : null)),
    read: vi.fn<WorkspaceProvider['read']>(),
    create: vi.fn<WorkspaceProvider['create']>(),
    addImage: vi.fn<WorkspaceProvider['addImage']>(async () => ({ link: 'attachments/a.png', lists: LISTS })),
    moveFolder: vi.fn<WorkspaceProvider['moveFolder']>(),
    deleteFolder: vi.fn<WorkspaceProvider['deleteFolder']>(async () => ({ lists: LISTS })),
  };
  const onLists = vi.fn<OnVaultLists>();
  const provider = createVaultProvider(vault as Partial<WorkspaceProvider> as WorkspaceProvider, onLists);

  it('names the note in a file', async () => {
    expect(await provider.find('vault://v/Plans/A%20b.md')).toEqual({ provider: 'vault', workspace: null, id: 'n1' });
    expect(await provider.getUri({ provider: 'vault', workspace: null, id: 'n1' })).toBe('vault://v/Plans/A%20b.md');
    expect(await provider.find('vault://v/Gone.md')).toBeNull();
    expect(await provider.getUri({ provider: 'vault', workspace: null, id: 'gone' })).toBeNull();
    expect(await provider.find('hackmd://note/n1')).toBeNull();
  });

  it('gives the text of a note, and which version of the file it is', async () => {
    vault.read.mockResolvedValueOnce({ title: 'A b', text: 'Text', revision: 'hash' });
    expect(await provider.read({ provider: 'vault', workspace: null, id: 'n1' })).toEqual({ title: 'A b', content: 'Text', revision: 'hash' });
  });

  it('keeps an image next to the note', async () => {
    const image = { fileName: 'a.png', mimeType: 'image/png', bytes: new ArrayBuffer(1) };
    expect(await provider.addImage!({ provider: 'vault', workspace: null, id: 'n1' }, image)).toEqual({ link: 'attachments/a.png' });
    expect(vault.addImage).toHaveBeenCalledExactlyOnceWith('n1', image);
    // Not every provider does.
    const providers = new Map([['hackmd', createHackmdProvider({} as HackmdNotes)]]);
    await expect(callProvider(providers, { scheme: 'hackmd', method: 'addImage', args: [] })).rejects.toThrow('These notes can’t keep images.');
    await expect(callProvider(providers, { scheme: 'hackmd', method: 'list', args: [] })).rejects.toThrow('hackmd://');
  });

  it('changes nothing without the folder it is for', async () => {
    await expect(provider.deleteFolder(null, 'local-folder:Plans')).rejects.toThrow('needs its folder');
    expect(vault.deleteFolder).not.toHaveBeenCalled();
  });

  it('passes on what a folder holds after a change', async () => {
    onLists.mockClear();
    await provider.deleteFolder('v', 'local-folder:Plans');
    expect(vault.deleteFolder).toHaveBeenCalledExactlyOnceWith('v', 'local-folder:Plans');
    expect(onLists).toHaveBeenCalledExactlyOnceWith(LISTS, 'change');
  });

  it('has no order to change', async () => {
    await provider.moveFolder('v', 'local-folder:Plans', { from: null, to: null, siblings: ['local-folder:Plans'] });
    expect(vault.moveFolder).not.toHaveBeenCalled();
  });

  it('makes no note without a folder to put it in', async () => {
    await expect(provider.create({ workspace: null, folder: null }, { title: 'Plan', content: '' })).rejects.toThrow('needs its folder');
    expect(vault.create).not.toHaveBeenCalled();
  });
});
