import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { NoteIdentity } from '@/core/documents/document-key';
import type { ListedNote } from '@/core/providers/note-provider';
import { toDocumentSummary } from '@/core/providers/vault-lists';
import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';

import type { WorkspaceScope } from './types';
import { useElectronNoteMutations } from './useElectronNoteMutations';

/**
 * Characterization of which backend call each workspace operation makes in each kind of workspace.
 * It pins today's behaviour, quirks included, so the operations can move behind adapters (#106)
 * without changing what reaches Local Vault or HackMD.
 */

vi.mock('@/components/ui/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const SCOPES = {
  local: { type: 'local', label: 'Local Vault', vaultId: 'vault-1' },
  personal: { type: 'personal', label: 'My Workspace' },
  team: { type: 'team', label: 'Team A', teamPath: 'team-a' },
} satisfies Record<string, WorkspaceScope>;

type ScopeName = keyof typeof SCOPES;
type Call = [method: string, ...args: unknown[]];

function remoteDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    content: '# Source',
    createdAtMillis: 1,
    description: 'About the source',
    folderPaths: [{ id: 'folder-9', name: 'Projects', icon: null, color: null, parentId: null, clientId: null }],
    id: 'note-1',
    lastChangeUser: null,
    permalink: null,
    publishLink: 'https://hackmd.io/note-1',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'signed_in',
    shortId: 'note-1',
    tags: ['plan'],
    tagsUpdatedAtMillis: null,
    provider: 'hackmd',
    workspace: null,
    title: 'Source',
    titleUpdatedAtMillis: null,
    updatedAtMillis: 1,
    userPath: null,
    writePermission: 'owner',
    ...overrides,
  };
}

function localNote(overrides: Partial<ListedNote> = {}): ListedNote {
  return {
    createdAtMillis: 1,
    id: 'local-source',
    folder: 'local-folder:Projects',
    path: 'Projects/Source.md',
    revision: 'hash-1',
    title: 'Source',
    updatedAtMillis: 1,
    ...overrides,
  };
}

const toLocalNote = (note: ListedNote) => (
  toDocumentSummary(note, '# Source', { workspace: 'vault-1', folders: [], notes: [note], skippedFiles: [] })
);
const LOCAL_NOTE = toLocalNote(localNote());
const PERSONAL_NOTE = remoteDocument();
const TEAM_NOTE = remoteDocument({ provider: 'hackmd', workspace: 'team-a', id: 'team-note-1' });

/**
 * An Electron API that records every call as [`namespace.method`, ...args] and answers with a
 * plausible value for the method, so each operation runs to completion.
 */
function createRecordingApi() {
  const calls: Call[] = [];
  const createdLocal = toLocalNote(localNote({ id: 'local-new', title: 'New', path: 'Projects/New.md' }));
  const responses: Record<string, (...args: unknown[]) => unknown> = {
    'providers.call': (scheme, method, where) => {
      const saved = scheme === 'vault' ? { kind: 'vault', document: createdLocal } : { kind: 'hackmd', document: remoteDocument() };
      switch (method) {
        case 'moveNote': return saved;
        case 'create': case 'write': return { saved };
        case 'readDocument': return { source: 'remote', data: remoteDocument(where as NoteIdentity) };
        case 'updateDetails': return remoteDocument(where as NoteIdentity);
        case 'read': return { title: 'Source', content: '# On disk', revision: 'hash-2' };
        case 'addImage': return { link: 'attachments/image.png' };
        default: return { id: scheme === 'vault' ? 'local-folder:Templates' : 'folder-new' };
      }
    },
  };
  const namespace = (name: string) => new Proxy({}, {
    get: (_target, method) => {
      // cancelRequest is optional on the bridge; without it nothing gets a request ID.
      if (typeof method !== 'string' || method === 'then' || method === 'cancelRequest') return undefined;
      return async (...args: unknown[]) => {
        calls.push([`${name}.${method}`, ...args]);
        return responses[`${name}.${method}`]?.(...args);
      };
    },
  });
  const api = {
    localVault: namespace('localVault'),
    providers: namespace('providers'),
    settings: namespace('settings'),
  } as unknown as HackDeskElectronAPI;
  return { api, calls };
}

