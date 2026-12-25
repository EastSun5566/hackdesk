import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';
import type { LocalDocument, LocalVaultSnapshot } from '@/lib/local-vault';

import { toDocumentSummary } from './local-vault-adapter';
import type { WorkspaceScope } from './types';
import { getNoteOperations, getWorkspaceCapabilities, getWorkspaceOperations } from './workspace-operations';

const document: LocalDocument = {
  content: '# Note',
  createdAtMillis: 1,
  id: 'local-1',
  parentPath: null,
  relativePath: 'Note.md',
  revision: 'hash-1',
  title: 'Note',
  updatedAtMillis: 1,
};
const snapshot: LocalVaultSnapshot = { vaultId: 'vault-1', rootPath: '/tmp/vault', folders: [], notes: [document] };
const localNote = toDocumentSummary(document, snapshot);

const scopes = {
  local: { type: 'local', label: 'Local Vault' },
  personal: { type: 'personal', label: 'My Workspace' },
  team: { type: 'team', label: 'Team A', teamPath: 'team-a' },
} satisfies Record<string, WorkspaceScope>;

function createApi(responses: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const namespace = (name: string) => {
    const methods = new Map<string, ReturnType<typeof vi.fn>>();
    return new Proxy({}, {
      get: (_target, method) => {
        if (typeof method !== 'string' || method === 'then' || method === 'cancelRequest') return undefined;
        if (!methods.has(method)) {
          methods.set(method, vi.fn(async () => {
            calls.push(`${name}.${method}`);
            return responses[`${name}.${method}`];
          }));
        }
        return methods.get(method);
      },
    });
  };
  const api = { localVault: namespace('localVault'), hackmd: namespace('hackmd'), providers: namespace('providers') } as unknown as HackDeskElectronAPI;
  return { api, calls };
}

describe('getNoteOperations', () => {
  it('keeps an image next to a Local Vault note', async () => {
    const { api } = createApi({ 'providers.call': { link: 'image.png' } });
    const image = { fileName: 'image.png', mimeType: 'image/png', bytes: new ArrayBuffer(1) };
    expect(await getNoteOperations(api, localNote, vi.fn()).uploadImage(localNote, image)).toEqual({ link: 'image.png' });
    expect(api.providers.call).toHaveBeenCalledExactlyOnceWith('vault', 'addImage', { provider: 'vault', workspace: null, id: 'local-1' }, image);
  });

  it('offers Undo only for personal HackMD notes, which go to a trash they can come back from', () => {
    const { api } = createApi();
    const restores = (provider: string, workspace: string | null) => getNoteOperations(api, { provider, workspace }, vi.fn()).restoresFromTrash;
    expect(restores('hackmd', null)).toBe(true);
    expect(restores('hackmd', 'team-a')).toBe(false);
    expect(restores('vault', null)).toBe(false);
  });

  it('changes the title of a plugin note, and copies one, through its provider', async () => {
    const boxed = { provider: 'box', workspace: null, id: 'a', title: 'A', folderPaths: [{ id: 'Work' }] } as unknown as DocumentSummary;
    const document = { ...boxed, title: 'B' };
    const call = vi.fn(async (_scheme: string, method: string): Promise<unknown> => (method === 'read' ? { title: 'A', content: 'Text', revision: '1' } : { saved: { kind: 'plugin', document } }));
    const api = { providers: { call } } as unknown as HackDeskElectronAPI;
    const operations = getNoteOperations(api, boxed, vi.fn());
    const identity = { provider: 'box', workspace: null, id: 'a' };
    expect(await operations.updateNote(boxed, { title: 'A' })).toBe(boxed);
    expect(call).not.toHaveBeenCalled();
    expect(await operations.updateNote(boxed, { title: 'B' })).toBe(document);
    expect(call).toHaveBeenLastCalledWith('box', 'write', identity, { title: 'B', content: 'Text', base: { title: 'A', content: 'Text', revision: '1' } });

    await getWorkspaceOperations(api, { type: 'plugin', label: 'Box', provider: 'box' }, null, vi.fn()).duplicateNote(boxed);
    expect(call).toHaveBeenLastCalledWith('box', 'create', { workspace: null, folder: 'Work' }, { title: 'Copy of A', content: 'Text' });

    call.mockImplementation(async (_scheme, method) => (method === 'read' ? { title: 'A', content: 'Text' } : { changed: document }));
    await expect(operations.updateNote(boxed, { title: 'B' })).rejects.toThrow('changed');
  });

  it('does not write a local note when its title did not change', async () => {
    const { api, calls } = createApi();
    const operations = getNoteOperations(api, localNote, vi.fn());
    await expect(operations.updateNote(localNote, { title: 'Note' })).resolves.toBe(localNote);
    await expect(operations.updateNote(localNote, { tags: ['a'] })).resolves.toBe(localNote);
    expect(calls).toEqual([]);
  });
});

