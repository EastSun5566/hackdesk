import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';
import type { LocalDocument, LocalVaultSnapshot } from '@/lib/local-vault';

import { toDocumentSummary } from './local-vault-adapter';
import type { WorkspaceScope } from './types';
import { getNoteOperations, getNotePlace, getWorkspaceCapabilities, getWorkspaceOperations, isLocalVaultNote } from './workspace-operations';

const document: LocalDocument = {
  content: '# Note',
  createdAtMillis: 1,
  id: 'local-1',
  parentPath: null,
  relativePath: 'Note.md',
  revision: { contentHash: 'hash-1', mtimeMs: 1 },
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
  it('keeps a Local Vault note on disk whatever workspace is shown', async () => {
    expect(getNotePlace(scopes.team, localNote)).toEqual({ scheme: 'vault', note: { id: 'local-1', workspace: localNote.workspace } });
    expect(getNotePlace(scopes.personal, { id: 'a', workspace: 'team-a' })).toEqual({ scheme: 'hackmd', note: { id: 'a', workspace: 'team-a' } });
    expect(isLocalVaultNote(scopes.team, localNote)).toBe(true);
    expect(isLocalVaultNote(scopes.team, { workspace: 'team-a' })).toBe(false);
    expect(isLocalVaultNote(scopes.local, { workspace: null })).toBe(true);

    const { api, calls } = createApi({ 'localVault.importAttachment': { attachment: { link: 'image.png' }, snapshot } });
    const cacheSnapshot = vi.fn();
    await getNoteOperations(api, scopes.team, localNote, cacheSnapshot).uploadImage(localNote, { fileName: 'image.png', mimeType: 'image/png', bytes: new ArrayBuffer(1) });
    expect(calls).toEqual(['localVault.importAttachment']);
    expect(cacheSnapshot).toHaveBeenCalledWith(snapshot);
  });

  it('offers Undo only for personal HackMD notes, which go to a trash they can come back from', () => {
    const { api } = createApi();
    const restores = (scope: WorkspaceScope, note: { workspace: string | null }) => (
      getNoteOperations(api, scope, note, vi.fn()).restoresFromTrash
    );
    expect(restores(scopes.personal, { workspace: null })).toBe(true);
    expect(restores(scopes.personal, { workspace: null })).toBe(true);
    expect(restores(scopes.personal, { workspace: 'team-a' })).toBe(false);
    expect(restores(scopes.personal, localNote)).toBe(false);
    expect(restores(scopes.local, { workspace: null })).toBe(false);
  });

  it('does not write a local note when its title did not change', async () => {
    const { api, calls } = createApi();
    const operations = getNoteOperations(api, scopes.local, localNote, vi.fn());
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
    const note = { id: 'note-1', workspace: 'team-a' } as DocumentSummary;
    await expect(getWorkspaceOperations(api, scopes.team, 'vault-1', vi.fn()).duplicateNote(note)).rejects.toThrow('Note not found.');
    expect(calls).toEqual(['hackmd.getNote']);
  });

  it('puts a template in the Local Vault folder it just created', async () => {
    const { api } = createApi({
      'providers.call': { id: 'local-folder:Templates' },
      'localVault.createNote': { document, snapshot },
    });
    await getWorkspaceOperations(api, scopes.local, 'vault-1', vi.fn()).saveTemplate({ title: 'T', content: 'c', templatesFolderId: null });
    expect(api.providers.call).toHaveBeenCalledExactlyOnceWith('vault', 'createFolder', 'vault-1', { name: 'Templates', parent: null });
    expect(api.localVault.createNote).toHaveBeenCalledWith({ title: 'T', content: 'c', parentPath: 'Templates' });
  });

  it('creates notes in the team the workspace shows, not the note it copies', async () => {
    const source = { id: 'note-1', workspace: null } as DocumentSummary;
    const { api } = createApi({
      'hackmd.getNote': { source: 'remote', data: { title: 'A', content: '', description: '', tags: [], folderPaths: [] } },
    });
    await getWorkspaceOperations(api, scopes.team, 'vault-1', vi.fn()).duplicateNote(source);
    expect(api.hackmd.getNote).toHaveBeenCalledWith('note-1', null);
    expect(api.hackmd.createTeamNote).toHaveBeenCalledWith('team-a', expect.objectContaining({ title: 'Copy of A' }));
  });
});
