import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { SaveResult, SaveTarget } from '@/core/documents/save-notes';
import type { ListedNote } from '@/core/providers/note-provider';
import { toDocumentSummary } from '@/core/providers/vault-lists';
import type { DocumentSummary, ElectronSafeSettings, HackDeskElectronAPI, RestoreTrashResult } from '@/lib/electron-api';

import { REMOTE_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';

import { getVaultListsQueryKey } from './local-vault-query';
import type { NoteDocumentDraft } from './note-workspace';
import { useElectronNoteMutations } from './useElectronNoteMutations';
import type { SettingsFormInput, WorkspaceScope } from './types';
import { getWorkspaceQueryKey } from './repository';
import { RESTORE_FAILURE_MESSAGES } from './useTrash';
import { defaultSettings } from '@/lib/settings';
import { callFakeHackmd } from '@/test/fake-hackmd';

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
    provider: 'hackmd',
    workspace: overrides.workspace ?? null,
    title: overrides.title ?? 'Draft',
    titleUpdatedAtMillis: null,
    updatedAtMillis: 1,
    userPath: null,
    writePermission: 'owner',
    ...overrides,
  };
}

function createLocalNote(overrides: Partial<ListedNote> = {}): ListedNote {
  return {
    createdAtMillis: 1,
    id: 'local-note-1',
    folder: null,
    path: 'Local draft.md',
    revision: 'hash-1',
    title: 'Local draft',
    updatedAtMillis: 1,
    ...overrides,
  };
}