describe('getWorkspaceCapabilities', () => {
  it.each([
    ['local', { listsFromSnapshot: true }],
    ['personal', { listsFromSnapshot: false }],
    ['team', { listsFromSnapshot: false }],
  ] as const)('%s', (scope, expected) => {
    expect(getWorkspaceCapabilities(scopes[scope])).toEqual(expected);
  });
});

describe('getWorkspaceOperations', () => {
  it('fails a duplicate when HackMD cannot read the original', async () => {
    const { api, calls } = createApi({ 'hackmd.getNote': { source: 'error', error: 'Note not found.' } });
    const note = { provider: 'hackmd', workspace: 'team-a', id: 'note-1' } as DocumentSummary;
    await expect(getWorkspaceOperations(api, scopes.team, 'vault-1', vi.fn()).duplicateNote(note)).rejects.toThrow('Note not found.');
    expect(calls).toEqual(['hackmd.getNote']);
  });

  it('puts a template in the Local Vault folder it just created', async () => {
    const call = vi.fn(async (_scheme: string, method: string) => (method === 'createFolder' ? { id: 'local-folder:Templates' } : { saved: { kind: 'vault', document, snapshot } }));
    const cacheSnapshot = vi.fn();
    const api = { providers: { call } } as unknown as HackDeskElectronAPI;
    const saved = await getWorkspaceOperations(api, scopes.local, 'vault-1', cacheSnapshot).saveTemplate({ title: 'T', content: 'c', templatesFolderId: null });
    expect(call.mock.calls).toEqual([
      ['vault', 'createFolder', 'vault-1', { name: 'Templates', parent: null }],
      ['vault', 'create', { workspace: 'vault-1', folder: 'local-folder:Templates' }, { title: 'T', content: 'c' }],
    ]);
    expect(saved).toEqual(localNote);
    expect(cacheSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot);
  });

  it('makes no note while the Local Vault folder changes', async () => {
    const { api, calls } = createApi();
    await expect(getWorkspaceOperations(api, scopes.local, null, vi.fn()).createNote({ title: 'T' })).rejects.toThrow('still loading');
    expect(calls).toEqual([]);
  });

  it('puts a copy beside the note, also in a folder of the set that is not open', async () => {
    const call = vi.fn(async (_scheme: string, method: string) => (method === 'read' ? { title: 'Note', content: 'On disk' } : { saved: { kind: 'vault', document, snapshot } }));
    const api = { providers: { call } } as unknown as HackDeskElectronAPI;
    await getWorkspaceOperations(api, scopes.local, 'vault-2', vi.fn()).duplicateNote(localNote);
    expect(call).toHaveBeenLastCalledWith('vault', 'create', { workspace: 'vault-1', folder: null }, { title: 'Copy of Note', content: 'On disk' });
  });

  it('creates notes in the team the workspace shows, not the note it copies', async () => {
    const source = { provider: 'hackmd', workspace: null, id: 'note-1' } as DocumentSummary;
    const { api } = createApi({
      'hackmd.getNote': { source: 'remote', data: { title: 'A', content: '', description: '', tags: [], folderPaths: [] } },
    });
    await getWorkspaceOperations(api, scopes.team, 'vault-1', vi.fn()).duplicateNote(source);
    expect(api.hackmd.getNote).toHaveBeenCalledWith('note-1', null);
    expect(api.hackmd.createTeamNote).toHaveBeenCalledWith('team-a', expect.objectContaining({ title: 'Copy of A' }));
  });
});
