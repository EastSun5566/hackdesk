import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const confirmDialogMock = vi.hoisted(() => vi.fn());

vi.mock('@/components/ConfirmDialogHost', () => ({
  confirmDialog: confirmDialogMock,
}));

import type { NoteSummary } from '@/lib/electron-api';
import type { FolderTreeNote } from '@/lib/hackmd-folders';

import type { DocumentSyncState } from './DocumentDetail';
import type { NotePane, OpenNoteTab, SavedOpenNoteTab } from './note-workspace';
import { useWorkbenchTabLifecycle, type WorkbenchTabLifecycleOptions } from './useWorkbenchTabLifecycle';

function createTab(overrides: Partial<SavedOpenNoteTab> = {}): SavedOpenNoteTab {
  return {
    noteId: 'note-1',
    shortId: 'short-1',
    tabId: 'tab-1',
    provider: 'hackmd',
    workspace: null,
    title: 'Test note',
    updatedAtMillis: null,
    ...overrides,
  };
}

function createNote(overrides: Partial<NoteSummary> = {}): NoteSummary {
  return {
    content: null,
    createdAtMillis: null,
    description: '',
    folderPaths: [],
    id: 'note-next',
    lastChangeUser: null,
    permalink: null,
    publishLink: 'https://hackmd.io/note-next',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: 'note-next',
    tags: [],
    tagsUpdatedAtMillis: null,
    provider: 'hackmd',
    workspace: null,
    title: 'Next note',
    titleUpdatedAtMillis: null,
    updatedAtMillis: null,
    userPath: null,
    writePermission: 'owner',
    ...overrides,
  };
}

function mockConfirm(confirmed: boolean) {
  confirmDialogMock.mockResolvedValue({ confirmed });
}

function createVisibleEntry(note = createNote()): FolderTreeNote {
  return {
    folderLabel: 'Root',
    folderPath: [],
    note,
  };
}

function createOptions(overrides: Partial<WorkbenchTabLifecycleOptions> = {}): WorkbenchTabLifecycleOptions {
  const firstTab = createTab({ tabId: 'tab-1', title: 'One' });
  const secondTab = createTab({ noteId: 'note-2', shortId: 'short-2', tabId: 'tab-2', title: 'Two' });
  const pane: NotePane = {
    activeTabId: firstTab.tabId,
    paneId: 'pane-1',
    tabIds: [firstTab.tabId, secondTab.tabId],
  };

  return {
    activePaneId: pane.paneId,
    autoSelectSuppressionRef: { current: null },
    closeOtherTabs: vi.fn(),
    closeTab: vi.fn(),
    closeTabsToRight: vi.fn(),
    focusEditor: vi.fn(),
    getAutoSelectSuppressionKey: vi.fn(() => 'suppressed-next'),
    getTabSyncState: vi.fn((): DocumentSyncState => 'saved'),
    getTabTitle: vi.fn((tab: OpenNoteTab) => tab.title),
    isTabOpenElsewhere: () => false,
    isTabDirty: vi.fn(() => false),
    manualEmptyWorkspaceRef: { current: false },
    panes: [pane],
    selectTab: vi.fn(),
    tabs: {
      [firstTab.tabId]: firstTab,
      [secondTab.tabId]: secondTab,
    },
    visibleEntries: [createVisibleEntry()],
    ...overrides,
  };
}

