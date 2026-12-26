import { useCallback } from 'react';
import { confirmDialog } from '@/components/ConfirmDialogHost';
import type { MutableRefObject } from 'react';
import { toast } from '@/components/ui/toast';

import type { ConfirmDialogOptions, NoteSummary } from '@/lib/electron-api';
import type { FolderTreeNote } from '@/lib/hackmd-folders';

import type { DocumentSyncState } from './DocumentDetail';
import { getDraftKey, isBlankNoteTab, type NotePane, type OpenNoteTab } from './note-workspace';

export type WorkbenchTabLifecycleOptions = {
  autoSelectSuppressionRef: MutableRefObject<string | null>;
  closeOtherTabs: (paneId: string, keepTabId: string) => void;
  closeTab: (tabId: string) => void;
  closeTabsToRight: (paneId: string, tabId: string) => void;
  focusEditor: () => void;
  getAutoSelectSuppressionKey: (note: NoteSummary | null) => string;
  getTabSyncState: (tab: OpenNoteTab) => DocumentSyncState;
  getTabTitle: (tab: OpenNoteTab) => string;
  isTabDirty: (tab: OpenNoteTab) => boolean;
  /** Whether another window has the tab's note open too. It keeps the unsaved text. */
  isTabOpenElsewhere: (tab: OpenNoteTab) => boolean;
  manualEmptyWorkspaceRef: MutableRefObject<boolean>;
  panes: NotePane[];
  activePaneId: string;
  tabs: Record<string, OpenNoteTab>;
  visibleEntries: FolderTreeNote[];
  selectTab: (paneId: string, tabId: string) => void;
};

type TabsToClose = 'tab' | 'others' | 'right';

async function confirmClose(question: ConfirmDialogOptions) {
  try {
    const { confirmed } = await confirmDialog(question);
    return confirmed;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to confirm close.');
    return false;
  }
}

