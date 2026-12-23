import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { SaveResult, SaveTarget } from '@/core/documents/save-notes';
import type { DocumentSummary, ElectronSafeSettings, FolderPathSummary, HackDeskElectronAPI, NoteSummary, RepositoryValue } from '@/lib/electron-api';
import type { LocalDocument, LocalVaultSnapshot } from '@/lib/local-vault';

import { HACKMD_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';

import { LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import type { NoteDocumentDraft } from './note-workspace';
import { useElectronNoteMutations } from './useElectronNoteMutations';
import type { SettingsFormInput, WorkspaceScope } from './types';
import { getFolderOrderQueryKey, getFoldersQueryKey, getWorkspaceQueryKey } from './repository';
import { trashKeys } from './useTrash';
import { defaultSettings } from '@/lib/settings';

vi.mock('@/components/ui/toast', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

function createDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    content: overrides.content ?? '# Draft',
    createdAtMillis: 1,
    description: '',
    folderPaths: [],
    id: overrides.id ?? 'note-1',
    lastChangeUser: null,
    permalink: null,
    publishLink: 'https://hackmd.io/note-1',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: 'note-1',
    tags: [],
    tagsUpdatedAtMillis: null,
    teamPath: overrides.teamPath ?? null,
    title: overrides.title ?? 'Draft',
    titleUpdatedAtMillis: null,
    updatedAtMillis: 1,
    userPath: null,
    writePermission: 'owner',
    ...overrides,
  };
}

function createLocalDocument(overrides: Partial<LocalDocument> = {}): LocalDocument {
  return {
    content: '# Local draft',
    createdAtMillis: 1,
    id: 'local-note-1',
    parentPath: null,
    relativePath: 'Local draft.md',
    revision: { contentHash: 'hash-1', mtimeMs: 1 },
    title: 'Local draft',
    updatedAtMillis: 1,
    ...overrides,
  };
}

function createSnapshot(document = createLocalDocument()): LocalVaultSnapshot {
  return {
    vaultId: 'vault-1',
    rootPath: '/tmp/vault',
    folders: [],
    notes: [document],
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  });

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    );
  }

  return { queryClient, Wrapper };
}

function createOptions({
  api,
  scope,
  onFolderCreated = vi.fn(),
  onFolderRenamed = vi.fn(),
  selectedParentFolderId,
}: {
  api: HackDeskElectronAPI;
  scope: WorkspaceScope;
  onFolderCreated?: Parameters<typeof useElectronNoteMutations>[0]['onFolderCreated'];
  onFolderRenamed?: Parameters<typeof useElectronNoteMutations>[0]['onFolderRenamed'];
  selectedParentFolderId?: string;
}) {
  return {
    api,
    scope,
    selectedNote: null,
    selectedParentFolderId,
    localVaultId: null as string | null,
    onSettingsSaved: vi.fn(),
    onNoteCreated: vi.fn(),
    onTextSaved: vi.fn(),
    onNoteUpdated: vi.fn(),
    onFolderCreated,
    onFolderRenamed,
    onFolderDeleted: vi.fn(),
    onNoteDeleted: vi.fn(),
    onNoteMoved: vi.fn(),
  };
}

