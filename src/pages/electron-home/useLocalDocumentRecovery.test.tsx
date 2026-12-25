import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { getDraftKey, type SavedOpenNoteTab } from './note-workspace';
import type { ListedNote } from '@/core/providers/note-provider';
import { findVaultNote, toDocumentSummary } from '@/core/providers/vault-lists';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { useLocalDocumentRecovery } from './useLocalDocumentRecovery';

function createLocalNote(overrides: Partial<ListedNote> = {}): ListedNote {
  return {
    createdAtMillis: 1,
    id: 'local-note-1',
    folder: 'local-folder:Projects',
    path: 'Projects/Note.md',
    revision: 'new',
    title: 'Note',
    updatedAtMillis: 2,
    ...overrides,
  };
}

function createLists(note = createLocalNote()) {
  return {
    workspace: 'vault-1',
    folders: [{ id: 'local-folder:Projects', name: 'Projects', parent: null, createdAtMillis: 1, updatedAtMillis: 1 }],
    notes: [note],
    skippedFiles: [],
  };
}

function createTab(overrides: Partial<SavedOpenNoteTab> = {}): SavedOpenNoteTab {
  return {
    localRevision: 'old',
    noteId: 'local-note-1',
    shortId: 'Projects/Note.md',
    tabId: 'tab-1',
    provider: 'vault', workspace: null,
    title: 'Note',
    updatedAtMillis: 1,
    ...overrides,
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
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

function createApi(lists = createLists()) {
  const copy = createLocalNote({
    id: 'copy-note',
    path: 'Projects/Note copy.md',
    title: 'Note copy',
  });
  return {
    providers: {
      call: vi.fn(async (_scheme: string, method: string) => (
        method === 'list' ? lists : { saved: { kind: 'vault', document: toDocumentSummary(copy, 'Disk body', lists) } }
      )),
    },
  } as unknown as HackDeskElectronAPI;
}

function createOptions(overrides: Partial<Parameters<typeof useLocalDocumentRecovery>[0]> = {}) {
  const note = createLocalNote();
  const lists = createLists(note);
  const tab = createTab();
  const api = createApi(lists);

  return {
    api,
    clearDraft: vi.fn(),
    documentQueries: {
      refetchByIdentity: vi.fn(async () => toDocumentSummary(note, 'Disk body', lists)),
    },
    drafts: {},
    enabled: true,
    getTabsMatching: vi.fn(() => [tab]),
    listsForNote: () => lists,
    notes: [findVaultNote(lists, note.id)!],
    openNote: vi.fn(),
    clearSaveFailure: vi.fn(),
    syncNoteSummary: vi.fn(),
    tabs: { [tab.tabId]: tab },
    trackRecentNote: vi.fn(),
    ...overrides,
  };
}

describe('useLocalDocumentRecovery', () => {
  it('silently reloads clean local tabs when their disk revision changes', async () => {
    const { Wrapper } = createWrapper();
    const options = createOptions();

    renderHook(() => useLocalDocumentRecovery(options), { wrapper: Wrapper });

    await waitFor(() => {
      expect(options.documentQueries.refetchByIdentity).toHaveBeenCalledWith({
        id: 'local-note-1',
        provider: 'vault', workspace: null,
      });
    });
    await waitFor(() => expect(options.syncNoteSummary).toHaveBeenCalledWith(expect.objectContaining({
      id: 'local-note-1',
      localRevision: 'new',
    })));
    // From its own folder, whichever is open.
    expect(options.api.providers.call).toHaveBeenCalledExactlyOnceWith('vault', 'list', 'vault-1');
  });

  it('does not silently reload dirty local tabs', async () => {
    const { Wrapper } = createWrapper();
    const options = createOptions({
      drafts: {
        [getDraftKey(createTab())!]: {
          baseContent: 'Disk body',
          baseRevision: 'old',
          baseTitle: 'Note',
          content: 'Draft body',
          title: 'Note',
        },
      },
    });

    renderHook(() => useLocalDocumentRecovery(options), { wrapper: Wrapper });

    await Promise.resolve();
    expect(options.documentQueries.refetchByIdentity).not.toHaveBeenCalled();
  });

  it('reloads from disk and clears matching drafts on demand', async () => {
    const { Wrapper } = createWrapper();
    const options = createOptions();
    const { result } = renderHook(() => useLocalDocumentRecovery(options), { wrapper: Wrapper });
    const document = toDocumentSummary(createLocalNote(), 'Disk body', createLists());

    await act(async () => {
      result.current.reloadFromDisk(document);
    });

    await waitFor(() => {
      expect(options.clearDraft).toHaveBeenCalledWith('tab-1');
    });
    expect(options.clearSaveFailure).toHaveBeenCalledWith({ provider: 'vault', workspace: document.workspace, id: document.id });
  });

  it('saves the current draft as a copy in the same local folder', async () => {
    const { Wrapper } = createWrapper();
    const options = createOptions();
    const { result } = renderHook(() => useLocalDocumentRecovery(options), { wrapper: Wrapper });
    const document = toDocumentSummary(createLocalNote(), 'Disk body', createLists());

    await act(async () => {
      result.current.saveAsCopy(document, {
        content: 'Draft body',
        title: 'Draft title',
      });
    });

    await waitFor(() => {
      expect(options.api.providers.call).toHaveBeenCalledWith(
        'vault', 'create', { workspace: 'vault-1', folder: 'local-folder:Projects' }, { title: 'Draft title copy', content: 'Draft body' },
      );
    });
    expect(options.openNote).toHaveBeenCalledWith(expect.objectContaining({
      id: 'copy-note',
      provider: 'vault', workspace: null,
    }));
    expect(options.trackRecentNote).toHaveBeenCalledWith(expect.objectContaining({
      id: 'copy-note',
    }));
  });
});
