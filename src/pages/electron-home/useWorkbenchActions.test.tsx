import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { getFeatures } from '@/core/providers/features';
import { NEW_TAB_OPENS_KEY } from './new-tab-preference';
import type { OpenNoteTab, NoteWorkspaceState, SavedOpenNoteTab } from './note-workspace';
import {
  useWorkbenchActions,
  type WorkbenchActionHandlers,
  type WorkbenchActionsOptions,
} from './useWorkbenchActions';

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

function createWorkspaceState(tabs: OpenNoteTab[] = [createTab()]): NoteWorkspaceState {
  const tabMap = Object.fromEntries(tabs.map((tab) => [tab.tabId, tab]));

  return {
    activePaneId: 'pane-1',
    drafts: {},
    panes: [{
      activeTabId: tabs[0]?.tabId ?? null,
      paneId: 'pane-1',
      tabIds: tabs.map((tab) => tab.tabId),
    }],
    layout: { type: 'pane', paneId: 'pane-1' },
    zoomedPaneId: null,
    backStack: [],
    forwardStack: [],
    recentlyClosedTabs: [],
    scopeKey: 'personal',
    tabs: tabMap,
    version: 3,
  };
}

function createHandlers(overrides: Partial<WorkbenchActionHandlers> = {}): WorkbenchActionHandlers {
  return {
    closeActiveTab: vi.fn(),
    closeOtherTabs: vi.fn(),
    closeTabsToRight: vi.fn(),
    createFolder: vi.fn(),
    createNote: vi.fn(),
    deleteSelectedFolder: vi.fn(),
    deleteSelectedNote: vi.fn(),
    duplicateActiveTab: vi.fn(),
    openBlankTab: vi.fn(),
    exportDebugLogs: vi.fn(),
    runPluginCommand: vi.fn(),
    toggleView: vi.fn(),
    attachImage: vi.fn(),
    aiAssist: vi.fn(),
    dictate: vi.fn(),
    findInNote: vi.fn(),
    focusEditor: vi.fn(),
    focusInspector: vi.fn(),
    focusNavigator: vi.fn(),
    focusNextPane: vi.fn(),
    focusNextTab: vi.fn(),
    focusPreviousPane: vi.fn(),
    focusPreviousTab: vi.fn(),
    openWorkspaceSwitcher: vi.fn(),
    focusWorkspaceSearch: vi.fn(),
    goHistory: vi.fn(),
    importMarkdownNote: vi.fn(),
    moveTabToOtherPane: vi.fn(),
    navigateBack: vi.fn(),
    navigateForward: vi.fn(),
    openKeyboardShortcuts: vi.fn(),
    focusNextRegion: vi.fn(() => true),
    openQuickOpen: vi.fn(),
    openNewWindow: vi.fn(),
    openSelectedWebEditor: vi.fn(),
    showNoteVersions: vi.fn(),
    openAsBook: vi.fn(),
    askNotes: vi.fn(),
    presentNote: vi.fn(),
    createNoteFromTemplate: vi.fn(),
    saveAsTemplate: vi.fn(),
    openAdjacentChapter: vi.fn(),
    showTrash: vi.fn(),
    openSettings: vi.fn(),
    refreshWorkspace: vi.fn(),
    renameSelectedFolder: vi.fn(),
    reopenLastClosedTab: vi.fn(),
    saveNote: vi.fn(),
    setEditorMode: vi.fn(),
    splitPaneRight: vi.fn(),
    splitPaneDown: vi.fn(),
    focusPaneInDirection: vi.fn(),
    togglePaneZoom: vi.fn(),
    equalizePanes: vi.fn(),
    toggleInspector: vi.fn(),
    toggleNavigator: vi.fn(),
    toggleTheme: vi.fn(),
    toggleKeyHints: vi.fn(),
    openLeaderMenu: vi.fn(),
    toggleHackMode: vi.fn(),
    openViewOptions: vi.fn(),
    renameNote: vi.fn(),
    duplicateSelectedNote: vi.fn(),
    moveNoteToFolder: vi.fn(),
    revealNoteInFinder: vi.fn(),
    copyNoteLink: vi.fn(),
    copyMarkdownLink: vi.fn(),
    copyNoteContent: vi.fn(),
    noteSettings: vi.fn(),
    shareNote: vi.fn(),
    moveTab: vi.fn(),
    toggleBookContents: vi.fn(),
    closeBook: vi.fn(),
    changeLocalVault: vi.fn(),
    revealVaultInFinder: vi.fn(),
    clearOfflineCopies: vi.fn(),
    ...overrides,
  };
}