describe('useElectronNoteMutations saving text', () => {
  const personal: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
  const local: WorkspaceScope = { type: 'local', label: 'Local Vault', vaultId: 'vault-1' };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function setup(scope: WorkspaceScope, answer: SaveResult | Error, selectedParentFolderId?: string, localVaultId: string | null = 'vault-1') {
    const saveText = vi.fn(async (_draftKey: string, _draft: NoteDocumentDraft, _target: SaveTarget) => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const options = { ...createOptions({ api: {} as HackDeskElectronAPI, scope, selectedParentFolderId }), localVaultId, saveText };
    const { queryClient, Wrapper } = createWrapper();
    const { result } = renderHook(useElectronNoteMutations, { initialProps: options, wrapper: Wrapper });
    const save = (variables: Parameters<typeof result.current.saveNoteMutation.mutateAsync>[0]) => (
      act(() => result.current.saveNoteMutation.mutateAsync(variables).then(() => null, (error: Error) => error.message))
    );
    return { options, queryClient, save, saveText };
  }

  const savedAs = (document: DocumentSummary, key: string, nextKey = key): SaveResult => ({ status: 'saved', saved: {
    key: JSON.stringify(['scope', key]), nextKey: JSON.stringify(['scope', nextKey]), title: document.title, text: document.content,
    details: { title: document.title }, note: { kind: 'hackmd', document },
  } });

  it.each<[WorkspaceScope, string | undefined, SaveTarget]>([
    [personal, 'folder-1', { scheme: 'hackmd', workspace: null, folder: 'folder-1' }],
    [{ type: 'team', label: 'Team A', teamPath: 'team-a' }, undefined, { scheme: 'hackmd', workspace: 'team-a', folder: null }],
    [local, 'local-folder:Projects', { scheme: 'vault', workspace: 'vault-1', folder: 'Projects' }],
    [local, undefined, { scheme: 'vault', workspace: 'vault-1', folder: null }],
  ])('makes a new note in $type', async (scope, folderId, target) => {
    const document = createDocument({ id: 'made' });
    const { options, queryClient, save, saveText } = setup(scope, savedAs(document, 'draft:d1', 'note:personal:made'), folderId);
    queryClient.setQueryData(getWorkspaceQueryKey(scope), { source: 'remote', data: [] });
    const draft = { title: 'Untitled', content: 'Text' };
    expect(await save({ draftId: 'd1', draft })).toBeNull();
    expect(saveText).toHaveBeenCalledExactlyOnceWith('draft:d1', draft, target, undefined);
    expect(options.onTextSaved).toHaveBeenCalledExactlyOnceWith(document);
    expect(queryClient.getQueryState(getWorkspaceQueryKey(scope))?.isInvalidated).toBe(true);
    // The saved note shows in its tab; no toast.
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('makes no note while the folder on screen changes', async () => {
    const { save, saveText } = setup(local, new Error('unused'), undefined, null);
    expect(await save({ draftId: 'd1', draft: { title: 'Note', content: '' } })).toBe('Local Vault is still loading. Try again when it is ready.');
    expect(saveText).not.toHaveBeenCalled();
  });

  it('makes no note in the history', async () => {
    const { save, saveText } = setup({ type: 'history', label: 'Recent' }, new Error('unused'));
    expect(await save({ draftId: 'd1', draft: { title: 'Note', content: '' } })).toBe('Choose My Workspace or a team before creating notes.');
    expect(saveText).not.toHaveBeenCalled();
  });

  it('bases text on the note shown when it has no base of its own', async () => {
    const note = createDocument({ teamPath: 'team-a', title: 'Title', content: 'Base', etag: 'W/"1"' });
    const { save, saveText } = setup(personal, savedAs(note, 'note:team-a:note-1'));
    await save({ note, draft: { title: 'New title', content: 'Base' }, newTitle: 'New title', successMessage: 'Renamed.' });
    expect(saveText).toHaveBeenCalledWith(
      'note:team-a:note-1',
      { title: 'New title', content: 'Base', baseTitle: 'Title', baseContent: 'Base' },
      { scheme: 'hackmd', note: { id: 'note-1', teamPath: 'team-a' }, revision: 'W/"1"' },
      'New title',
    );
    expect(toast.success).toHaveBeenCalledWith('Renamed.');
  });

  it('leaves out the ETag when the text started from another copy than the one shown', async () => {
    const note = createDocument({ content: 'Newer', etag: 'W/"2"' });
    const { save, saveText } = setup(personal, savedAs(note, 'note:personal:note-1'));
    await save({ note, draft: { title: 'Draft', content: 'Mine', baseTitle: 'Draft', baseContent: 'Base' } });
    expect(saveText.mock.calls[0]?.[2]).toEqual({ scheme: 'hackmd', note: { id: 'note-1', teamPath: null } });
  });

  it('keeps the revision the text started from, not the one loaded since', async () => {
    const [original, onDisk] = [{ contentHash: 'original', mtimeMs: 1 }, { contentHash: 'changed', mtimeMs: 2 }];
    const note = { ...createDocument({ teamPath: LOCAL_VAULT_TEAM_PATH }), localRevision: onDisk };
    const { save, saveText } = setup(local, savedAs(note, 'x'));
    await save({ note, draft: { title: 'Draft', content: 'Mine', baseRevision: original } });
    await save({ note, draft: { title: 'Draft', content: 'Mine' } });
    expect(saveText.mock.calls.map(([, { baseRevision }, target]) => [baseRevision, target])).toEqual([
      [original, { scheme: 'vault', note: { id: 'note-1', teamPath: '__hackdesk_local_vault__' } }], [onDisk, { scheme: 'vault', note: { id: 'note-1', teamPath: '__hackdesk_local_vault__' } }],
    ]);
  });

  it('shows the newer note when someone changed it on HackMD', async () => {
    const latest = createDocument({ teamPath: 'team-a', content: 'Changed elsewhere' });
    const { options, queryClient, save } = setup(personal, { status: 'changed', latest });
    const note = createDocument({ teamPath: 'team-a', content: 'Base' });
    expect(await save({ note, draft: { title: 'Draft', content: 'Mine' } })).toBe(HACKMD_NOTE_CHANGED_MESSAGE);
    expect(queryClient.getQueryData(['electron', 'hackmd', 'note', 'team-a', 'note-1'])).toEqual({ source: 'remote', data: latest });
    expect(options.onTextSaved).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(HACKMD_NOTE_CHANGED_MESSAGE);
  });

  it('is done when nothing was left to save', async () => {
    const { options, save } = setup(personal, { status: 'saved', saved: null });
    expect(await save({ note: createDocument(), draft: { title: 'Draft', content: 'Mine' } })).toBeNull();
    expect(options.onTextSaved).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('says why a save failed', async () => {
    const { save } = setup(personal, new Error('Network failed'));
    expect(await save({ draftId: 'd1', draft: { title: 'Note', content: '' } })).toBe('Network failed');
    expect(toast.error).toHaveBeenCalledWith('Network failed');
  });
});

describe('useElectronNoteMutations delete undo', () => {
  beforeEach(() => vi.mocked(toast.success).mockClear());

  function setup(scope: WorkspaceScope, note: DocumentSummary) {
    const api = { hackmd: {
      deleteNote: vi.fn(async () => undefined),
      deleteTeamNote: vi.fn(async () => undefined),
      restoreNote: vi.fn(async () => undefined),
    } } as unknown as HackDeskElectronAPI;
    const { queryClient, Wrapper } = createWrapper();
    const { result } = renderHook(useElectronNoteMutations, { initialProps: createOptions({ api, scope }), wrapper: Wrapper });
    act(() => result.current.deleteNoteMutation.mutate(note));
    return { api, queryClient };
  }

  it('restores a deleted personal note from the toast', async () => {
    const scope: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
    const { api, queryClient } = setup(scope, createDocument({ title: 'Plan' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Note deleted.', expect.objectContaining({
      action: expect.objectContaining({ label: 'Undo' }),
    })));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    const options = vi.mocked(toast.success).mock.calls[0][1]!;
    act(() => options.action!.onClick());

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored “Plan”.'));
    expect(api.hackmd.restoreNote).toHaveBeenCalledWith('note-1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: getWorkspaceQueryKey(scope) });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['electron', 'hackmd', 'note', null, 'note-1'] });
  });

  it('refreshes the trash after deleting and after undoing a personal note delete', async () => {
    const { Wrapper, queryClient } = createWrapper();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const api = { hackmd: { deleteNote: vi.fn(async () => undefined), restoreNote: vi.fn(async () => undefined) } } as unknown as HackDeskElectronAPI;
    const { result } = renderHook(useElectronNoteMutations, {
      initialProps: createOptions({ api, scope: { type: 'personal', label: 'My Workspace' } }),
      wrapper: Wrapper,
    });

    act(() => result.current.deleteNoteMutation.mutate(createDocument({ title: 'Plan' })));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: trashKeys.list }));
    invalidate.mockClear();
    const options = vi.mocked(toast.success).mock.calls[0][1]!;
    act(() => options.action!.onClick());
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: trashKeys.list }));
  });

  it('offers no undo for team notes', async () => {
    const { api } = setup({ type: 'team', label: 'Team A', teamPath: 'team-a' }, createDocument({ teamPath: 'team-a' }));
    await waitFor(() => expect(api.hackmd.deleteTeamNote).toHaveBeenCalled());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Note deleted.', undefined));
  });
});