describe('useWorkbenchTabLifecycle', () => {
  beforeEach(() => {
    confirmDialogMock.mockReset();
    mockConfirm(true);
  });

  it('closes a clean tab without confirmation', async () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));

    await act(async () => {
      expect(await result.current.requestCloseTab('tab-1')).toBe(true);
    });

    expect(confirmDialogMock).not.toHaveBeenCalled();
    expect(options.closeTab).toHaveBeenCalledWith('tab-1');
  });

  it('keeps a dirty tab open when close confirmation is canceled', async () => {
    mockConfirm(false);
    const options = createOptions({
      isTabDirty: vi.fn((tab: OpenNoteTab) => tab.tabId === 'tab-1'),
    });
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));

    await act(async () => {
      expect(await result.current.requestCloseTab('tab-1')).toBe(false);
    });

    expect(confirmDialogMock).toHaveBeenCalledOnce();
    expect(options.closeTab).not.toHaveBeenCalled();
  });

  it('closes a dirty tab after confirmation', async () => {
    const options = createOptions({
      isTabDirty: vi.fn((tab: OpenNoteTab) => tab.tabId === 'tab-1'),
    });
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));

    await act(async () => {
      expect(await result.current.requestCloseTab('tab-1')).toBe(true);
    });

    expect(confirmDialogMock).toHaveBeenCalledOnce();
    expect(options.closeTab).toHaveBeenCalledWith('tab-1');
  });

  it('includes save failed inactive tabs in close confirmation', async () => {
    mockConfirm(false);
    const options = createOptions({
      getTabSyncState: vi.fn((tab: OpenNoteTab): DocumentSyncState => (tab.tabId === 'tab-2' ? 'save_failed' : 'saved')),
    });
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));

    await act(async () => {
      expect(await result.current.confirmCloseUnsafeTabs(Object.values(options.tabs), 'Close HackDesk', 'Close')).toBe(false);
    });

    expect(confirmDialogMock).toHaveBeenCalledOnce();
    expect(confirmDialogMock).toHaveBeenCalledWith(expect.objectContaining({
      detail: '1 note has a failed save. Closing will discard drafts that have not been saved.',
    }));
    expect(options.closeTab).not.toHaveBeenCalled();
  });

  it('explains retained drafts for window close while tab close still discards', async () => {
    const options = createOptions({ isTabDirty: () => true });
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));
    await act(async () => {
      await result.current.confirmCloseUnsafeTabs(Object.values(options.tabs), 'Close HackDesk', 'Close', 'retain');
    });
    expect(confirmDialogMock).toHaveBeenLastCalledWith(expect.objectContaining({
      message: 'Close HackDesk with unsaved changes?',
      detail: expect.stringContaining('Closing keeps your unsaved changes as drafts.'),
      destructive: false,
    }));
    await act(async () => { await result.current.requestCloseTab('tab-1'); });
    expect(confirmDialogMock).toHaveBeenLastCalledWith(expect.objectContaining({
      detail: expect.stringContaining('Closing will discard drafts'),
      destructive: true,
    }));
  });

  it('closes a tab without asking while another window has the note, but still asks to close the window', async () => {
    const options = createOptions({ isTabDirty: () => true, isTabOpenElsewhere: (tab) => tab.tabId === 'tab-1' });
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));
    mockConfirm(false);
    confirmDialogMock.mockClear();
    await act(async () => { await result.current.requestCloseTab('tab-1'); });
    expect(confirmDialogMock).not.toHaveBeenCalled();
    expect(options.closeTab).toHaveBeenCalledWith('tab-1');
    await act(async () => { await result.current.requestCloseTab('tab-2'); });
    expect(confirmDialogMock).toHaveBeenCalledOnce();
    await act(async () => {
      await result.current.confirmCloseUnsafeTabs([options.tabs['tab-1']], 'Close HackDesk', 'Close', 'retain');
    });
    expect(confirmDialogMock).toHaveBeenCalledTimes(2);
  });

  it('asks about a note only when its last tab closes, and counts it once', async () => {
    const tabs = {
      'tab-1': createTab({ tabId: 'tab-1', title: 'One' }),
      'tab-2': createTab({ tabId: 'tab-2', title: 'One' }),
    };
    const options = createOptions({ isTabDirty: () => true, tabs });
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));

    // The note's unsaved text stays open in the other tab.
    await act(async () => { await result.current.requestCloseTab('tab-1'); });
    expect(confirmDialogMock).not.toHaveBeenCalled();
    expect(options.closeTab).toHaveBeenCalledWith('tab-1');

    await act(async () => { await result.current.confirmCloseUnsafeTabs(Object.values(tabs), 'Close Tabs', 'Close'); });
    expect(confirmDialogMock).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Close “One”?',
      detail: expect.stringContaining('1 note has unsaved changes'),
    }));
  });

  it('closes other tabs and tabs to the right in the target pane only after confirmation', async () => {
    const options = createOptions({
      isTabDirty: vi.fn((tab: OpenNoteTab) => tab.tabId === 'tab-2'),
    });
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));

    await act(async () => {
      await result.current.requestCloseOtherTabs('pane-1', 'tab-1');
      await result.current.requestCloseTabsToRight('pane-1', 'tab-1');
    });

    expect(confirmDialogMock).toHaveBeenCalledTimes(2);
    expect(options.closeOtherTabs).toHaveBeenCalledWith('pane-1', 'tab-1');
    expect(options.closeTabsToRight).toHaveBeenCalledWith('pane-1', 'tab-1');
  });

  it('focuses the requested tab index and the last tab index', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchTabLifecycle(options));

    expect(result.current.focusTabAtIndex(0)).toBe(true);
    expect(result.current.focusTabAtIndex(-1)).toBe(true);

    expect(options.selectTab).toHaveBeenNthCalledWith(1, 'pane-1', 'tab-1');
    expect(options.selectTab).toHaveBeenNthCalledWith(2, 'pane-1', 'tab-2');
    expect(options.focusEditor).toHaveBeenCalledTimes(2);
  });
});