type Mutations = ReturnType<typeof useElectronNoteMutations>;

/** Runs one operation in a fresh workspace and returns the backend calls it made, and its error. */
async function record<TVariables>(
  scope: ScopeName,
  pick: (mutations: Mutations) => { mutateAsync: (variables: TVariables) => Promise<unknown> },
  variables: TVariables,
  { selectedParentFolderId }: { selectedParentFolderId?: string } = {},
) {
  const { api, calls } = createRecordingApi();
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }
  const { result } = renderHook(() => useElectronNoteMutations({
    api,
    scope: SCOPES[scope],
    selectedParentFolderId,
    localVaultId: 'vault-1',
    onSettingsSaved: vi.fn(),
    onNoteCreated: vi.fn(),
    onTextSaved: vi.fn(),
    onNoteUpdated: vi.fn(),
    onFolderCreated: vi.fn(),
    onFolderRenamed: vi.fn(),
    onFolderDeleted: vi.fn(),
    onNoteDeleted: vi.fn(),
    onNoteMoved: vi.fn(),
  }), { wrapper: Wrapper });

  let error: string | undefined;
  await act(async () => {
    try {
      await pick(result.current).mutateAsync(variables);
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
  });
  return error === undefined ? { calls } : { calls, error };
}

const PARENT = { local: 'local-folder:Projects', remote: 'folder-1' };