describe('useElectronNoteMutations local folders', () => {
  const archiveFolder = {
    id: 'local-folder:Archive/Design',
    name: 'Design',
    relativePath: 'Archive/Design',
    parentPath: 'Archive',
    createdAtMillis: 1,
    updatedAtMillis: 1,
  };
  const projectFolder = {
    id: 'local-folder:Projects/Design',
    name: 'Design',
    relativePath: 'Projects/Design',
    parentPath: 'Projects',
    createdAtMillis: 2,
    updatedAtMillis: 2,
  };

  it('selects the folder identity returned by a local create', async () => {
    const snapshot = { ...createSnapshot(), folders: [archiveFolder, projectFolder] };
    const api = {
      localVault: {
        createFolder: vi.fn(async () => ({ folder: projectFolder, snapshot })),
      },
    } as unknown as HackDeskElectronAPI;
    const onFolderCreated = vi.fn();
    const { queryClient, Wrapper } = createWrapper();
    const { result } = renderHook(() => useElectronNoteMutations(createOptions({
      api,
      scope: { type: 'local', label: 'Local Vault' },
      selectedParentFolderId: 'local-folder:Projects',
      onFolderCreated,
    })), { wrapper: Wrapper });

    await act(async () => {
      await result.current.createFolderMutation.mutateAsync({ name: 'Design' });
    });

    expect(api.localVault.createFolder).toHaveBeenCalledWith({ name: 'Design', parentPath: 'Projects' });
    expect(onFolderCreated).toHaveBeenCalledWith(expect.objectContaining({
      id: 'local-folder:Projects/Design',
      parentId: 'local-folder:Projects',
    }));
    expect(queryClient.getQueryData(['electron', 'local-vault', 'snapshot', null])).toEqual(snapshot);
  });

  it('selects the folder identity returned by a local rename', async () => {
    const snapshot = { ...createSnapshot(), folders: [archiveFolder, projectFolder] };
    const api = {
      localVault: {
        renameFolder: vi.fn(async () => ({ folder: projectFolder, snapshot })),
      },
    } as unknown as HackDeskElectronAPI;
    const onFolderRenamed = vi.fn();
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useElectronNoteMutations(createOptions({
      api,
      scope: { type: 'local', label: 'Local Vault' },
      onFolderRenamed,
    })), { wrapper: Wrapper });

    await act(async () => {
      await result.current.renameFolderMutation.mutateAsync({
        folderId: 'local-folder:Projects/Old',
        input: { name: 'Design' },
      });
    });

    expect(api.localVault.renameFolder).toHaveBeenCalledWith({
      relativePath: 'Projects/Old',
      name: 'Design',
    });
    expect(onFolderRenamed).toHaveBeenCalledWith(expect.objectContaining({
      id: 'local-folder:Projects/Design',
      parentId: 'local-folder:Projects',
    }));
  });
});

