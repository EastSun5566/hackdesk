import { AgentEditsMark, useIsAgentEdited } from './AgentEdits';
import { ActionMenuShortcut } from './ActionShortcutContext';
import { useNoteSummaryLookup } from './NoteSummaryCard';
import { NoteIcon, NoteKindIcon } from './note-kind';
import { useBookSessionContext } from './useBookSession';
import { DndContext, closestCenter, PointerSensor, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import { ArrowLeft, ArrowRight, ArrowLeftRight, Columns2, Equal, FileText, Maximize2, Minimize2, MoreHorizontal, Plus, Rows2, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';

import { Button } from '@/components/ui/button';
import { Toolbar } from '@/components/ui/toolbar';
import { Tooltip, TooltipContent, TooltipRoot, TooltipTrigger } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

import { isBlankNoteTab, isDraftNoteTab, isPreviewNoteTab, toTabNoteIdentity, type OpenNoteTab } from './note-workspace';
import { ToolbarDropdownIconTrigger, ToolbarIconButton } from './interaction-primitives';
import { DOCUMENT_SYNC_STATE_LABELS, type DocumentSyncState } from './document-sync-state';
import { documentPaneId, documentTabId } from './document-tab-ids';
import { useScrollOverflow } from './useScrollOverflow';
import { tabStripDropId, useWorkspaceTabDnd } from './WorkspaceTabDnd';

function TabStatusIndicator({ state }: { state: DocumentSyncState }) {
  const label = DOCUMENT_SYNC_STATE_LABELS[state];

  return (
    <>
      {/* The tab's name carries the state; this region announces changes while the tab stays focused. */}
      <span className="sr-only" aria-live="polite">{label}</span>
      <Tooltip content={label}>
        <span
          aria-hidden="true"
          data-sync-state={state}
          className={cn(
            'relative size-2.5 shrink-0 rounded-full border before:pointer-events-none after:pointer-events-none',
            state === 'idle'
            && "border-warning-default bg-warning-soft before:absolute before:left-1/2 before:top-1/2 before:size-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-warning-default",
            state === 'loading'
            && "border-text-subtle bg-background-default before:absolute before:inset-0.5 before:rounded-full before:border before:border-text-subtle",
            state === 'cached'
            && "border-primary-default bg-primary-soft before:absolute before:left-1/2 before:top-1/2 before:h-px before:w-1.5 before:-translate-x-1/2 before:-translate-y-1/2 before:bg-primary-default",
            state === 'saving'
            && "border-primary-default bg-primary-soft before:absolute before:left-1/2 before:top-1/2 before:size-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-primary-default after:absolute after:-inset-0.5 after:rounded-full after:border after:border-primary-default/40",
            // A saved note needs no mark; the dot appears only when something is pending or wrong.
            state === 'saved' && 'border-transparent',
            (state === 'save_failed' || state === 'conflict')
            && "border-destructive-default bg-destructive-soft before:absolute before:left-1/2 before:top-1/2 before:h-px before:w-1.5 before:-translate-x-1/2 before:-translate-y-1/2 before:rotate-45 before:bg-destructive-default after:absolute after:left-1/2 after:top-1/2 after:h-px after:w-1.5 after:-translate-x-1/2 after:-translate-y-1/2 after:-rotate-45 after:bg-destructive-default",
          )}
        />
      </Tooltip>
    </>
  );
}

function DocumentTab({
  tab,
  selected,
  isActivePane = true,
  isSegmented = false,
  syncState,
  activeTabRef,
  draggedRef,
  inWorkspaceDnd,
  onSelect,
  onClose,
  onKeep,
  focused,
  paneId,
  onFocus,
  onKeyDown,
}: {
  tab: OpenNoteTab;
  selected: boolean;
  isActivePane?: boolean;
  isSegmented?: boolean;
  syncState: DocumentSyncState;
  activeTabRef?: MutableRefObject<HTMLLIElement | null>;
  draggedRef: MutableRefObject<boolean>;
  inWorkspaceDnd: boolean;
  onSelect: () => void;
  onClose: () => void;
  /** Keeps a preview tab open; double-clicking the tab asks for it. */
  onKeep?: () => void;
  focused: boolean;
  paneId?: string;
  onFocus: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const title = tab.title || 'Untitled';
  const isAgentEdited = useIsAgentEdited(tab);
  // A preview tab is replaced by the next note opened from the sidebar; italics say so.
  const preview = isPreviewNoteTab(tab);
  const lookupNoteSummary = useNoteSummaryLookup();
  const summary = isDraftNoteTab(tab) || isBlankNoteTab(tab) ? undefined : lookupNoteSummary(tab.noteId);
  // A tab on the open book or one of its chapters is the book's tab: it turns chapters in place,
  // and says so with the book's icon and name.
  const bookSession = useBookSessionContext();
  const book = bookSession?.book;
  const bookPosition = book && !isDraftNoteTab(tab) && !isBlankNoteTab(tab)
    ? bookSession.positionOfNote(toTabNoteIdentity(tab), tab.tabId)
    : null;
  const { isDragging, listeners, setNodeRef, setActivatorNodeRef, transform, transition } = useSortable({
    id: tab.tabId,
    data: { type: 'tab', paneId, tabId: tab.tabId },
  });
  const setTabNode = useCallback((element: HTMLLIElement | null) => {
    setNodeRef(element);
    if (activeTabRef) activeTabRef.current = element;
  }, [setNodeRef, activeTabRef]);

  return (
    <li
      role="presentation"
      data-tab-id={tab.tabId}
      data-hackdesk-dragging={isDragging || undefined}
      onFocusCapture={onFocus}
      ref={setTabNode}
      style={{ transform: CSS.Transform.toString(transform ? { ...transform, y: 0 } : null), transition }}
      className={cn(
        'group/tab app-region-no-drag relative flex h-8 shrink-0 items-center gap-2 rounded-md border px-2 text-sm transition-colors duration-150 motion-reduce:transition-none',
        isSegmented ? 'min-w-28 max-w-52' : 'min-w-40 max-w-56',
        isDragging && (inWorkspaceDnd ? 'z-10 opacity-40' : 'z-10 opacity-70'),
        selected
          ? (isSegmented && !isActivePane
            ? 'border-border-subtle/60 bg-background-default/70 text-text-subtle'
            : 'border-border-subtle bg-background-default text-text-default')
          : 'border-transparent bg-transparent text-text-subtle hover:bg-element-bg-hover hover:text-text-default',
      )}
    >
      {/* The full title remains available when the tab truncates it. */}
      <TooltipRoot>
        <TooltipTrigger delay={300} render={<span className="flex min-w-0 flex-1" />}>
      <button
        type="button"
        role="tab"
        data-navigation-tab-id={tab.tabId}
        id={documentTabId(tab.tabId)}
        tabIndex={focused ? 0 : -1}
        aria-selected={selected}
        aria-controls={paneId ? documentPaneId(paneId) : undefined}
        aria-label={[
          title,
          preview ? 'preview' : null,
          isAgentEdited ? 'edited by an agent' : null,
          isBlankNoteTab(tab) || syncState === 'saved' ? null : DOCUMENT_SYNC_STATE_LABELS[syncState],
        ].filter(Boolean).join(', ')}
        className="app-region-no-drag flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        ref={setActivatorNodeRef}
        {...listeners}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          draggedRef.current = false;
          listeners?.onPointerDown?.(event);
        }}
        onClick={(event) => {
          if (!draggedRef.current || event.detail === 0) onSelect();
        }}
        onDoubleClick={preview ? () => onKeep?.() : undefined}
      >
        {bookPosition
          ? <NoteKindIcon kind="book" className="h-3.5 w-3.5" />
          : <NoteIcon note={summary?.note} noteId={isDraftNoteTab(tab) || isBlankNoteTab(tab) ? undefined : tab.noteId} className="h-3.5 w-3.5" />}
        {book && bookPosition && !bookPosition.isBook ? (
          <span aria-hidden="true" data-tab-book className="max-w-24 shrink truncate text-text-subtle">{book.title} ›</span>
        ) : null}
        <span data-tab-title data-tab-preview={preview || undefined} className={cn('min-w-0 truncate', preview && 'italic pe-1')}>{title}</span>
        {!isBlankNoteTab(tab) ? <TabStatusIndicator state={syncState} /> : null}
      </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={8}>{title}</TooltipContent>
      </TooltipRoot>
      <AgentEditsMark tab={tab} tabIndex={focused ? 0 : -1} />
      <Button
        variant="tab-close"
        size="icon-sm"
        tabIndex={focused ? 0 : -1}
        data-selected={selected || undefined}
        className="app-region-no-drag"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        aria-label={`Close ${title}`}
      >
        <X aria-hidden="true" className="h-3.5 w-3.5" />
      </Button>
    </li>
  );
}

export type PaneLayoutMenuActions = {
  zoomed: boolean;
  onSplitDown: () => void;
  onToggleZoom: () => void;
  onEqualize: () => void;
};

export function DocumentTabs({
  activeTab,
  canMoveToOtherPane,
  canReopenLastClosedTab,
  canSplit,
  className,
  getTabSyncState,
  isActivePane = true,
  isSegmented = false,
  showEqualizeButton = false,
  onCloseOtherTabs,
  onCloseTab,
  onCloseTabsToRight,
  onMoveTabToOtherPane,
  onReopenLastClosedTab,
  onReorderTab,
  onSelectTab,
  onKeepTab,
  onSplitPane,
  onNewTab,
  paneLayout,
  tabs,
  paneId,
}: {
  activeTab: OpenNoteTab | null;
  canMoveToOtherPane: boolean;
  canReopenLastClosedTab: boolean;
  canSplit: boolean;
  className?: string;
  getTabSyncState: (tab: OpenNoteTab) => DocumentSyncState;
  isActivePane?: boolean;
  isSegmented?: boolean;
  showEqualizeButton?: boolean;
  onCloseOtherTabs: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCloseTabsToRight: (tabId: string) => void;
  onMoveTabToOtherPane: () => void;
  onReopenLastClosedTab: () => void;
  onReorderTab: (tabId: string, overTabId: string) => void;
  onSelectTab: (tabId: string) => void;
  /** Keeps a preview tab open (see isPreviewNoteTab). */
  onKeepTab?: (tabId: string) => void;
  /** Splitting down, zoom and equal sizes for the pane layout. */
  paneLayout: PaneLayoutMenuActions;
  onSplitPane: () => void;
  onNewTab: () => void;
  tabs: OpenNoteTab[];
  paneId?: string;
}) {
  const workspaceDnd = useWorkspaceTabDnd();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  // Escape can detach the sensor before mouseup produces a native click.
  // Reset on the next pointer gesture, while allowing keyboard activation.
  const draggedRef = useRef(false);
  useEffect(() => {
    if (workspaceDnd.activeDragTabId) draggedRef.current = true;
  }, [workspaceDnd.activeDragTabId]);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) onReorderTab(String(active.id), String(over.id));
  };
  const dropId = paneId ? tabStripDropId(paneId) : 'tab-strip:standalone';
  const { setNodeRef: setStripDropRef } = useDroppable({
    id: dropId,
    data: { type: 'tab-strip', paneId },
    disabled: !workspaceDnd.inWorkspaceDnd || !paneId,
  });
  const isStripDropTarget = workspaceDnd.inWorkspaceDnd && workspaceDnd.dropTargetId === dropId;
  const activeTabRef = useRef<HTMLLIElement | null>(null);
  const regionRef = useRef<HTMLDivElement | null>(null);
  const [focusedTabId, setFocusedTabId] = useState(activeTab?.tabId ?? tabs[0]?.tabId ?? null);
  const previousTabsRef = useRef(tabs);
  const lastFocusedElementRef = useRef<HTMLElement | null>(null);
  const effectiveFocusedTabId = tabs.some(tab => tab.tabId === focusedTabId)
    ? focusedTabId : activeTab?.tabId ?? tabs[0]?.tabId ?? null;
  const focusTab = useCallback((tabId: string) => {
    const target = Array.from(regionRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])
      .find(element => element.id === documentTabId(tabId));
    target?.focus();
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, []);
  useLayoutEffect(() => {
    const previousTabs = previousTabsRef.current;
    previousTabsRef.current = tabs;
    if (!focusedTabId || tabs.some(tab => tab.tabId === focusedTabId)) return;

    const previousIndex = previousTabs.findIndex(tab => tab.tabId === focusedTabId);
    const nextTab = tabs[Math.max(0, Math.min(previousIndex, tabs.length - 1))];
    setFocusedTabId(nextTab?.tabId ?? null);
    const lastElement = lastFocusedElementRef.current;
    if (lastElement && !lastElement.isConnected && document.activeElement === document.body) {
      if (nextTab) focusTab(nextTab.tabId);
      else regionRef.current?.querySelector<HTMLButtonElement>('[aria-label="Pane actions"]')?.focus();
    }
  }, [focusTab, focusedTabId, tabs]);
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, tabId: string) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const index = tabs.findIndex(tab => tab.tabId === tabId);
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowLeft': nextIndex = (index - 1 + tabs.length) % tabs.length; break;
      case 'ArrowRight': nextIndex = (index + 1) % tabs.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    focusTab(tabs[nextIndex].tabId);
  };
  const activeTabIndex = activeTab ? tabs.findIndex((tab) => tab.tabId === activeTab.tabId) : -1;
  const hasTabsToRight = activeTabIndex >= 0 && activeTabIndex < tabs.length - 1;

  useEffect(() => {
    activeTabRef.current?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeTab?.tabId, activeTabIndex]);

  const regionKey = paneId ?? 'standalone';
  useLayoutEffect(() => {
    if (!workspaceDnd.inWorkspaceDnd) return;
    workspaceDnd.registerTabRegionElement(regionKey, regionRef.current);
    return () => {
      workspaceDnd.registerTabRegionElement(regionKey, null);
    };
  }, [regionKey, workspaceDnd]);

  // Tabs past either edge fade out there, so a cut-off strip reads as one that continues.
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const attachStrip = useCallback((element: HTMLElement | null) => {
    setStrip(element);
    setStripDropRef(element);
  }, [setStripDropRef]);
  const overflow = useScrollOverflow(strip, 'x');

  const content = (
    <div
      ref={regionRef}
      data-hackdesk-focus="tabs"
      data-document-pane-id={paneId}
      data-active-tab-segment={paneId ? (isActivePane ? 'true' : 'false') : undefined}
      className={cn(
        'flex min-w-0 flex-1 items-center gap-1.5',
        isSegmented && !isActivePane && 'opacity-75 transition-opacity hover:opacity-100 focus-within:opacity-100 motion-reduce:transition-none',
        className,
      )}
    >
      {/* Not a window drag region, gaps included: a drag region swallows the wheel, so scrolling the
          tabs stopped whenever the pointer crossed a gap. It is only as wide as the tabs, so the
          empty title bar after them still drags the window. */}
      <nav
        ref={attachStrip}
        aria-label="Open documents"
        data-overflow-start={overflow.start || undefined}
        data-overflow-end={overflow.end || undefined}
        className={cn(
          'edge-fade-x app-region-no-drag flex h-full min-w-0 flex-initial items-center overflow-x-auto overflow-y-hidden overscroll-x-contain scrollbar-none py-1 pr-1',
          isStripDropTarget && 'rounded-md bg-primary-soft/20 ring-1 ring-primary-default/40',
        )}
      >
        <div className="flex min-w-0 items-center gap-1">
          {tabs.length > 0 ? (
            <SortableContext items={tabs.map(tab => tab.tabId)} strategy={horizontalListSortingStrategy}>
              <ul role="tablist" aria-label="Open documents" className="m-0 flex min-w-0 list-none items-center gap-1 p-0">
                {tabs.map((tab) => (
                  <DocumentTab
                    key={tab.tabId}
                    tab={tab}
                    selected={activeTab?.tabId === tab.tabId}
                    isActivePane={isActivePane}
                    isSegmented={isSegmented}
                    focused={effectiveFocusedTabId === tab.tabId}
                    paneId={paneId}
                    onFocus={() => {
                      setFocusedTabId(tab.tabId);
                      lastFocusedElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                    }}
                    onKeyDown={(event) => handleTabKeyDown(event, tab.tabId)}
                    syncState={getTabSyncState(tab)}
                    draggedRef={draggedRef}
                    inWorkspaceDnd={workspaceDnd.inWorkspaceDnd}
                    activeTabRef={activeTab?.tabId === tab.tabId ? activeTabRef : undefined}
                    onSelect={() => onSelectTab(tab.tabId)}
                    onClose={() => onCloseTab(tab.tabId)}
                    onKeep={onKeepTab ? () => onKeepTab(tab.tabId) : undefined}
                  />
                ))}
              </ul>
            </SortableContext>
          ) : null}
        </div>
      </nav>
        {/* Outside the scrolling strip, so it stays in reach however many tabs are open: right
            after the last tab, or at the strip's end once the tabs overflow. */}
        <Tooltip content={(
          <span className="inline-flex items-center gap-2">
            New Tab
            <ActionMenuShortcut actionId="new-tab" />
          </span>
        )}>
          <Button
            type="button"
            variant="ghost"
            size="icon-md"
            className="app-topbar-button app-region-no-drag shrink-0"
            aria-label="New Tab"
            onClick={onNewTab}
          >
            <Plus aria-hidden="true" className="size-3.5" />
          </Button>
        </Tooltip>
        <div aria-hidden="true" className="min-w-0 flex-1" />
        <Toolbar aria-label="Pane controls" className="shrink-0">
          {canMoveToOtherPane ? (
            <ToolbarIconButton
              actionId="toggle-pane-zoom"
              onClick={paneLayout.onToggleZoom}
              aria-pressed={paneLayout.zoomed}
              label={paneLayout.zoomed ? 'Restore panes' : 'Zoom pane'}
              variant="icon-topbar"
              className="app-topbar-button app-region-no-drag h-7 w-7"
            >
              {paneLayout.zoomed ? <Minimize2 aria-hidden="true" className="h-4 w-4" /> : <Maximize2 aria-hidden="true" className="h-4 w-4" />}
            </ToolbarIconButton>
          ) : null}
          {canMoveToOtherPane && showEqualizeButton && !paneLayout.zoomed ? (
            <ToolbarIconButton
              actionId="equalize-panes"
              onClick={paneLayout.onEqualize}
              label="Equalize pane sizes"
              variant="icon-topbar"
              className="app-topbar-button app-region-no-drag h-7 w-7"
            >
              <Equal aria-hidden="true" className="h-4 w-4" />
            </ToolbarIconButton>
          ) : null}
          <DropdownMenu>
            <ToolbarDropdownIconTrigger label="Pane actions" variant="icon-topbar" className="app-topbar-button app-region-no-drag h-7 w-7">
              <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
            </ToolbarDropdownIconTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={!activeTab || !canSplit} onSelect={onSplitPane}>
                <Columns2 aria-hidden="true" className="h-4 w-4" />
                Split Right
                <ActionMenuShortcut actionId="split-pane-right" />
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!activeTab || !canSplit} onSelect={paneLayout.onSplitDown}>
                <Rows2 aria-hidden="true" className="h-4 w-4" />
                Split Down
                <ActionMenuShortcut actionId="split-pane-down" />
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canMoveToOtherPane} onSelect={paneLayout.onToggleZoom}>
                <Maximize2 aria-hidden="true" className="h-4 w-4" />
                {paneLayout.zoomed ? 'Restore Panes' : 'Zoom Pane'}
                <ActionMenuShortcut actionId="toggle-pane-zoom" />
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canMoveToOtherPane} onSelect={paneLayout.onEqualize}>
                <Equal aria-hidden="true" className="h-4 w-4" />
                Equalize Pane Sizes
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!activeTab || !canMoveToOtherPane} onSelect={onMoveTabToOtherPane}>
                <ArrowLeftRight aria-hidden="true" className="h-4 w-4" />
                Move Tab to Next Pane
                <ActionMenuShortcut actionId="move-tab-to-other-pane" />
              </DropdownMenuItem>
              <DropdownMenuItem disabled={activeTabIndex <= 0} onSelect={() => activeTab && activeTabIndex > 0 && onReorderTab(activeTab.tabId, tabs[activeTabIndex - 1].tabId)}>
                <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                Move Tab Left
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!hasTabsToRight} onSelect={() => activeTab && hasTabsToRight && onReorderTab(activeTab.tabId, tabs[activeTabIndex + 1].tabId)}>
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
                Move Tab Right
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!activeTab || tabs.length <= 1} onSelect={() => activeTab && onCloseOtherTabs(activeTab.tabId)}>
                <X aria-hidden="true" className="h-4 w-4" />
                Close Other Tabs
                <ActionMenuShortcut actionId="close-other-tabs" />
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!activeTab || !hasTabsToRight} onSelect={() => activeTab && onCloseTabsToRight(activeTab.tabId)}>
                <X aria-hidden="true" className="h-4 w-4" />
                Close Tabs to Right
                <ActionMenuShortcut actionId="close-tabs-to-right" />
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canReopenLastClosedTab} onSelect={onReopenLastClosedTab}>
                <FileText aria-hidden="true" className="h-4 w-4" />
                Reopen Last Closed Tab
                <ActionMenuShortcut actionId="reopen-last-closed-tab" />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Toolbar>
      </div>
  );

  if (workspaceDnd.inWorkspaceDnd) {
    return content;
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={() => { draggedRef.current = true; }} onDragEnd={handleDragEnd}>
      {content}
    </DndContext>
  );
}