describe('workspace operations by workspace kind', () => {
  it('create-note: a quick note in the selected folder', async () => {
    const content = '# Plan\n\n';
    const create = (m: Mutations) => m.createNoteMutation;
    expect(await record('local', create, 'Plan', { selectedParentFolderId: PARENT.local })).toEqual({
      calls: [['providers.call', 'vault', 'create', { workspace: 'vault-1', folder: 'local-folder:Projects' }, { title: 'Plan', content }]],
    });
    expect(await record('personal', create, 'Plan', { selectedParentFolderId: PARENT.remote })).toEqual({
      calls: [['providers.call', 'hackmd', 'create', { workspace: null, folder: 'folder-1' }, { title: 'Plan', content }]],
    });
    expect(await record('team', create, 'Plan')).toEqual({
      calls: [['providers.call', 'hackmd', 'create', { workspace: 'team-a', folder: null }, { title: 'Plan', content }]],
    });
  });

  it('duplicate-note: copies the note next to the original', async () => {
    const duplicate = (m: Mutations) => m.duplicateNoteMutation;
    expect(await record('local', duplicate, LOCAL_NOTE)).toEqual({
      calls: [
        ['providers.call', 'vault', 'read', { provider: 'vault', workspace: null, id: 'local-source' }],
        ['providers.call', 'vault', 'create', { workspace: 'vault-1', folder: 'local-folder:Projects' }, { title: 'Copy of Source', content: '# On disk' }],
      ],
    });
    const copy = {
      title: 'Copy of Source',
      content: '# Source',
      description: 'About the source',
      tags: ['plan'],
      readPermission: 'signed_in',
      writePermission: 'owner',
    };
    expect(await record('personal', duplicate, PERSONAL_NOTE)).toEqual({
      calls: [
        ['providers.call', 'hackmd', 'readDocument', { provider: 'hackmd', workspace: null, id: 'note-1' }],
        ['providers.call', 'hackmd', 'create', { workspace: null, folder: 'folder-9' }, copy],
      ],
    });
    expect(await record('team', duplicate, TEAM_NOTE)).toEqual({
      calls: [
        ['providers.call', 'hackmd', 'readDocument', { provider: 'hackmd', workspace: 'team-a', id: 'team-note-1' }],
        ['providers.call', 'hackmd', 'create', { workspace: 'team-a', folder: 'folder-9' }, copy],
      ],
    });
  });

  it('save-as-template: creates the Templates folder when it is missing', async () => {
    const save = (m: Mutations) => m.saveAsTemplateMutation;
    const missing = { title: 'Weekly', content: '# Weekly', templatesFolderId: null };
    const note = { title: 'Weekly', content: '# Weekly' };
    expect(await record('local', save, missing)).toEqual({
      calls: [
        ['providers.call', 'vault', 'createFolder', 'vault-1', { name: 'Templates', parent: null }],
        ['providers.call', 'vault', 'create', { workspace: 'vault-1', folder: 'local-folder:Templates' }, note],
      ],
    });
    expect(await record('local', save, { ...missing, templatesFolderId: 'local-folder:Templates' })).toEqual({
      calls: [['providers.call', 'vault', 'create', { workspace: 'vault-1', folder: 'local-folder:Templates' }, note]],
    });
    expect(await record('personal', save, missing)).toEqual({
      calls: [
        ['providers.call', 'hackmd', 'createFolder', null, { name: 'Templates', parent: null }],
        ['providers.call', 'hackmd', 'create', { workspace: null, folder: 'folder-new' }, note],
      ],
    });
    expect(await record('team', save, missing)).toEqual({
      calls: [
        ['providers.call', 'hackmd', 'createFolder', 'team-a', { name: 'Templates', parent: null }],
        ['providers.call', 'hackmd', 'create', { workspace: 'team-a', folder: 'folder-new' }, note],
      ],
    });
    expect(await record('personal', save, { ...missing, templatesFolderId: 'folder-t' })).toEqual({
      calls: [['providers.call', 'hackmd', 'create', { workspace: null, folder: 'folder-t' }, note]],
    });
  });

  it('import-note: imports into the folder the import names', async () => {
    const importNote = (m: Mutations) => m.importMarkdownNoteMutation;
    // The import command puts the selected folder in the input (buildMarkdownImportInput).
    const input = { title: 'Imported', content: '# Imported' };
    expect(await record('local', importNote, { ...input, parentFolderId: PARENT.local })).toEqual({
      calls: [['providers.call', 'vault', 'create', { workspace: 'vault-1', folder: 'local-folder:Projects' }, input]],
    });
    expect(await record('personal', importNote, { ...input, parentFolderId: PARENT.remote })).toEqual({
      calls: [['providers.call', 'hackmd', 'create', { workspace: null, folder: 'folder-1' }, input]],
    });
    expect(await record('team', importNote, input)).toEqual({
      calls: [['providers.call', 'hackmd', 'create', { workspace: 'team-a', folder: null }, input]],
    });
  });

  it('create-folder: creates a folder in the selected folder', async () => {
    const create = (m: Mutations) => m.createFolderMutation;
    expect(await record('local', create, { name: 'Specs' }, { selectedParentFolderId: PARENT.local })).toEqual({
      calls: [['providers.call', 'vault', 'createFolder', 'vault-1', { name: 'Specs', parent: 'local-folder:Projects' }]],
    });
    expect(await record('personal', create, { name: 'Specs' }, { selectedParentFolderId: PARENT.remote })).toEqual({
      calls: [['providers.call', 'hackmd', 'createFolder', null, { name: 'Specs', parent: 'folder-1' }]],
    });
    expect(await record('team', create, { name: 'Specs' })).toEqual({
      calls: [['providers.call', 'hackmd', 'createFolder', 'team-a', { name: 'Specs', parent: null }]],
    });
  });

  it('rename-folder: trims the name and requires one', async () => {
    const rename = (m: Mutations) => m.renameFolderMutation;
    expect(await record('local', rename, { folderId: 'local-folder:Projects', input: { name: ' Plans ' } })).toEqual({
      calls: [['providers.call', 'vault', 'updateFolder', 'vault-1', 'local-folder:Projects', { name: 'Plans' }]],
    });
    expect(await record('personal', rename, { folderId: 'folder-1', input: { name: ' Plans ' } })).toEqual({
      calls: [['providers.call', 'hackmd', 'updateFolder', null, 'folder-1', { name: 'Plans' }]],
    });
    expect(await record('team', rename, { folderId: 'folder-1', input: { name: 'Plans' } })).toEqual({
      calls: [['providers.call', 'hackmd', 'updateFolder', 'team-a', 'folder-1', { name: 'Plans' }]],
    });
    expect(await record('personal', rename, { folderId: 'folder-1', input: { name: '  ' } })).toEqual({
      calls: [],
      error: 'Folder name is required.',
    });
  });

  it('delete-folder: moves a local folder to the trash and deletes a remote one', async () => {
    const remove = (m: Mutations) => m.deleteFolderMutation;
    expect(await record('local', remove, { folderId: 'local-folder:Projects', parentFolderId: null })).toEqual({
      calls: [['providers.call', 'vault', 'deleteFolder', 'vault-1', 'local-folder:Projects']],
    });
    expect(await record('personal', remove, { folderId: 'folder-1', parentFolderId: null })).toEqual({
      calls: [['providers.call', 'hackmd', 'deleteFolder', null, 'folder-1']],
    });
    expect(await record('team', remove, { folderId: 'folder-1', parentFolderId: null })).toEqual({
      calls: [['providers.call', 'hackmd', 'deleteFolder', 'team-a', 'folder-1']],
    });
  });

  it('move-folder: says where it goes', async () => {
    const move = (m: Mutations) => m.moveFolderMutation;
    const place = { from: null, to: 'folder-2', siblings: ['folder-1', 'folder-3'] };
    expect(await record('local', move, { folderId: 'local-folder:Projects', from: null, to: 'local-folder:Archive' })).toEqual({
      calls: [['providers.call', 'vault', 'moveFolder', 'vault-1', 'local-folder:Projects', { from: null, to: 'local-folder:Archive' }]],
    });
    expect(await record('personal', move, { folderId: 'folder-1', ...place })).toEqual({
      calls: [['providers.call', 'hackmd', 'moveFolder', null, 'folder-1', place]],
    });
    expect(await record('team', move, { folderId: 'folder-1', ...place })).toEqual({
      calls: [['providers.call', 'hackmd', 'moveFolder', 'team-a', 'folder-1', place]],
    });
  });

  it('move-note: moves it where it lives', async () => {
    const move = (m: Mutations) => m.moveNoteMutation;
    expect(await record('local', move, { note: LOCAL_NOTE, targetFolderId: 'local-folder:Archive' })).toEqual({
      calls: [['providers.call', 'vault', 'moveNote', { provider: 'vault', workspace: null, id: 'local-source' }, 'local-folder:Archive']],
    });
    expect(await record('personal', move, { note: PERSONAL_NOTE, targetFolderId: null })).toEqual({
      calls: [['providers.call', 'hackmd', 'moveNote', { provider: 'hackmd', workspace: null, id: 'note-1' }, null]],
    });
    expect(await record('team', move, { note: TEAM_NOTE, targetFolderId: 'folder-2' })).toEqual({
      calls: [['providers.call', 'hackmd', 'moveNote', { provider: 'hackmd', workspace: 'team-a', id: 'team-note-1' }, 'folder-2']],
    });
  });

  it('update-note: routes by the note, not by the workspace being shown', async () => {
    const update = (m: Mutations) => m.updateNoteMutation;
    const input = { title: 'Renamed' };
    expect(await record('local', update, { note: LOCAL_NOTE, input })).toEqual({
      calls: [
        ['providers.call', 'vault', 'read', { provider: 'vault', workspace: null, id: 'local-source' }],
        // Renaming keeps the text the file has by then.
        ['providers.call', 'vault', 'write', { provider: 'vault', workspace: null, id: 'local-source' }, {
          title: 'Renamed', content: '# On disk', base: { title: 'Source', content: '# On disk', revision: 'hash-2' },
        }],
      ],
    });
    // A file has no other details than its title.
    expect(await record('local', update, { note: LOCAL_NOTE, input: { title: 'Source' } })).toEqual({ calls: [] });
    // A local note open while another workspace is shown still saves to disk.
    expect((await record('personal', update, { note: LOCAL_NOTE, input })).calls.map((call) => call.slice(1, 3)))
      .toEqual([['vault', 'read'], ['vault', 'write']]);
    expect(await record('personal', update, { note: PERSONAL_NOTE, input: { tags: ['a'] } })).toEqual({
      calls: [['providers.call', 'hackmd', 'updateDetails', { provider: 'hackmd', workspace: null, id: 'note-1' }, { tags: ['a'] }]],
    });
    // An empty title becomes Untitled.
    expect(await record('personal', update, { note: TEAM_NOTE, input: { title: '  ' } })).toEqual({
      calls: [['providers.call', 'hackmd', 'updateDetails', { provider: 'hackmd', workspace: 'team-a', id: 'team-note-1' }, { title: 'Untitled' }]],
    });
  });

  it('upload-image: stores local attachments on disk and remote images on HackMD', async () => {
    const upload = (m: Mutations) => m.uploadNoteImageMutation;
    const input = { fileName: 'image.png', mimeType: 'image/png', bytes: new ArrayBuffer(1) };
    expect(await record('local', upload, { note: LOCAL_NOTE, input })).toEqual({
      calls: [['providers.call', 'vault', 'addImage', { provider: 'vault', workspace: null, id: 'local-source' }, input]],
    });
    expect(await record('personal', upload, { note: LOCAL_NOTE, input })).toEqual({
      calls: [['providers.call', 'vault', 'addImage', { provider: 'vault', workspace: null, id: 'local-source' }, input]],
    });
    expect(await record('team', upload, { note: TEAM_NOTE, input })).toEqual({
      calls: [['providers.call', 'hackmd', 'addImage', { provider: 'hackmd', workspace: 'team-a', id: 'team-note-1' }, input]],
    });
    expect(await record('personal', upload, { note: PERSONAL_NOTE, input })).toEqual({
      calls: [['providers.call', 'hackmd', 'addImage', { provider: 'hackmd', workspace: null, id: 'note-1' }, input]],
    });
  });

  it('delete-note: trashes a local note and deletes a remote one where it lives', async () => {
    const remove = (m: Mutations) => m.deleteNoteMutation;
    expect(await record('local', remove, LOCAL_NOTE)).toEqual({
      calls: [['providers.call', 'vault', 'deleteNote', { provider: 'vault', workspace: null, id: 'local-source' }]],
    });
    expect(await record('personal', remove, LOCAL_NOTE)).toEqual({
      calls: [['providers.call', 'vault', 'deleteNote', { provider: 'vault', workspace: null, id: 'local-source' }]],
    });
    expect(await record('personal', remove, PERSONAL_NOTE)).toEqual({
      calls: [['providers.call', 'hackmd', 'deleteNote', { provider: 'hackmd', workspace: null, id: 'note-1' }]],
    });
    expect(await record('team', remove, TEAM_NOTE)).toEqual({
      calls: [['providers.call', 'hackmd', 'deleteNote', { provider: 'hackmd', workspace: 'team-a', id: 'team-note-1' }]],
    });
    expect(await record('personal', remove, TEAM_NOTE)).toEqual({
      calls: [['providers.call', 'hackmd', 'deleteNote', { provider: 'hackmd', workspace: 'team-a', id: 'team-note-1' }]],
    });
  });
});