export function useWorkbenchTabLifecycle({
  autoSelectSuppressionRef,
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  focusEditor,
  getAutoSelectSuppressionKey,
  getTabSyncState,
  getTabTitle,
  isTabDirty,
  isTabOpenElsewhere,
  manualEmptyWorkspaceRef,
  panes,
  activePaneId,
  tabs,
  visibleEntries,
  selectTab,
}: WorkbenchTabLifecycleOptions) {
  // One tab per note whose unsaved text goes when these tabs close. A note still open in another tab
  // keeps its text there.
  const getUnsafeTabs = useCallback((closingTabs: OpenNoteTab[]) => {
    const closingIds = new Set(closingTabs.map((tab) => tab.tabId));
    const settled = new Set(Object.values(tabs).filter((tab) => !closingIds.has(tab.tabId)).map(getDraftKey));
    return closingTabs.filter((tab) => {
      const key = getDraftKey(tab);
      if (settled.has(key)) return false;
      settled.add(key);
      return isTabDirty(tab) || getTabSyncState(tab) === 'save_failed';
    });
  }, [getTabSyncState, isTabDirty, tabs]);

  /** What to ask before these tabs close, or null when nothing would be lost. */
  const getCloseQuestion = useCallback((candidateTabs: OpenNoteTab[], title: string, confirmLabel: string, draftDisposition: 'discard' | 'retain' = 'discard'): ConfirmDialogOptions | null => {
    const unsafeTabs = getUnsafeTabs(candidateTabs)
      .filter((tab) => draftDisposition === 'retain' || !isTabOpenElsewhere(tab));
    if (unsafeTabs.length === 0) return null;

    const firstTitle = getTabTitle(unsafeTabs[0]) || 'Untitled';
    const failedCount = unsafeTabs.filter((tab) => getTabSyncState(tab) === 'save_failed').length;
    const dirtyCount = unsafeTabs.length - failedCount;
    const detailParts = [
      dirtyCount > 0 ? `${dirtyCount} note${dirtyCount === 1 ? ' has' : 's have'} unsaved changes` : null,
      failedCount > 0 ? `${failedCount} note${failedCount === 1 ? ' has' : 's have'} a failed save` : null,
    ].filter(Boolean);

    return {
      title,
      message: draftDisposition === 'retain'
        ? 'Close HackDesk with unsaved changes?'
        : unsafeTabs.length === 1 ? `Close “${firstTitle}”?` : `Close ${unsafeTabs.length} unsaved notes?`,
      detail: `${detailParts.join(' and ')}. ${draftDisposition === 'retain'
        ? 'Closing keeps your unsaved changes as drafts. They will reopen when you return to this workspace.'
        : 'Closing will discard drafts that have not been saved.'}`,
      confirmLabel,
      cancelLabel: 'Keep Editing',
      destructive: draftDisposition === 'discard',
    };
  }, [getTabSyncState, getTabTitle, getUnsafeTabs, isTabOpenElsewhere]);

  const confirmCloseUnsafeTabs = useCallback(async (...args: Parameters<typeof getCloseQuestion>) => {
    const question = getCloseQuestion(...args);
    return !question || await confirmClose(question);
  }, [getCloseQuestion]);

  const closeTabNow = useCallback((tabId: string) => {
    if (Object.keys(tabs).length <= 1) {
      const nextNote = visibleEntries[0]?.note ?? null;
      manualEmptyWorkspaceRef.current = true;
      autoSelectSuppressionRef.current = nextNote ? getAutoSelectSuppressionKey(nextNote) : null;
    }

    closeTab(tabId);
  }, [autoSelectSuppressionRef, closeTab, getAutoSelectSuppressionKey, manualEmptyWorkspaceRef, tabs, visibleEntries]);

  /** Closing a tab, or those beside it in its pane: what to ask first, or null, and doing it. */
  const planClose = useCallback((which: TabsToClose, paneId: string, tabId: string) => {
    const tabIds = panes.find((candidate) => candidate.paneId === paneId)?.tabIds ?? [];
    const closingIds = {
      tab: [tabId],
      others: tabIds.filter((candidate) => candidate !== tabId),
      right: tabIds.includes(tabId) ? tabIds.slice(tabIds.indexOf(tabId) + 1) : [],
    }[which];
    const closing = closingIds.map((candidate) => tabs[candidate]).filter((tab): tab is OpenNoteTab => Boolean(tab) && !isBlankNoteTab(tab));
    const [title, confirmLabel] = { tab: ['Close Tab', 'Close Tab'], others: ['Close Other Tabs', 'Close Other Tabs'], right: ['Close Tabs to Right', 'Close Tabs'] }[which];
    return {
      question: getCloseQuestion(closing, title, confirmLabel),
      close() {
        if (which === 'tab') closeTabNow(tabId);
        else (which === 'others' ? closeOtherTabs : closeTabsToRight)(paneId, tabId);
      },
    };
  }, [closeOtherTabs, closeTabNow, closeTabsToRight, getCloseQuestion, panes, tabs]);

  const requestClose = useCallback(async (which: TabsToClose, paneId: string, tabId: string) => {
    if (!tabs[tabId]) return false;
    const { question, close } = planClose(which, paneId, tabId);
    if (question && !await confirmClose(question)) return false;
    close();
    return true;
  }, [planClose, tabs]);

  const requestCloseTab = useCallback((tabId: string) => requestClose('tab', activePaneId, tabId), [activePaneId, requestClose]);
  const requestCloseOtherTabs = useCallback((paneId: string, keepTabId: string) => requestClose('others', paneId, keepTabId), [requestClose]);
  const requestCloseTabsToRight = useCallback((paneId: string, tabId: string) => requestClose('right', paneId, tabId), [requestClose]);

  const focusTabAtIndex = useCallback((tabIndex: number) => {
    const activePane = panes.find((pane) => pane.paneId === activePaneId);
    if (!activePane) {
      return false;
    }

    const normalizedIndex = tabIndex === -1 ? activePane.tabIds.length - 1 : tabIndex;
    const tabId = activePane.tabIds[normalizedIndex];
    if (!tabId) {
      return false;
    }

    selectTab(activePane.paneId, tabId);
    focusEditor();
    return true;
  }, [activePaneId, focusEditor, panes, selectTab]);

  return {
    confirmCloseUnsafeTabs,
    focusTabAtIndex,
    planClose,
    requestCloseOtherTabs,
    requestCloseTab,
    requestCloseTabsToRight,
  };
}