const createLists = (note = createLocalNote()) => ({ workspace: 'vault-1', folders: [], notes: [note], skippedFiles: [] });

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
  selectedParentFolderId,
}: {
  api: HackDeskElectronAPI;
  scope: WorkspaceScope;
  selectedParentFolderId?: string;
}) {
  return {
    api,
    scope,
    selectedParentFolderId,
    localVaultId: 'vault-1' as string | null,
    onSettingsSaved: vi.fn(),
    onNoteCreated: vi.fn(),
    onTextSaved: vi.fn(),
    onNoteUpdated: vi.fn(),
    onFolderCreated: vi.fn(),
    onFolderRenamed: vi.fn(),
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
    [personal, 'folder-1', { provider: 'hackmd', workspace: null, folder: 'folder-1' }],
    [{ type: 'team', label: 'Team A', teamPath: 'team-a' }, undefined, { provider: 'hackmd', workspace: 'team-a', folder: null }],
    [local, 'local-folder:Projects', { provider: 'vault', workspace: 'vault-1', folder: 'local-folder:Projects' }],
    [local, undefined, { provider: 'vault', workspace: 'vault-1', folder: null }],
  ])('makes a new note in $type', async (scope, folderId, target) => {
    const document = createDocument({ id: 'made' });
    const { options, queryClient, save, saveText } = setup(scope, savedAs(document, 'draft:d1', 'note:["hackmd",null,"made"]'), folderId);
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

  it('bases text on the note shown when it has no base of its own', async () => {
    const note = createDocument({ workspace: 'team-a', title: 'Title', content: 'Base', etag: 'W/"1"' });
    const { save, saveText } = setup(personal, savedAs(note, 'note:["hackmd","team-a","note-1"]'));
    await save({ note, draft: { title: 'New title', content: 'Base' }, newTitle: 'New title', successMessage: 'Renamed.' });
    expect(saveText).toHaveBeenCalledWith(
      'note:["hackmd","team-a","note-1"]',
      { title: 'New title', content: 'Base', baseTitle: 'Title', baseContent: 'Base' },
      { note: { provider: 'hackmd', workspace: 'team-a', id: 'note-1' }, revision: 'W/"1"' },
      'New title',
    );
    expect(toast.success).toHaveBeenCalledWith('Renamed.');
  });

  it('leaves out the ETag when the text started from another copy than the one shown', async () => {
    const note = createDocument({ content: 'Newer', etag: 'W/"2"' });
    const { save, saveText } = setup(personal, savedAs(note, 'note:["hackmd",null,"note-1"]'));
    await save({ note, draft: { title: 'Draft', content: 'Mine', baseTitle: 'Draft', baseContent: 'Base' } });
    expect(saveText.mock.calls[0]?.[2]).toEqual({ note: { provider: 'hackmd', workspace: null, id: 'note-1' } });
  });

  it('keeps the revision the text started from, not the one loaded since', async () => {
    const [original, onDisk] = ['original', 'changed'];
    const note = { ...createDocument({ provider: 'vault', workspace: null }), localRevision: onDisk };
    const { save, saveText } = setup(local, savedAs(note, 'x'));
    await save({ note, draft: { title: 'Draft', content: 'Mine', baseRevision: original } });
    await save({ note, draft: { title: 'Draft', content: 'Mine' } });
    expect(saveText.mock.calls.map(([, { baseRevision }, target]) => [baseRevision, target])).toEqual([
      [original, { note: { provider: 'vault', workspace: null, id: 'note-1' } }], [onDisk, { note: { provider: 'vault', workspace: null, id: 'note-1' } }],
    ]);
  });

  it('shows the newer note when someone changed it on HackMD', async () => {
    const latest = createDocument({ workspace: 'team-a', content: 'Changed elsewhere' });
    const { options, queryClient, save } = setup(personal, { status: 'changed', latest });
    const note = createDocument({ workspace: 'team-a', content: 'Base' });
    expect(await save({ note, draft: { title: 'Draft', content: 'Mine' } })).toBe(REMOTE_NOTE_CHANGED_MESSAGE);
    expect(queryClient.getQueryData(['electron', 'hackmd', 'note', 'team-a', 'note-1'])).toEqual({ source: 'remote', data: latest });
    expect(options.onTextSaved).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(REMOTE_NOTE_CHANGED_MESSAGE);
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

  function setup(scope: WorkspaceScope, note: DocumentSummary, restored: RestoreTrashResult[string] = { status: 'success' }) {
    const api = {
      providers: { call: vi.fn(async (_scheme: string, method: string) => (method === 'restoreNotes' ? { 'note-1': restored } : undefined)) },
    } as unknown as HackDeskElectronAPI;
    const { Wrapper } = createWrapper();
    const { result } = renderHook(useElectronNoteMutations, { initialProps: createOptions({ api, scope }), wrapper: Wrapper });
    act(() => { void result.current.deleteItems({ notes: [note], folders: [] }); });
    return { api };
  }

  it('restores a deleted personal note from the toast', async () => {
    const scope: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
    const { api } = setup(scope, createDocument({ title: 'Plan' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Note deleted.', expect.objectContaining({
      action: expect.objectContaining({ label: 'Undo' }),
    })));
    const options = vi.mocked(toast.success).mock.calls[0][1]!;
    act(() => options.action!.onClick());

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored “Plan”.'));
    expect(api.providers.call).toHaveBeenLastCalledWith('hackmd', 'restoreNotes', null, ['note-1']);
  });

  it('deletes several items one at a time, says so once, and restores the notes together', async () => {
    let running = 0;
    const call = vi.fn(async (_scheme: string, method: string, _workspace: unknown, ids: string[]) => {
      if (method === 'restoreNotes') return Object.fromEntries(ids.map((id) => [id, { status: 'success' }]));
      running += 1;
      expect(running).toBe(1);
      await Promise.resolve();
      running -= 1;
    });
    const scope: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
    const { result } = renderHook(useElectronNoteMutations, {
      initialProps: createOptions({ api: { providers: { call } } as unknown as HackDeskElectronAPI, scope }), wrapper: createWrapper().Wrapper,
    });
    const notes = ['a', 'b', 'c'].map((id) => createDocument({ id }));
    await act(() => result.current.deleteItems({ notes, folders: [] }));
    expect(call.mock.calls.map(([, method]) => method)).toEqual(['deleteNote', 'deleteNote', 'deleteNote']);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('3 notes deleted.', expect.objectContaining({ action: expect.anything() }));

    act(() => vi.mocked(toast.success).mock.calls[0][1]!.action!.onClick());
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Restored 3 notes.'));
    expect(call).toHaveBeenLastCalledWith('hackmd', 'restoreNotes', null, ['a', 'b', 'c']);
  });

  it('counts only what was deleted, and offers no undo for folders', async () => {
    let running = 0;
    const call = vi.fn(async (_scheme: string, method: string, target: { id?: string } | null) => {
      running += 1;
      expect(running).toBe(1);
      await Promise.resolve();
      running -= 1;
      if (method === 'deleteNote' && target?.id === 'b') throw new Error('Not allowed.');
    });
    const scope: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
    const { result } = renderHook(useElectronNoteMutations, {
      initialProps: createOptions({ api: { providers: { call } } as unknown as HackDeskElectronAPI, scope }), wrapper: createWrapper().Wrapper,
    });
    vi.mocked(toast.error).mockClear();
    const folder = { id: 'work', name: 'Work', parentId: null, icon: null, color: null, folderPath: [], children: [], notes: [] };
    await act(() => result.current.deleteItems({ notes: ['a', 'b'].map((id) => createDocument({ id })), folders: [folder] }));
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('1 note and 1 folder deleted.', undefined);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('Not allowed.', { id: 'delete-note' });
  });

  it('offers to undo the delete of one item, and fails when that did', async () => {
    const call = vi.fn(async () => undefined);
    const { result } = renderHook(useElectronNoteMutations, {
      initialProps: createOptions({ api: { providers: { call } } as unknown as HackDeskElectronAPI, scope: { type: 'personal', label: 'My Workspace' } }),
      wrapper: createWrapper().Wrapper,
    });
    await act(() => result.current.deleteItem({ note: createDocument() }));
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Note deleted.', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }));
    call.mockRejectedValueOnce(new Error('Not allowed.'));
    await act(() => expect(result.current.deleteItem({ folder: { id: 'work', parentId: null } })).rejects.toThrow('Not allowed.'));
    expect(toast.success).toHaveBeenCalledOnce();
  });

  it('says why a note could not come back', async () => {
    setup({ type: 'personal', label: 'My Workspace' }, createDocument({ title: 'Plan' }), { status: 'failure', reason: 'NOT_FOUND' });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    act(() => vi.mocked(toast.success).mock.calls[0][1]!.action!.onClick());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(RESTORE_FAILURE_MESSAGES.NOT_FOUND));
    expect(toast.success).toHaveBeenCalledOnce();
  });

  it('offers no undo for team notes', async () => {
    const { api } = setup({ type: 'team', label: 'Team A', teamPath: 'team-a' }, createDocument({ workspace: 'team-a' }));
    await waitFor(() => expect(api.providers.call).toHaveBeenCalled());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Note deleted.', undefined));
  });
});

