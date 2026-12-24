import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, FolderSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';

import type { WorkspaceScope } from './types';
import { useElectronHackmdQueries } from './useElectronHackmdQueries';

const note = { provider: 'hackmd', workspace: null, id: 'note-1' };

const BOX = [{ scheme: 'box', title: 'Box', features: null }];

function renderQueries(providers: Partial<HackDeskElectronAPI['providers']> = {}, initialScope: WorkspaceScope = { type: 'personal', label: 'My Workspace' }, selectedNote = note) {
  const getNote = vi.fn(async () => ({ source: 'remote', data: { id: 'note-1', title: 'Alpha', content: '# Alpha' } }));
  const cancelRequest = vi.fn(async () => undefined);
  // Every other HackMD read resolves to nothing.
  const hackmd = new Proxy({ getNote, cancelRequest, onDidChange: () => () => undefined } as Record<string, unknown>, {
    get: (target, key) => target[key as string] ??= vi.fn(async () => undefined),
  });
  const api = { hackmd, providers: { listNotes: async () => ({ source: 'remote', data: [] }), listFolders: async () => ({ source: 'remote', data: [] }), ...providers } } as unknown as HackDeskElectronAPI;
  const settingsQuery = { data: { hasHackmdApiToken: true }, isFetching: false, isLoading: false, refetch: vi.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(({ scope, plugins }: { scope: WorkspaceScope; plugins?: typeof BOX }) => useElectronHackmdQueries({
    api,
    settingsQuery: settingsQuery as unknown as Parameters<typeof useElectronHackmdQueries>[0]['settingsQuery'],
    pluginProviders: plugins ?? [],
    isLoadingPluginProviders: !plugins,
    scope,
    selectedNote,
  }), { wrapper, initialProps: { scope: initialScope } as { scope: WorkspaceScope; plugins?: typeof BOX } });
  return { ...hook, cancelRequest, show: (scope: WorkspaceScope, plugins?: typeof BOX) => hook.rerender({ scope, plugins }) };
}

describe('useElectronHackmdQueries', () => {
  it('keeps the open documents\' maps while their queries are unchanged', async () => {
    const { result, show } = renderQueries();
    await waitFor(() => expect(result.current.document).toMatchObject({ title: 'Alpha' }));
    const { byKey, documentsByKey } = result.current.documentQueries;

    show({ type: 'personal', label: 'My Workspace' });

    // Effects that depend on these maps run when a document's query changes, not on every render.
    expect(result.current.documentQueries.byKey).toBe(byKey);
    expect(result.current.documentQueries.documentsByKey).toBe(documentsByKey);
  });

  it('reads each list of the workspace on screen once, and stops when it leaves', async () => {
    const folder = { id: 'work', name: 'Work' } as FolderSummary;
    const listNotes = vi.fn<HackDeskElectronAPI['providers']['listNotes']>(() => new Promise(() => undefined));
    const listFolders = vi.fn<HackDeskElectronAPI['providers']['listFolders']>(async () => ({ source: 'remote', data: [folder] }));
    const { result, cancelRequest, show } = renderQueries({ listNotes, listFolders });
    // The folders don't wait for the notes.
    await waitFor(() => expect(result.current.currentFolders).toEqual([folder]));
    const options = { requestId: expect.any(String) as string };
    expect([listNotes.mock.calls, listFolders.mock.calls]).toEqual([[['hackmd', null, options]], [['hackmd', null, options]]]);
    expect(cancelRequest).not.toHaveBeenCalled();

    show({ type: 'team', label: 'Team A', teamPath: 'team-a' });
    await waitFor(() => expect(cancelRequest).toHaveBeenCalledExactlyOnceWith(listNotes.mock.calls[0][2]!.requestId));
    expect([listNotes.mock.calls.slice(1), listFolders.mock.calls.slice(1)]).toEqual([[['hackmd', 'team-a', options]], [['hackmd', 'team-a', options]]]);
  });

  it('shows the notes of a plugin that is on, and keeps the open one once it is off', async () => {
    const scope: WorkspaceScope = { type: 'plugin', label: 'Box', provider: 'box' };
    const boxed = { provider: 'box', workspace: null, id: 'a' };
    const folder = { id: 'Work', name: 'Work' } as FolderSummary;
    const listNotes = vi.fn(async () => ({ source: 'remote' as const, data: [{ ...boxed, title: 'A', folderPaths: [folder], updatedAtMillis: 5 }] as Partial<NoteSummary>[] as NoteSummary[] }));
    const call = vi.fn(async () => ({ title: 'A', content: 'Text' }));
    const { result, show } = renderQueries({ listNotes, call: call as never }, scope, boxed);
    // Which plugins are on isn't known yet.
    expect([listNotes.mock.calls, call.mock.calls]).toEqual([[], []]);
    show(scope, BOX);
    await waitFor(() => expect(result.current.currentNotes).toHaveLength(1));
    expect(listNotes.mock.calls[0]).toEqual(['box', null, { requestId: expect.any(String) as string }]);
    // Its folder and date are only in the list.
    const shown: Partial<DocumentSummary> = { content: 'Text', folderPaths: [folder], updatedAtMillis: 5 };
    await waitFor(() => expect(result.current.document).toMatchObject(shown));
    show(scope, []);
    expect(result.current.document).toMatchObject(shown);
    expect(call).toHaveBeenCalledOnce();
  });

  it('asks HackMD for nothing while a local folder is on screen', async () => {
    const [listNotes, listFolders] = [vi.fn(), vi.fn()];
    const { result } = renderQueries({ listNotes, listFolders }, { type: 'local', label: 'Local Vault' });
    await waitFor(() => expect(result.current.teams).toBeDefined());
    expect([listNotes.mock.calls, listFolders.mock.calls]).toEqual([[], []]);
  });
});