function createOptions(overrides: Partial<WorkbenchActionsOptions> = {}): WorkbenchActionsOptions {
  return {
    bookContentsHidden: false,
    bookOpen: false,
    canModifySelectedFolder: false,
    hasLocalVault: false,
    keyHintsVisible: true,
    editorMode: 'standard',
    handlers: createHandlers(),
    hasActiveTab: true,
    inspectorCollapsed: true,
    isSavingNote: false,
    navigatorCollapsed: false,
    noteDirty: true,
    workspaceProblem: null,
    workspaceFeatures: getFeatures('hackmd'),
    noteFeatures: getFeatures('hackmd'),
    selectedFolderId: null,
    selectedNoteId: 'note-1',
    workspaceState: createWorkspaceState(),
    ...overrides,
  };
}

describe('useWorkbenchActions', () => {
  it('creates initial drafts with New Note and New Tab without enabling folder writes', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({
      handlers, canStartDraft: true, workspaceProblem: 'Connect HackMD in Settings first.', hasActiveTab: false,
    })));
    act(() => { result.current.runAction('new-note'); result.current.runAction('new-tab'); result.current.runAction('new-folder'); });
    expect(handlers.createNote).toHaveBeenCalledTimes(2);
    expect(handlers.createFolder).not.toHaveBeenCalled();
    expect(handlers.runPluginCommand).not.toHaveBeenCalled();
  });
  it('runs save-note only when the action context allows saving', () => {
    const handlers = createHandlers();
    const { result, rerender } = renderHook((props: WorkbenchActionsOptions) => useWorkbenchActions(props), {
      initialProps: createOptions({ handlers }),
    });

    result.current.runAction('save-note');
    expect(handlers.saveNote).toHaveBeenCalledOnce();

    rerender(createOptions({ handlers, noteDirty: false }));
    result.current.runAction('save-note');
    expect(handlers.saveNote).toHaveBeenCalledOnce();

    rerender(createOptions({ handlers, isSavingNote: true }));
    result.current.runAction('save-note');
    expect(handlers.saveNote).toHaveBeenCalledOnce();
  });

  it('routes find-in-note to the note search handler', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));

    result.current.runAction('find-in-note');

    expect(handlers.findInNote).toHaveBeenCalledOnce();
  });

  it('routes Quick Open separately from the command palette plugin', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));

    result.current.runAction('hackdesk.palette.show');
    result.current.runAction('open-quick-open');

    expect(handlers.runPluginCommand).toHaveBeenCalledExactlyOnceWith('hackdesk.palette.show');
    expect(handlers.openQuickOpen).toHaveBeenCalledOnce();
  });

  it('routes a plugin\'s view to showing it, and its commands to the plugin', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));
    result.current.runAction('hackdesk.slides.view');
    expect(handlers.toggleView).toHaveBeenCalledWith('hackdesk.slides.view');
    expect(handlers.runPluginCommand).not.toHaveBeenCalled();
    result.current.runAction('hackdesk.export.markdown');
    expect(handlers.runPluginCommand).toHaveBeenCalledWith('hackdesk.export.markdown');
  });

  it('routes show-trash to the trash handler', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));

    result.current.runAction('show-trash');

    expect(handlers.showTrash).toHaveBeenCalledOnce();
  });

  it('routes attach-image to the attachment handler', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));

    result.current.runAction('attach-image');

    expect(handlers.attachImage).toHaveBeenCalledOnce();
  });

  it('routes ai-assist to the AI Assist handler', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));

    result.current.runAction('ai-assist');

    expect(handlers.aiAssist).toHaveBeenCalledOnce();
  });

  it('routes dictate to the dictation handler', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));

    result.current.runAction('dictate');

    expect(handlers.dictate).toHaveBeenCalledOnce();
  });

  it('routes editor mode actions and ignores the active mode', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({ handlers })));

    result.current.runAction('set-editor-mode-standard');
    result.current.runAction('set-editor-mode-vim');
    result.current.runAction('set-editor-mode-helix');
    result.current.runAction('set-editor-mode-emacs');
    result.current.runAction('set-editor-mode-kakoune');

    expect(handlers.setEditorMode).toHaveBeenNthCalledWith(1, 'vim');
    expect(handlers.setEditorMode).toHaveBeenNthCalledWith(2, 'helix');
    expect(handlers.setEditorMode).toHaveBeenNthCalledWith(3, 'emacs');
    expect(handlers.setEditorMode).toHaveBeenNthCalledWith(4, 'kakoune');
    expect(handlers.setEditorMode).toHaveBeenCalledTimes(4);
  });

  it('opens a blank tab by default and respects the duplicate preference', () => {
    window.localStorage.removeItem(NEW_TAB_OPENS_KEY);
    const handlers = createHandlers();
    const { result, rerender } = renderHook((props: WorkbenchActionsOptions) => useWorkbenchActions(props), {
      initialProps: createOptions({ handlers, hasActiveTab: true }),
    });

    result.current.runAction('new-tab');
    expect(handlers.openBlankTab).toHaveBeenCalledOnce();
    expect(handlers.duplicateActiveTab).not.toHaveBeenCalled();
    expect(handlers.focusEditor).toHaveBeenCalledOnce();

    window.localStorage.setItem(NEW_TAB_OPENS_KEY, 'duplicate');
    rerender(createOptions({ handlers, hasActiveTab: true }));
    result.current.runAction('new-tab');
    expect(handlers.duplicateActiveTab).toHaveBeenCalledOnce();

    window.localStorage.removeItem(NEW_TAB_OPENS_KEY);
    rerender(createOptions({ handlers, hasActiveTab: false, workspaceState: createWorkspaceState([]) }));
    result.current.runAction('new-tab');
    expect(handlers.openBlankTab).toHaveBeenCalledTimes(2);

    window.localStorage.setItem(NEW_TAB_OPENS_KEY, 'duplicate');
    rerender(createOptions({ handlers, hasActiveTab: false, workspaceState: createWorkspaceState([]) }));
    result.current.runAction('new-tab');
    expect(handlers.runPluginCommand).toHaveBeenCalledExactlyOnceWith('hackdesk.palette.show');
  });

  it('does not run disabled actions', () => {
    const handlers = createHandlers();
    const { result } = renderHook(() => useWorkbenchActions(createOptions({
      handlers,
      selectedNoteId: null,
      workspaceState: createWorkspaceState([]),
    })));

    result.current.runAction('save-note');
    result.current.runAction('find-in-note');

    expect(handlers.saveNote).not.toHaveBeenCalled();
    expect(handlers.findInNote).not.toHaveBeenCalled();
  });

  it('routes back and forward navigation only when history is available', () => {
    const handlers = createHandlers();
    const { result, rerender } = renderHook((props: WorkbenchActionsOptions) => useWorkbenchActions(props), {
      initialProps: createOptions({ handlers }),
    });

    result.current.runAction('navigate-back');
    result.current.runAction('navigate-forward');
    expect(handlers.navigateBack).not.toHaveBeenCalled();
    expect(handlers.navigateForward).not.toHaveBeenCalled();

    rerender(createOptions({
      handlers,
      workspaceState: {
        ...createWorkspaceState(),
        backStack: [{ paneId: 'pane-1', tabId: 'tab-1' }],
        forwardStack: [{ paneId: 'pane-1', tabId: 'tab-1' }],
      },
    }));
    result.current.runAction('navigate-back');
    result.current.runAction('navigate-forward');

    expect(handlers.navigateBack).toHaveBeenCalledOnce();
    expect(handlers.navigateForward).toHaveBeenCalledOnce();
  });
});