describe('useElectronNoteMutations folders', () => {
  const folderId = 'local-folder:Projects/Design';

  it('selects the folder that a provider made or renamed', async () => {
    const api = { providers: { call: vi.fn(async () => ({ id: folderId })) } } as unknown as HackDeskElectronAPI;
    const options = createOptions({ api, scope: { type: 'local', label: 'Local Vault' } });
    const { result } = renderHook(() => useElectronNoteMutations(options), { wrapper: createWrapper().Wrapper });
    await act(async () => { await result.current.createFolderMutation.mutateAsync({ name: 'Design' }); });
    expect(options.onFolderCreated).toHaveBeenCalledExactlyOnceWith({ id: folderId });
    await act(async () => { await result.current.renameFolderMutation.mutateAsync({ folderId: 'local-folder:Projects/Old', input: { name: 'Design' } }); });
    expect(options.onFolderRenamed).toHaveBeenCalledExactlyOnceWith({ id: folderId });
  });

  it('changes nothing while the folder on screen changes', async () => {
    const api = { providers: { call: vi.fn() } } as unknown as HackDeskElectronAPI;
    const options = { ...createOptions({ api, scope: { type: 'local', label: 'Local Vault' } }), localVaultId: null };
    const { result } = renderHook(() => useElectronNoteMutations(options), { wrapper: createWrapper().Wrapper });
    const loading = 'Local Vault is still loading';
    await expect(result.current.createFolderMutation.mutateAsync({ name: 'Design' })).rejects.toThrow(loading);
    await expect(result.current.deleteFolderMutation.mutateAsync({ folderId, parentFolderId: null })).rejects.toThrow(loading);
    await expect(result.current.moveFolderMutation.mutateAsync({ folderId, from: null, to: 'local-folder:Archive' })).rejects.toThrow(loading);
    expect(api.providers.call).not.toHaveBeenCalled();
  });

  it('moves a file without taking what is on disk as the text its tab is based on', async () => {
    const document = toDocumentSummary(createLocalNote(), '# Local draft', createLists());
    const saved = { kind: 'vault', document };
    const api = { providers: { call: vi.fn(async () => saved) } } as unknown as HackDeskElectronAPI;
    const options = createOptions({ api, scope: { type: 'local', label: 'Local Vault' } });
    const { result } = renderHook(() => useElectronNoteMutations(options), { wrapper: createWrapper().Wrapper });
    const note = createDocument({ provider: 'vault', workspace: null, id: document.id });
    await act(async () => { await result.current.moveNoteMutation.mutateAsync({ note, targetFolderId: null }); });
    expect(options.onNoteMoved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: document.id, content: null }));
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
    const localKey = getVaultListsQueryKey('vault-1');
    const note = createDocument();
    queryClient.setQueryData(remoteKey, [note]);
    queryClient.setQueryData(localKey, createLists());
    const { result } = renderHook(() => useElectronNoteMutations(createOptions({
      api, scope: { type: 'personal', label: 'My Workspace' },
    })), { wrapper: Wrapper });

    await act(async () => { await result.current.updateSettingsMutation.mutateAsync({ title: 'HackDesk', hackmdApiToken: token }); });

    if (token) expect(queryClient.getQueryState(remoteKey)?.isInvalidated).toBe(true);
    else expect(queryClient.getQueryData(remoteKey)).toBeUndefined();
    expect(queryClient.getQueryData(localKey)).toEqual(createLists());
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
    const createTeamNote = vi.fn(() => b.promise);
    const api = { providers: { call: callFakeHackmd({ createNote: () => a.promise, createTeamNote }) } } as HackDeskElectronAPI;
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
    await waitFor(() => expect(createTeamNote).toHaveBeenCalledWith('b', expect.objectContaining({ title: 'B' })));
    rerender(origin);
    expect(result.current.createNoteMutation.isPending).toBe(true);
    expect(result.current.createNoteMutation.variables).toBe('A');
    await act(async () => { b.resolve(createDocument({ provider: 'hackmd', workspace: 'b', id: 'b' })); });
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

  it.each<WorkspaceScope>([
    { type: 'personal', label: 'My Workspace' },
    { type: 'team', label: 'Team A', teamPath: 'team-a' },
  ])('keeps delayed create, save and folder results in $type', async (scope) => {
    const note = createDocument({ workspace: scope.type === 'team' ? scope.teamPath : null });
    const folder = { id: 'folder-a', name: 'A' };
    const created = Promise.withResolvers<DocumentSummary>();
    const saved = Promise.withResolvers<DocumentSummary>();
    const folderCreated = Promise.withResolvers<typeof folder>();
    const answers: Record<string, Promise<unknown>> = {
      create: created.promise.then((document) => ({ saved: { kind: 'hackmd', document } })), updateDetails: saved.promise, createFolder: folderCreated.promise,
    };
    const api = { providers: { call: vi.fn((_scheme: string, method: string) => answers[method]) } } as unknown as HackDeskElectronAPI;
    const origin = createOptions({ api, scope, selectedParentFolderId: 'parent-a' });
    const destination = createOptions({ api, scope: { type: 'team', label: 'Team B', teamPath: 'team-b' } });
    const { queryClient, Wrapper } = createWrapper();
    const { result, rerender } = renderHook(useElectronNoteMutations, { initialProps: origin, wrapper: Wrapper });
    act(() => {
      result.current.createNoteMutation.mutate('A');
      result.current.updateNoteMutation.mutate({ note, input: { title: 'Saved' } });
      result.current.createFolderMutation.mutate({ name: 'A' });
    });
    await waitFor(() => expect(api.providers.call).toHaveBeenCalledTimes(3));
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
  });
});
