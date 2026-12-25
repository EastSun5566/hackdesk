import { describe, expect, it, vi } from 'vitest';

import type { WorkspaceProvider } from '../plugin-main-api-proposed';
import { callProvider, type NoteProvider, type WorkspaceLists } from './note-provider';
import { createVaultProvider, type OnVaultLists } from './vault-provider';

/** How they save and read is tested with the notes: `documents/save-notes.test.ts` and `open-notes.test.ts`. */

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
    const providers = new Map([['hackmd', {} as NoteProvider]]);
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