describe('useElectronNoteMutations settings updates', () => {
  beforeEach(() => vi.clearAllMocks());

  const preferences: [string, SettingsFormInput][] = [
    ['pin', { title: 'HackDesk', workspaceNavigation: { pinnedTeamIds: ['team-1'] } }],
    ['unpin', { title: 'HackDesk', workspaceNavigation: { pinnedTeamIds: [] } }],
    ['reorder', { title: 'HackDesk', workspaceNavigation: { pinnedTeamIds: ['team-2', 'team-1'] } }],
    ['editor mode', { title: 'HackDesk', editor: { mode: 'vim' } }],
    ['appearance', { title: 'HackDesk', appearance: defaultSettings.appearance }],
  ];

  it.each(preferences)('persists %s without submit feedback or invalidating HackMD data', async (_name, input) => {
    const savedSettings = { hasHackmdApiToken: true } as ElectronSafeSettings;
    const api = { settings: { update: vi.fn(async () => savedSettings) } } as unknown as HackDeskElectronAPI;
    const options = createOptions({ api, scope: { type: 'personal', label: 'My Workspace' } });
    const { queryClient, Wrapper } = createWrapper();
    const key = ['electron', 'hackmd', 'notes'];
    const note = createDocument();
    queryClient.setQueryData(key, [note]);
    const { result } = renderHook(() => useElectronNoteMutations(options), { wrapper: Wrapper });

    await act(async () => { await result.current.updateSettingsMutation.mutateAsync(input); });

    expect(api.settings.update).toHaveBeenCalledWith(input);
    expect(queryClient.getQueryData(['electron', 'settings'])).toEqual(savedSettings);
    expect(queryClient.getQueryData(key)).toEqual([note]);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
    expect(options.onSettingsSaved).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['replacement-token', ''])('refreshes or clears only HackMD caches when updating the token (%s)', async token => {
    const savedSettings = { hasHackmdApiToken: Boolean(token) } as ElectronSafeSettings;
    const api = { settings: { update: vi.fn(async () => savedSettings) } } as unknown as HackDeskElectronAPI;
    const { queryClient, Wrapper } = createWrapper();
    const remoteKey = ['electron', 'hackmd', 'notes'];
    const localKey = ['electron', 'local-vault', 'snapshot', 'vault-1'];
    const note = createDocument();
    queryClient.setQueryData(remoteKey, [note]);
    queryClient.setQueryData(localKey, createSnapshot());
    const { result } = renderHook(() => useElectronNoteMutations(createOptions({
      api, scope: { type: 'personal', label: 'My Workspace' },
    })), { wrapper: Wrapper });

    await act(async () => { await result.current.updateSettingsMutation.mutateAsync({ title: 'HackDesk', hackmdApiToken: token }); });

    if (token) expect(queryClient.getQueryState(remoteKey)?.isInvalidated).toBe(true);
    else expect(queryClient.getQueryData(remoteKey)).toBeUndefined();
    expect(queryClient.getQueryData(localKey)).toEqual(createSnapshot());
    expect(queryClient.getQueryState(localKey)?.isInvalidated).toBe(false);
  });

  it('keeps Settings open after a successful submit', async () => {
    const savedSettings = { hasHackmdApiToken: true } as ElectronSafeSettings;
    const first = Promise.withResolvers<ElectronSafeSettings>();
    const api = { settings: { update: vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(savedSettings) } } as unknown as HackDeskElectronAPI;
    const options = createOptions({ api, scope: { type: 'personal', label: 'My Workspace' } });
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useElectronNoteMutations(options), { wrapper: Wrapper });
    let submit!: Promise<void>;
    let inline!: Promise<ElectronSafeSettings>;
    act(() => {
      submit = result.current.submitSettings({ title: 'New title' });
      inline = result.current.updateSettingsMutation.mutateAsync({ title: 'New title', editor: { mode: 'vim' } });
    });
    await waitFor(() => expect(api.settings.update).toHaveBeenCalledOnce());
    expect(options.onSettingsSaved).not.toHaveBeenCalled();
    await act(async () => { first.resolve(savedSettings); await Promise.all([submit, inline]); });
    // Every change saves at once and Settings stays open; no toast on success.
    expect(options.onSettingsSaved).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('keeps Settings open and reports a failed submit once', async () => {
    const api = { settings: { update: vi.fn(async () => { throw new Error('Storage unavailable'); }) } } as unknown as HackDeskElectronAPI;
    const options = createOptions({ api, scope: { type: 'personal', label: 'My Workspace' } });
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useElectronNoteMutations(options), { wrapper: Wrapper });
    await act(async () => { await result.current.submitSettings({ title: 'New title' }); });
    expect(options.onSettingsSaved).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('Storage unavailable');
  });

  it('serializes consecutive settings writes', async () => {
    const savedSettings = { hasHackmdApiToken: false } as ElectronSafeSettings;
    let resolveFirst!: (settings: ElectronSafeSettings) => void;
    const firstUpdate = new Promise<ElectronSafeSettings>((resolve) => {
      resolveFirst = resolve;
    });
    const update = vi.fn()
      .mockImplementationOnce(() => firstUpdate)
      .mockResolvedValueOnce(savedSettings);
    const api = { settings: { update } } as unknown as HackDeskElectronAPI;
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useElectronNoteMutations(createOptions({
      api,
      scope: { type: 'personal', label: 'My Workspace' },
    })), { wrapper: Wrapper });
    const firstInput = { title: defaultSettings.title, workspaceNavigation: { pinnedTeamIds: ['team-1'] } };
    const secondInput = { title: defaultSettings.title, workspaceNavigation: { pinnedTeamIds: ['team-2'] } };

    act(() => {
      result.current.updateSettingsMutation.mutate(firstInput);
      result.current.updateSettingsMutation.mutate(secondInput);
    });

    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith(firstInput);

    resolveFirst(savedSettings);

    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenNthCalledWith(2, secondInput);
  });
});

