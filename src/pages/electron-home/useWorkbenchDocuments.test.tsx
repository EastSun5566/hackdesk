import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, RepositoryValue } from '@/lib/electron-api';
import type { LocalRevision } from '@/lib/local-vault';
import { HACKMD_NOTE_CHANGED_MESSAGE, HACKMD_NOTE_NOT_FOUND_MESSAGE, LOCAL_NOTE_NOT_FOUND_MESSAGE } from '@/lib/note-errors';

import {
  getDraftKey,
  getNoteIdentityKey,
  type NoteDocumentDraft,
  type NoteIdentity,
  type NotePane,
  type OpenNoteTab,
  type SavedOpenNoteTab,
} from './note-workspace';
import {
  EMPTY_SYNC_ACTIVITY,
  noteSyncKey,
  syncActivityReducer,
  type SyncActivityEvent,
  type SyncActivityState,
} from './note-sync-activity';
import { useWorkbenchDocuments, type WorkbenchDocumentsOptions } from './useWorkbenchDocuments';

function createDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    content: 'Body',
    createdAtMillis: null,
    description: '',
    folderPaths: [],
    id: 'note-1',
    lastChangeUser: null,
    permalink: null,
    publishLink: 'https://hackmd.io/note-1',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: 'short-1',
    tags: [],
    tagsUpdatedAtMillis: null,
    provider: 'hackmd',
    workspace: null,
    title: 'Document title',
    titleUpdatedAtMillis: null,
    updatedAtMillis: null,
    userPath: null,
    writePermission: 'owner',
    ...overrides,
  };
}

function localRevision(contentHash: string, mtimeMs: number): LocalRevision {
  return { contentHash, mtimeMs };
}

function createTab(overrides: Partial<SavedOpenNoteTab> = {}): SavedOpenNoteTab {
  return {
    noteId: 'note-1',
    shortId: 'short-1',
    tabId: 'tab-1',
    provider: 'hackmd',
    workspace: null,
    title: 'Tab title',
    updatedAtMillis: null,
    ...overrides,
  };
}

function createPane(tab: OpenNoteTab): NotePane {
  return {
    activeTabId: tab.tabId,
    paneId: 'pane-1',
    tabIds: [tab.tabId],
  };
}

function remoteDocument(document: DocumentSummary): RepositoryValue<DocumentSummary> {
  return { source: 'remote' as const, data: document };
}

function failedSave(identity: NoteIdentity, error: unknown = new Error('Save failed.')): SyncActivityState {
  const key = noteSyncKey(identity);
  return [
    { type: 'save_started', key, requestId: 1 },
    { type: 'save_failed', key, requestId: 1, error },
  ].reduce<SyncActivityState>((state, event) => syncActivityReducer(state, event as SyncActivityEvent), EMPTY_SYNC_ACTIVITY);
}

function createOptions(overrides: Partial<WorkbenchDocumentsOptions> = {}): WorkbenchDocumentsOptions {
  const tab = createTab();
  const document = createDocument();
  const identity: NoteIdentity = { provider: tab.provider, workspace: tab.workspace, id: tab.noteId };

  return {
    activeTab: tab,
    clearDraft: vi.fn(),
    documentQueriesByKey: new Map([[getNoteIdentityKey(identity), { isFetching: false, isLoading: false }]]),
    documentsByKey: new Map([[getNoteIdentityKey(identity), remoteDocument(document)]]),
    drafts: {},
    syncActivity: EMPTY_SYNC_ACTIVITY,
    tabs: { [tab.tabId]: tab },
    updateDraft: vi.fn(),
    ...overrides,
  };
}

