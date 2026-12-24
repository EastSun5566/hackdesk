import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, FolderOrder, RepositoryValue } from '@/lib/electron-api';
import type { LocalVaultDocumentMutationResult } from '@/lib/local-vault';

import { createHackmdProvider, type HackmdNotes } from './hackmd-provider';
import { createVaultProvider, type VaultNotes } from './vault-provider';

/** How they save and read is tested with the notes: `documents/save-notes.test.ts` and `open-notes.test.ts`. */

const LOCAL = '__hackdesk_local_vault__';

describe('the HackMD provider', () => {
  const create = vi.fn<HackmdNotes['create']>(async (teamPath, { title }) => ({ id: 'made', teamPath, title }) as DocumentSummary);
  const hackmd = createHackmdProvider({ create } as Partial<HackmdNotes> as HackmdNotes);

  it.each([
    ['hackmd://note/1', { id: '1', teamPath: null }],
    ['hackmd://team/core/note/1', { id: '1', teamPath: 'core' }],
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
  const vault = {
    find: vi.fn<VaultNotes['find']>(async ({ vaultId, relativePath }) => (vaultId === 'v' && relativePath === 'Plans/A b.md' ? 'n1' : null)),
    locate: vi.fn<VaultNotes['locate']>(async (id) => (id === 'n1' ? { vaultId: 'v', relativePath: 'Plans/A b.md' } : null)),
    read: vi.fn<VaultNotes['read']>(),
    write: vi.fn<VaultNotes['write']>(),
    create: vi.fn<VaultNotes['create']>(async () => ({}) as LocalVaultDocumentMutationResult),
    moveFolder: vi.fn<VaultNotes['moveFolder']>(),
    removeFolder: vi.fn<VaultNotes['removeFolder']>(),
  };
  const provider = createVaultProvider(vault as Partial<VaultNotes> as VaultNotes);

  it('names the note in a file', async () => {
    expect(await provider.find('vault://v/Plans/A%20b.md')).toEqual({ id: 'n1', teamPath: LOCAL });
    expect(await provider.getUri({ id: 'n1', teamPath: LOCAL })).toBe('vault://v/Plans/A%20b.md');
    expect(await provider.find('vault://v/Gone.md')).toBeNull();
    expect(await provider.getUri({ id: 'gone', teamPath: LOCAL })).toBeNull();
    expect(await provider.find('hackmd://note/n1')).toBeNull();
  });

  it('changes nothing without the folder it is for', async () => {
    await expect(provider.deleteFolder(null, 'local-folder:Plans')).rejects.toThrow('needs its folder');
    await expect(provider.deleteFolder('v', 'folder-1')).rejects.toThrow('not in the Local Vault');
    expect(vault.removeFolder).not.toHaveBeenCalled();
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