describe('mutation workspace ownership', () => {
  it('lets B create while A is pending, restores A status on return and isolates errors/reset', async () => {
    const a = Promise.withResolvers<DocumentSummary>();
    const b = Promise.withResolvers<DocumentSummary>();
    const api = { hackmd: { createNote: vi.fn(() => a.promise), createTeamNote: vi.fn(() => b.promise) } } as unknown as HackDeskElectronAPI;
    const origin = createOptions({ api, scope: { type: 'personal', label: 'A' } });
    const destination = createOptions({ api, scope: { type: 'team', label: 'B', teamPath: 'b' } });
    const { Wrapper } = createWrapper();
    const { result, rerender } = renderHook(useElectronNoteMutations, { initialProps: origin, wrapper: Wrapper });
    act(() => { result.current.createNoteMutation.mutate('A'); });
    await waitFor(() => expect(result.current.createNoteMutation.isPending).toBe(true));
    rerender(destination);
    expect(result.current.createNoteMutation.isIdle).toBe(true);
    expect(result.current.createNoteMutation.variables).toBeUndefined();
    act(() => { result.current.createNoteMutation.mutate('B'); });
    await waitFor(() => expect(api.hackmd.createTeamNote).toHaveBeenCalledWith('b', expect.objectContaining({ title: 'B' })));
    rerender(origin);
    expect(result.current.createNoteMutation.isPending).toBe(true);
    expect(result.current.createNoteMutation.variables).toBe('A');
    await act(async () => { b.resolve(createDocument({ id: 'b', teamPath: 'b' })); });
    expect(result.current.createNoteMutation.isPending).toBe(true);
    await act(async () => { a.reject(new Error('A failed')); });
    await waitFor(() => expect(result.current.createNoteMutation.isError).toBe(true));
    rerender(destination);
    expect(result.current.createNoteMutation.isSuccess).toBe(true);
    expect(result.current.createNoteMutation.error).toBeNull();
    rerender(origin);
    expect(result.current.createNoteMutation.error?.message).toBe('A failed');
    act(() => { result.current.createNoteMutation.reset(); });
    await waitFor(() => expect(result.current.createNoteMutation.isIdle).toBe(true));
    rerender(destination);
    expect(result.current.createNoteMutation.isSuccess).toBe(true);
    expect(destination.onNoteCreated).toHaveBeenCalledOnce();
    expect(origin.onNoteCreated).not.toHaveBeenCalled();
  });

  it('keeps both steps of a delayed folder move and invalidation in Team A', async () => {
    const pending = Promise.withResolvers<void>();
    const api = { hackmd: {
      updateTeamFolder: vi.fn(() => pending.promise), updateTeamFolderOrder: vi.fn(async () => ({})),
    } } as unknown as HackDeskElectronAPI;
    const scope: WorkspaceScope = { type: 'team', label: 'A', teamPath: 'a' };
    const { queryClient, Wrapper } = createWrapper();
    const { result, rerender } = renderHook(useElectronNoteMutations, {
      initialProps: createOptions({ api, scope }), wrapper: Wrapper,
    });
    const folder: FolderPathSummary = { id: 'folder', name: 'Folder', icon: null, color: null, parentId: null, clientId: null };
    queryClient.setQueryData<RepositoryValue<FolderPathSummary[]>>(getFoldersQueryKey(scope), { source: 'remote', data: [folder] });
    queryClient.setQueryData(getFolderOrderQueryKey(scope), { source: 'remote', data: { root: ['folder'] } });
    act(() => { result.current.moveFolderMutation.mutate({ folderId: 'folder', parentFolderId: 'parent', order: { parent: ['folder'] }, parentChanged: true, orderChanged: true, changed: true }); });
    await waitFor(() => expect(api.hackmd.updateTeamFolder).toHaveBeenCalledWith('a', 'folder', { parentFolderId: 'parent' }));
    expect(queryClient.getQueryData<RepositoryValue<FolderPathSummary[]>>(getFoldersQueryKey(scope))?.data?.[0]?.parentId).toBe('parent');
    expect(queryClient.getQueryData(getFolderOrderQueryKey(scope))).toEqual({ source: 'remote', data: { parent: ['folder'] } });
    const destination: WorkspaceScope = { type: 'team', label: 'B', teamPath: 'b' };
    queryClient.setQueryData(getFoldersQueryKey(destination), []);
    rerender(createOptions({ api, scope: destination }));
    await act(async () => { pending.resolve(); });
    await waitFor(() => expect(api.hackmd.updateTeamFolderOrder).toHaveBeenCalledWith('a', { parent: ['folder'] }));
    expect(queryClient.getQueryState(getFoldersQueryKey(scope))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(getFoldersQueryKey(destination))?.isInvalidated).toBe(false);
  });

  it('rolls back an optimistic folder move when the request fails', async () => {
    const api = { hackmd: {
      updateTeamFolder: vi.fn(async () => { throw new Error('move failed'); }),
      updateTeamFolderOrder: vi.fn(async () => ({})),
    } } as unknown as HackDeskElectronAPI;
    const scope: WorkspaceScope = { type: 'team', label: 'A', teamPath: 'a' };
    const { queryClient, Wrapper } = createWrapper();
    const { result } = renderHook(() => useElectronNoteMutations({ ...createOptions({ api, scope }), onSyncActivity: undefined }), { wrapper: Wrapper });
    const folder: FolderPathSummary = { id: 'folder', name: 'Folder', icon: null, color: null, parentId: null, clientId: null };
    const folders = { source: 'remote' as const, data: [folder] };
    const order = { source: 'remote' as const, data: { root: ['folder'] } };
    queryClient.setQueryData(getFoldersQueryKey(scope), folders);
    queryClient.setQueryData(getFolderOrderQueryKey(scope), order);

    await expect(result.current.moveFolderMutation.mutateAsync({
      folderId: 'folder', parentFolderId: 'parent', order: { parent: ['folder'] },
      parentChanged: true, orderChanged: true, changed: true,
    })).rejects.toThrow('move failed');

    expect(queryClient.getQueryData(getFoldersQueryKey(scope))).toEqual(folders);
    expect(queryClient.getQueryData(getFolderOrderQueryKey(scope))).toEqual(order);
  });

  it('updates a remote note folder path before the move request settles', async () => {
    const pending = Promise.withResolvers<DocumentSummary>();
    const api = { hackmd: {
      updateNote: vi.fn(() => pending.promise),
    } } as unknown as HackDeskElectronAPI;
    const scope: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
    const { queryClient, Wrapper } = createWrapper();
    const { result } = renderHook(() => useElectronNoteMutations(createOptions({ api, scope })), { wrapper: Wrapper });
    const folder: FolderPathSummary = { id: 'folder', name: 'Folder', icon: null, color: null, parentId: null, clientId: null };
    const note = createDocument({ id: 'note-1', folderPaths: [] });
    const workspaceKey = getWorkspaceQueryKey(scope);
    const documentKey = ['electron', 'hackmd', 'note', null, note.id];
    queryClient.setQueryData(getFoldersQueryKey(scope), { source: 'remote' as const, data: [folder] });
    queryClient.setQueryData(workspaceKey, { source: 'remote' as const, data: [note] });
    queryClient.setQueryData(documentKey, { source: 'remote' as const, data: note });

    act(() => { result.current.moveNoteMutation.mutate({ note, targetFolderId: folder.id }); });
    await waitFor(() => expect(api.hackmd.updateNote).toHaveBeenCalledWith(note.id, { parentFolderId: folder.id }));
    expect(queryClient.getQueryData<RepositoryValue<NoteSummary[]>>(workspaceKey)?.data?.[0]?.folderPaths).toEqual([folder]);
    expect(queryClient.getQueryData<RepositoryValue<DocumentSummary>>(documentKey)?.data?.folderPaths).toEqual([folder]);

    pending.reject(new Error('move failed'));
    await waitFor(() => expect(result.current.moveNoteMutation.isError).toBe(true));
    expect(queryClient.getQueryData(workspaceKey)).toEqual({ source: 'remote', data: [note] });
    expect(queryClient.getQueryData(documentKey)).toEqual({ source: 'remote', data: note });
  });

  it.each<WorkspaceScope>([
    { type: 'personal', label: 'My Workspace' },
    { type: 'team', label: 'Team A', teamPath: 'team-a' },
  ])('keeps delayed create, save and folder results in $type', async (scope) => {
    const note = createDocument({ teamPath: scope.type === 'team' ? scope.teamPath : null });
    const folder = { id: 'folder-a', name: 'A' };
    const created = Promise.withResolvers<DocumentSummary>();
    const saved = Promise.withResolvers<DocumentSummary>();
    const folderCreated = Promise.withResolvers<typeof folder>();
    const api = { hackmd: {
      createNote: vi.fn(() => created.promise), createTeamNote: vi.fn(() => created.promise),
      getNote: vi.fn(async () => ({ source: 'remote' as const, data: note })),
      updateNote: vi.fn(() => saved.promise), updateTeamNote: vi.fn(() => saved.promise),
      createFolder: vi.fn(() => folderCreated.promise), createTeamFolder: vi.fn(() => folderCreated.promise),
    } } as unknown as HackDeskElectronAPI;
    const origin = createOptions({ api, scope, selectedParentFolderId: 'parent-a' });
    const destination = createOptions({ api, scope: { type: 'team', label: 'Team B', teamPath: 'team-b' } });
    const { queryClient, Wrapper } = createWrapper();
    const { result, rerender } = renderHook(useElectronNoteMutations, { initialProps: origin, wrapper: Wrapper });
    queryClient.setQueryData(getFoldersQueryKey(scope), []);
    queryClient.setQueryData(getFoldersQueryKey(destination.scope), []);
    act(() => {
      result.current.createNoteMutation.mutate('A');
      result.current.updateNoteMutation.mutate({ note, input: { title: 'Saved' } });
      result.current.createFolderMutation.mutate({ name: 'A' });
    });
    await waitFor(() => expect(scope.type === 'team' ? api.hackmd.createTeamFolder : api.hackmd.createFolder).toHaveBeenCalledOnce());
    rerender(destination);
    expect(result.current.createNoteMutation.isPending).toBe(false);
    expect(result.current.updateNoteMutation.isPending).toBe(false);
    expect(result.current.createFolderMutation.isPending).toBe(false);
    await act(async () => {
      created.resolve(note);
      saved.resolve(note);
      folderCreated.resolve(folder);
    });
    await waitFor(() => expect(origin.onNoteUpdated).toHaveBeenCalledOnce());
    expect(origin.onNoteCreated).toHaveBeenCalledWith(note);
    expect(origin.onFolderCreated).toHaveBeenCalledWith(folder);
    expect(destination.onNoteCreated).not.toHaveBeenCalled();
    expect(destination.onNoteUpdated).not.toHaveBeenCalled();
    expect(destination.onFolderCreated).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(getWorkspaceQueryKey(scope))).toEqual({ source: 'remote' as const, data: [note] });
    expect(queryClient.getQueryData(getWorkspaceQueryKey(destination.scope))).toBeUndefined();
    // Folder invalidation must target A, even if B is now active.
    expect(queryClient.getQueryState(getFoldersQueryKey(scope))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(getFoldersQueryKey(destination.scope))?.isInvalidated).toBe(false);
  });
});