describe('useWorkbenchDocuments', () => {
  it('clears recovered drafts only when a completed fresh read matches both title and content', () => {
    const tab = createTab();
    const key = getNoteIdentityKey({ provider: tab.provider, workspace: tab.workspace, id: tab.noteId });
    const clearDraft = vi.fn();
    const document = createDocument();
    const options = createOptions({
      clearDraft,
      drafts: { [getDraftKey(tab)!]: {
        title: document.title, content: document.content,
        baseTitle: 'Older title', baseContent: 'Older body',
      } },
    });
    const { rerender } = renderHook((props: WorkbenchDocumentsOptions) => useWorkbenchDocuments(props), {
      initialProps: { ...options, documentsByKey: new Map() },
    });
    expect(clearDraft).not.toHaveBeenCalled();
    rerender({ ...options, documentQueriesByKey: new Map([[key, { isFetching: true }]]) });
    expect(clearDraft).not.toHaveBeenCalled();
    rerender({ ...options, documentsByKey: new Map([[key, { source: 'error' as const, error: 'offline', data: document }]]) });
    expect(clearDraft).not.toHaveBeenCalled();
    rerender({ ...options, documentsByKey: new Map([[key, { source: 'cached', data: document }]]) });
    expect(clearDraft).not.toHaveBeenCalled();
    rerender({ ...options, latestLocalRevisionByNoteId: new Map([[tab.noteId, localRevision('newer', 2)]]) });
    expect(clearDraft).not.toHaveBeenCalled();
    rerender({ ...options, documentsByKey: new Map([[key, remoteDocument({ ...document, content: 'Different body' })]]) });
    expect(clearDraft).not.toHaveBeenCalled();
    rerender({ ...options, documentsByKey: new Map([[key, remoteDocument({ ...document, title: 'Different title' })]]) });
    expect(clearDraft).not.toHaveBeenCalled();
    rerender(options);
    expect(clearDraft).toHaveBeenCalledExactlyOnceWith(tab.tabId);
  });

  it('derives dirty state from draft title and content changes', () => {
    const tab = createTab();
    const baseDraft: NoteDocumentDraft = {
      baseContent: 'Body',
      baseTitle: 'Document title',
      content: 'Body',
      title: 'Document title',
    };
    const { result, rerender } = renderHook((props: WorkbenchDocumentsOptions) => useWorkbenchDocuments(props), {
      initialProps: createOptions({
        activeTab: tab,
        drafts: { [getDraftKey(tab)!]: baseDraft },
        tabs: { [tab.tabId]: tab },
      }),
    });

    expect(result.current.isTabDirty(tab)).toBe(false);
    expect(result.current.noteDirty).toBe(false);

    rerender(createOptions({
      activeTab: tab,
      drafts: { [getDraftKey(tab)!]: { ...baseDraft, title: 'Draft title' } },
      tabs: { [tab.tabId]: tab },
    }));

    expect(result.current.isTabDirty(tab)).toBe(true);
    expect(result.current.noteDirty).toBe(true);
  });

  it("counts a new note's draft as unsaved only once it holds something", () => {
    const draftTab: OpenNoteTab = {
      kind: 'draft',
      tabId: 'draft-tab',
      draftId: 'draft-1',
      title: 'Untitled',
      shortId: null,
      updatedAtMillis: null,
    };
    const empty: NoteDocumentDraft = { title: 'Untitled', content: '', baseTitle: 'Untitled', baseContent: '' };
    const { result, rerender } = renderHook((props: WorkbenchDocumentsOptions) => useWorkbenchDocuments(props), {
      initialProps: createOptions({
        activeTab: draftTab,
        drafts: { [getDraftKey(draftTab)!]: empty },
        tabs: { [draftTab.tabId]: draftTab },
      }),
    });

    // An untouched Untitled draft is not kept, so closing it or quitting asks nothing, but it can
    // still be saved.
    expect(result.current.isTabDirty(draftTab)).toBe(false);
    expect(result.current.noteDirty).toBe(true);

    rerender(createOptions({
      activeTab: draftTab,
      drafts: { [getDraftKey(draftTab)!]: { ...empty, content: '# Plan' } },
      tabs: { [draftTab.tabId]: draftTab },
    }));
    expect(result.current.isTabDirty(draftTab)).toBe(true);
  });

  it('derives loading, cached, save failed, and saved sync states', () => {
    const tab = createTab();
    const identity = { provider: tab.provider, workspace: tab.workspace, id: tab.noteId };
    const key = getNoteIdentityKey(identity);
    const { result, rerender } = renderHook((props: WorkbenchDocumentsOptions) => useWorkbenchDocuments(props), {
      initialProps: createOptions({
        documentQueriesByKey: new Map([[key, { isLoading: true }]]),
        documentsByKey: new Map(),
      }),
    });

    expect(result.current.getTabSyncState(tab)).toBe('loading');

    rerender(createOptions({
      documentsByKey: new Map([[key, { source: 'error' as const, error: 'offline', data: createDocument() }]]),
    }));
    expect(result.current.getTabSyncState(tab)).toBe('cached');

    rerender(createOptions({
      documentsByKey: new Map([[key, { source: 'error' as const, error: 'offline' }]]),
    }));
    expect(result.current.getTabSyncState(tab)).toBe('save_failed');

    rerender(createOptions({
      syncActivity: failedSave(identity),
    }));
    expect(result.current.getTabSyncState(tab)).toBe('save_failed');

    rerender(createOptions());
    expect(result.current.getTabSyncState(tab)).toBe('saved');
  });

  it('marks a clean background tab that has not loaded yet as saved, not unsaved', () => {
    const tab = createTab();
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      documentQueriesByKey: new Map(),
      documentsByKey: new Map(),
    })));

    expect(result.current.isTabDirty(tab)).toBe(false);
    expect(result.current.getTabSyncState(tab)).toBe('saved');
  });

  it('keeps the active editor mounted during background document refetches', () => {
    const tab = createTab();
    const pane = createPane(tab);
    const identity = { provider: tab.provider, workspace: tab.workspace, id: tab.noteId };
    const key = getNoteIdentityKey(identity);
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      documentQueriesByKey: new Map([[key, { isFetching: true, isLoading: false }]]),
    })));

    expect(result.current.getTabSyncState(tab)).toBe('saved');
    expect(result.current.getPaneView(pane).isLoading).toBe(false);
  });

  it('uses draft title snapshots for pane tabs', () => {
    const tab = createTab();
    const pane = createPane(tab);
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      drafts: {
        [getDraftKey(tab)!]: {
          baseContent: 'Body',
          baseTitle: 'Document title',
          content: 'Body',
          title: 'Draft title',
        },
      },
      tabs: { [tab.tabId]: tab },
    })));

    expect(result.current.getPaneTabs(pane)[0]).toMatchObject({ title: 'Draft title' });
  });

  it('builds pane view with active document and mutation flags', () => {
    const tab = createTab();
    const pane = createPane(tab);
    const identity = { provider: tab.provider, workspace: tab.workspace, id: tab.noteId };
    const key = noteSyncKey(identity);
    const syncActivity = ([
      { type: 'save_started', key, requestId: 1 },
      { type: 'delete_started', key, requestId: 2 },
      { type: 'upload_started', key },
    ] as SyncActivityEvent[]).reduce(syncActivityReducer, EMPTY_SYNC_ACTIVITY);
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      syncActivity,
      tabs: { [tab.tabId]: tab },
    })));

    expect(result.current.getPaneView(pane)).toMatchObject({
      activeTab: tab,
      content: 'Body',
      document: createDocument(),
      isDeleting: true,
      isSaving: true,
      isSavingMetadata: true,
      isUploadingImage: true,
      selectedNote: { title: 'Document title' },
      syncState: 'saving',
      title: 'Document title',
    });
  });

  it('exposes disk changed recovery only for matching failed local saves', () => {
    const tab = createTab();
    const pane = createPane(tab);
    const identity = { provider: tab.provider, workspace: tab.workspace, id: tab.noteId };
    const { result, rerender } = renderHook((props: WorkbenchDocumentsOptions) => useWorkbenchDocuments(props), {
      initialProps: createOptions({
        syncActivity: failedSave(identity, new Error('File changed on disk. Reload it or save a copy before writing.')),
        tabs: { [tab.tabId]: tab },
      }),
    });

    expect(result.current.getPaneView(pane).recovery).toEqual({
      kind: 'disk_changed',
      message: 'File changed on disk. Reload it or save a copy before writing.',
    });

    rerender(createOptions({
      syncActivity: failedSave(identity, new Error('Network failed.')),
      tabs: { [tab.tabId]: tab },
    }));

    expect(result.current.getPaneView(pane).recovery).toBeNull();
  });

  it('exposes HackMD change recovery only for the note whose save was rejected', () => {
    const tab = createTab();
    const other = createTab({ noteId: 'note-2', tabId: 'tab-2' });
    const options = createOptions({
      syncActivity: failedSave({ provider: tab.provider, workspace: tab.workspace, id: tab.noteId }, new Error(HACKMD_NOTE_CHANGED_MESSAGE)),
      tabs: { [tab.tabId]: tab, [other.tabId]: other },
    });
    const { result } = renderHook(() => useWorkbenchDocuments(options));

    expect(result.current.getPaneView(createPane(tab)).recovery).toEqual({ kind: 'remote_changed', message: HACKMD_NOTE_CHANGED_MESSAGE });
    expect(result.current.getPaneView(createPane(tab)).syncState).toBe('save_failed');
    expect(result.current.getPaneView(createPane(other)).recovery).toBeNull();
  });

  it('marks dirty local tabs as failed when the file changed on disk', () => {
    const baseRevision = localRevision('old', 1);
    const latestRevision = localRevision('new', 2);
    const tab = createTab({
      localRevision: baseRevision,
      provider: 'vault', workspace: null,
    });
    const pane = createPane(tab);
    const identity = { provider: tab.provider, workspace: tab.workspace, id: tab.noteId };
    const key = getNoteIdentityKey(identity);
    const document = createDocument({
      id: tab.noteId,
      provider: 'vault', workspace: null,
    }) as DocumentSummary & { localRevision: LocalRevision };
    document.localRevision = baseRevision;
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      activeTab: tab,
      documentsByKey: new Map([[key, remoteDocument(document)]]),
      drafts: {
        [getDraftKey(tab)!]: {
          baseContent: 'Body',
          baseRevision,
          baseTitle: 'Document title',
          content: 'Draft body',
          title: 'Document title',
        },
      },
      latestLocalRevisionByNoteId: new Map([[tab.noteId, latestRevision]]),
      tabs: { [tab.tabId]: tab },
    })));

    expect(result.current.getTabSyncState(tab)).toBe('conflict');
    expect(result.current.getPaneView(pane).recovery).toEqual({
      kind: 'disk_changed',
      message: 'File changed on disk. Reload it or save a copy before writing.',
    });
  });

  it('writes title and content drafts while preserving base values', () => {
    const tab = createTab();
    const updateDraft = vi.fn();
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      tabs: { [tab.tabId]: tab },
      updateDraft,
    })));

    result.current.handleDocumentTitleChange(tab, 'Next title');
    result.current.handleDocumentContentChange(tab, 'Next body');

    const applied = updateDraft.mock.calls.map(([tabId, draft]) => [tabId, draft(undefined)]);
    expect(applied[0]).toEqual([tab.tabId, {
      baseContent: 'Body',
      baseTitle: 'Document title',
      content: 'Body',
      title: 'Next title',
    }]);
    expect(applied[1]).toEqual([tab.tabId, {
      baseContent: 'Body',
      baseTitle: 'Document title',
      content: 'Next body',
      title: 'Document title',
    }]);
  });

  it('starts a draft from the note the cache holds when the edit applies, not from an older render', () => {
    const tab = createTab();
    const updateDraft = vi.fn();
    // This render still has the note from before a save; the save has already updated the cache.
    const saved = createDocument({ content: 'Saved body' });
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      tabs: { [tab.tabId]: tab },
      readLatestDocument: () => ({ source: 'remote', data: saved }),
      updateDraft,
    })));

    result.current.handleDocumentContentChange(tab, 'Next body');
    const draft = updateDraft.mock.calls[0][1];

    // The save cleared the draft, so the edit starts a new one from the saved note.
    expect(draft(undefined)).toMatchObject({ content: 'Next body', baseContent: 'Saved body' });
    // A draft already in state keeps its own base.
    expect(draft({ title: 'Document title', content: 'Typed', baseTitle: 'Document title', baseContent: 'Saved body' }))
      .toMatchObject({ content: 'Next body', baseContent: 'Saved body' });
  });

  it('leaves nothing unsaved when an edit to a note with Windows line endings is undone', () => {
    const tab = createTab();
    const updateDraft = vi.fn();
    const windows = createDocument({ content: 'One\r\nTwo' });
    const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
      tabs: { [tab.tabId]: tab },
      readLatestDocument: () => ({ source: 'remote', data: windows }),
      updateDraft,
    })));

    result.current.handleDocumentContentChange(tab, 'One\nTwo!');
    const edited = updateDraft.mock.calls[0][1](undefined);
    expect(edited).toMatchObject({ content: 'One\nTwo!', baseContent: 'One\r\nTwo' });

    result.current.handleDocumentContentChange(tab, 'One\nTwo');
    expect(updateDraft.mock.calls[1][1](edited)).toMatchObject({ content: 'One\r\nTwo', baseContent: 'One\r\nTwo' });
  });

  describe('unavailable original notes', () => {
    const tab = createTab({ provider: 'vault', workspace: null });
    const key = getNoteIdentityKey({ provider: tab.provider, workspace: tab.workspace, id: tab.noteId });
    const draft = { title: 'Edited title', content: 'Edited body', baseTitle: 'Document title', baseContent: 'Body' };
    const optionsWith = (result: RepositoryValue<DocumentSummary> | undefined, query = { isFetching: false, isLoading: false }) => createOptions({
      activeTab: tab,
      tabs: { [tab.tabId]: tab },
      drafts: { [getDraftKey(tab)!]: draft },
      documentQueriesByKey: new Map([[key, query]]),
      documentsByKey: new Map([[key, result]]),
    });

    it.each([
      ['local deletion', LOCAL_NOTE_NOT_FOUND_MESSAGE],
      ['remote missing note', HACKMD_NOTE_NOT_FOUND_MESSAGE],
    ])('treats %s as missing, ignores cached content and keeps the draft', (_, error) => {
      const clearDraft = vi.fn();
      const document = createDocument({ provider: tab.provider, workspace: tab.workspace });
      const options = { ...optionsWith({ source: 'error' as const, error: `Error invoking remote method: Error: ${error}`, data: document }), clearDraft };
      const { result } = renderHook(() => useWorkbenchDocuments(options));
      const view = result.current.getPaneView(createPane(tab));
      expect(view.document).toBeUndefined();
      expect(view.unavailable).toMatchObject({ kind: 'missing', hasDraft: true });
      expect(view).toMatchObject({ title: 'Edited title', content: 'Edited body', syncState: 'save_failed' });
      expect(result.current.isTabDirty(tab)).toBe(true);
      expect(clearDraft).not.toHaveBeenCalled();
    });

    it('reports a temporary read error without a document, but keeps a usable cached copy editable', () => {
      const failed = renderHook(() => useWorkbenchDocuments(optionsWith({ source: 'error' as const, error: 'EACCES: permission denied' })));
      expect(failed.result.current.getPaneView(createPane(tab)).unavailable).toEqual({
        kind: 'read_error', message: 'EACCES: permission denied', hasDraft: true, isRetrying: false,
      });
      const cached = renderHook(() => useWorkbenchDocuments(optionsWith({ source: 'error' as const, error: 'offline', data: createDocument({ provider: tab.provider, workspace: tab.workspace }) })));
      expect(cached.result.current.getPaneView(createPane(tab))).toMatchObject({ unavailable: null, document: { id: 'note-1' } });
    });

    it('shows loading, not an unavailable note, while the first read is pending', () => {
      const { result } = renderHook(() => useWorkbenchDocuments(optionsWith(undefined, { isFetching: true, isLoading: true })));
      expect(result.current.getPaneView(createPane(tab))).toMatchObject({ isLoading: true, unavailable: null });
    });

    it('keeps independent drafts for two missing notes', () => {
      const second = createTab({ tabId: 'tab-2', noteId: 'note-2', provider: 'vault', workspace: null });
      const secondKey = getNoteIdentityKey({ provider: second.provider, workspace: second.workspace, id: second.noteId });
      const missing: RepositoryValue<DocumentSummary> = { source: 'error' as const, error: LOCAL_NOTE_NOT_FOUND_MESSAGE };
      const { result } = renderHook(() => useWorkbenchDocuments(createOptions({
        activeTab: tab,
        tabs: { [tab.tabId]: tab, [second.tabId]: second },
        drafts: { [getDraftKey(tab)!]: draft, [getDraftKey(second)!]: { ...draft, title: 'Second', content: 'Second body' } },
        documentQueriesByKey: new Map([[key, { isFetching: false }], [secondKey, { isFetching: false }]]),
        documentsByKey: new Map([[key, missing], [secondKey, missing]]),
      })));
      expect(result.current.getPaneView(createPane(tab))).toMatchObject({ content: 'Edited body', unavailable: { kind: 'missing' } });
      expect(result.current.getPaneView(createPane(second))).toMatchObject({ content: 'Second body', unavailable: { kind: 'missing' } });
    });
  });
});
