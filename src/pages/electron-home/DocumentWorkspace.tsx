import type { EditorRequest } from './useWorkbenchEditorRequests';
import { FileText, Plus, Search } from 'lucide-react';
import { Fragment, useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Group, Panel, Separator, type GroupImperativeHandle, type GroupProps } from 'react-resizable-panels';

import type {
  DocumentSummary,
  NoteSummary,
} from '@/lib/electron-api';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { FolderTree } from '@/lib/hackmd-folders';
import type { EditorMode } from '@/lib/settings';
import { Button } from '@/components/ui/button';
import { formatResourceUri } from '@/core/resource-uri';
import { cn } from '@/lib/utils';

import { DocumentDetail, type DocumentSyncState } from './DocumentDetail';
import { getNoteTabEditorKey, getSavedTabNoteIdentity, isDraftNoteTab, isBlankNoteTab, type NotePane, type OpenNoteTab } from './note-workspace';
import { getDocumentKey } from './useUnsavedNotes';
import { ActionMenuShortcut } from './ActionShortcutContext';
import { EmptyState } from './interaction-primitives';
import { layoutNodeId, layoutPaneIds, leadingPaneId, topRowPaneIds, trailingPaneId, type PaneLayoutNode } from './pane-layout';
import { CARD_SURFACE_CLASS, GAP_SASH_ROW_CLASS, PANE_GAP_SASH_CLASS } from './ui';
import { UnavailableDocumentDetail } from './UnavailableDocumentDetail';
import { documentPaneId, documentTabId } from './document-tab-ids';
import { NoteIcon } from './note-kind';
import { PaneTabIdContext } from './useBookSession';
import { useNoteSummaryLookup } from './NoteSummaryCard';
import { useOverlay } from './WorkbenchOverlaysContext';
import { getDocumentUri } from './usePluginNotes';
import { PaneDocumentActions, useWorkbenchDocumentActions } from './DocumentActionsContext';
import { useWorkspaceTabDnd } from './WorkspaceTabDnd';

function PaneGroup({ layout, id, orientation, ...props }: Omit<GroupProps, 'defaultLayout' | 'groupRef'> & { layout: Record<string, number> }) {
  const groupRef = useRef<GroupImperativeHandle | null>(null);
  // Only changed percentages should synchronize; unrelated renders must not reset an ongoing drag.
  const layoutKey = JSON.stringify(layout);
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const desired: Record<string, number> = JSON.parse(layoutKey);
    const current = group.getLayout();
    const ids = Object.keys(desired);
    // The library defers layout while a group mounts hidden or its panels are registering.
    if (ids.length !== Object.keys(current).length || ids.some(id => current[id] === undefined)) return;
    if (ids.some(id => Math.abs(current[id] - desired[id]) > 0.001)) group.setLayout(desired);
  }, [layoutKey, id, orientation]);
  return <Group {...props} id={id} orientation={orientation} defaultLayout={layout} groupRef={groupRef} />;
}

/** The resource URI of the note a pane shows, once it has loaded. */
function getViewUri({ activeTab, document }: DocumentPaneView) {
  if (isDraftNoteTab(activeTab)) return formatResourceUri({ scheme: 'draft', draftId: activeTab.draftId });
  return document ? getDocumentUri(document) : null;
}

function movePaneHost(host: HTMLElement, target: HTMLElement) {
  if (host.parentElement === target) return;
  // DOM moves still relocate live selection ranges, even when moveBefore keeps focus intact.
  const selection = document.getSelection();
  const range = selection?.anchorNode && selection.focusNode
    && host.contains(selection.anchorNode) && host.contains(selection.focusNode)
    ? { anchor: selection.anchorNode, anchorOffset: selection.anchorOffset, focus: selection.focusNode, focusOffset: selection.focusOffset }
    : null;
  if ('moveBefore' in target && host.isConnected && target.isConnected) {
    target.moveBefore(host, null);
  } else {
    const focused = host.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    target.appendChild(host);
    focused?.focus({ preventScroll: true });
  }
  if (range && selection) selection.setBaseAndExtent(range.anchor, range.anchorOffset, range.focus, range.focusOffset);
}

type PaneHost = {
  element: HTMLDivElement;
  scroll: Array<{ element: HTMLElement; top: number; left: number }>;
};

function BlankTabPage({
  canCreateNote,
  onCreateNote,
  onQuickOpen,
  onOpenNoteTarget,
  recentNotes,
}: {
  canCreateNote: boolean;
  onCreateNote: () => void;
  onQuickOpen: () => void;
  onOpenNoteTarget?: (note: ElectronRecentNote) => void;
  recentNotes: ElectronRecentNote[];
}) {
  const recent = onOpenNoteTarget ? recentNotes.slice(0, 8) : [];
  const lookupNoteSummary = useNoteSummaryLookup();
  // Like a browser's new-tab page: find something first, make something second, and the notes
  // you were just in below. Set high rather than centred, so the list grows downward.
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pb-6 pt-24">
      <div className="flex w-full max-w-sm flex-col gap-3">
        <button
          type="button"
          onClick={onQuickOpen}
          className="flex h-9 w-full items-center gap-2 rounded border border-border-default bg-background-default px-3 text-left text-sm text-text-subtle transition-colors hover:border-element-border-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">Search notes</span>
          <ActionMenuShortcut actionId="open-quick-open" />
        </button>
        {canCreateNote ? (
          <button
            type="button"
            onClick={onCreateNote}
            className="flex h-8 items-center gap-2 rounded px-3 text-sm text-text-default transition-colors hover:bg-background-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Plus aria-hidden="true" className="size-4 shrink-0 text-icon-default" />
            <span className="min-w-0 flex-1 truncate text-left">New Note</span>
            <ActionMenuShortcut actionId="new-note" />
          </button>
        ) : null}
        {recent.length > 0 ? (
          <nav aria-label="Recently opened notes" className="flex flex-col gap-1 pt-3">
            <h2 className="px-3 text-xs font-medium text-text-subtle">Recently opened</h2>
            <ul className="m-0 flex list-none flex-col p-0">
              {recent.map((note) => (
                <li key={`${note.teamPath ?? 'personal'}:${note.noteId}`}>
                  <button
                    type="button"
                    onClick={() => onOpenNoteTarget?.(note)}
                    className="flex h-8 w-full items-center gap-2 rounded px-3 text-left text-sm text-text-default transition-colors hover:bg-background-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <NoteIcon note={lookupNoteSummary(note.noteId)?.note} noteId={note.noteId} className="size-3.5 text-icon-default" />
                    <span className="min-w-0 flex-1 truncate">{note.title || 'Untitled'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </div>
    </div>
  );
}

function PaneOutlet({ host }: { host: PaneHost }) {
  const workspace = useRef<HTMLElement | null>(null);
  const attach = useCallback((slot: HTMLDivElement | null) => {
    if (slot) {
      workspace.current = slot.closest<HTMLElement>('[data-document-workspace]');
      movePaneHost(host.element, slot);
      // The host is the pane's own detached DOM and the scroll it saved; attaching restores and clears it.
      /* oxlint-disable react/immutability */
      for (const position of host.scroll) {
        position.element.scrollTop = position.top;
        position.element.scrollLeft = position.left;
      }
      host.scroll = [];
      /* oxlint-enable react/immutability */
    } else if (workspace.current?.isConnected) {
      // Park the editor before React removes its old split, keeping it connected during reparenting.
      // The temporary parent can clamp scroll offsets before the new panel acquires its size.
      host.scroll = Array.from(host.element.querySelectorAll<HTMLElement>('*'))
        .filter(element => element.scrollTop !== 0 || element.scrollLeft !== 0)
        .map(element => ({ element, top: element.scrollTop, left: element.scrollLeft }));
      movePaneHost(host.element, workspace.current);
    }
  }, [host]);
  return <div ref={attach} className="flex min-h-0 min-w-0 flex-1" />;
}

/** Where a pane sits, for its tab bar: along the top edge, and whether in the top-left corner. */
export type PaneHeaderPlacement = { topRow: boolean; leading: boolean; trailing: boolean };

export type DocumentPaneView = {
  pane: NotePane;
  activeTab: OpenNoteTab | null;
  selectedNote: Pick<NoteSummary, 'title'> & Partial<Pick<NoteSummary, 'id' | 'workspace'>> | null;
  document?: DocumentSummary;
  isBlank: boolean;
  isDraft: boolean;
  title: string;
  content: string;
  recovery?: {
    kind: 'disk_changed' | 'remote_changed' | 'save_failed';
    message: string;
  } | null;
  /** The saved note could not be loaded; `missing` is confirmed, `read_error` may be temporary. */
  unavailable?: {
    kind: 'missing' | 'read_error';
    message: string;
    hasDraft: boolean;
    isRetrying?: boolean;
  } | null;
  isLoading: boolean;
  syncState: DocumentSyncState;
  isSaving: boolean;
  isSavingMetadata: boolean;
  isUploadingImage: boolean;
  isDeleting: boolean;
};

export function DocumentWorkspace({
  panes,
  layout,
  zoomedPaneId,
  activePaneId,
  editorMode,
  folderTree,
  isInspectorCollapsed,
  isPaneInspectorCollapsed,
  getPaneView,
  scopeKey,
  editorRequests,
  onEditorRequestHandled,
  onResizeSplit,
  onEqualizeSplit,
  onFocusPane,
  canCreateNote,
  onCreateNote,
  onQuickOpen,
  recentNotes = [],
  renderPaneHeader,
  emptyHeader,
}: {
  panes: NotePane[];
  /** How the panes are arranged; see pane-layout. */
  layout: PaneLayoutNode;
  /** The pane filling the editor area, with the others hidden but still mounted. */
  zoomedPaneId: string | null;
  activePaneId: string;
  editorMode: EditorMode;
  folderTree: FolderTree;
  isInspectorCollapsed: boolean;
  isPaneInspectorCollapsed?: (paneId: string) => boolean;
  getPaneView: (pane: NotePane) => DocumentPaneView;
  scopeKey: string;
  editorRequests: EditorRequest[];
  onEditorRequestHandled: (id: number) => void;
  onResizeSplit: (splitId: string, sizes: Record<string, number>) => void;
  /** Equalizes the children of a split container (e.g. separator double-click). */
  onEqualizeSplit?: (splitId: string) => void;
  onFocusPane: (paneId: string) => void;
  canCreateNote: boolean;
  onCreateNote: () => void;
  onQuickOpen: () => void;
  recentNotes?: ElectronRecentNote[];
  /** Each pane's tab bar, drawn above its card and moving with it between splits. */
  renderPaneHeader?: (pane: NotePane, placement: PaneHeaderPlacement) => ReactNode;
  /** The title bar row above the empty state, where no pane is left to carry one. */
  emptyHeader?: ReactNode;
}) {
  const { onOpenNoteTarget, onCopyDraft, onExportDraft, onOpenAsNewDraft, onRetryLoad } = useWorkbenchDocumentActions();
  const workspaceDnd = useWorkspaceTabDnd();
  const attachWorkspace = useCallback((element: HTMLDivElement | null) => {
    workspaceDnd.registerWorkspaceElement(element);
  }, [workspaceDnd]);
  // Note Settings, Share and Versions open over the active pane; the workbench overlays hold whether they are open.
  const noteMetadataOpen = useOverlay((overlays) => overlays.noteMetadata);
  const shareOpen = useOverlay((overlays) => overlays.share);
  const versionsOpen = useOverlay((overlays) => overlays.versions);
  const [paneHosts] = useState(() => new Map<string, PaneHost>());
  const isEmpty = panes.every(pane => pane.tabIds.length === 0);
  useLayoutEffect(() => {
    const livePanes = new Set(isEmpty ? [] : panes.map(pane => pane.paneId));
    for (const [id, host] of paneHosts) {
      if (!livePanes.has(id)) {
        host.element.remove();
        paneHosts.delete(id);
      }
    }
  }, [isEmpty, paneHosts, panes]);
  const paneHost = (paneId: string) => {
    let host = paneHosts.get(paneId);
    if (!host) {
      const element = document.createElement('div');
      element.className = 'flex min-h-0 min-w-0 flex-1 flex-col';
      host = { element, scroll: [] };
      paneHosts.set(paneId, host);
    }
    return host;
  };
  if (isEmpty) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {emptyHeader}
      <section className={cn('flex min-h-0 min-w-0 flex-1 flex-col', CARD_SURFACE_CLASS)}>
        <EmptyState
          icon={<FileText className="size-6" />}
          title="No note selected"
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {canCreateNote ? <Button variant="primary" onClick={onCreateNote}>New Note</Button> : null}
              <Button onClick={onQuickOpen}>Search Notes</Button>
            </div>
          )}
        />
      </section>
      </div>
    );
  }

  const paneOrder = layoutPaneIds(layout);
  // A zoomed pane fills the editor area, so it is both on the top row and in the corner.
  const topRow = new Set(zoomedPaneId ? [zoomedPaneId] : topRowPaneIds(layout));
  const cornerPaneId = zoomedPaneId ?? leadingPaneId(layout);
  const trailingCornerPaneId = zoomedPaneId ?? trailingPaneId(layout);

  const renderPane = (pane: NotePane) => {
    const index = paneOrder.indexOf(pane.paneId);
    const view = getPaneView(pane);
    const isActivePane = pane.paneId === activePaneId;
    const requests = isActivePane ? editorRequests.filter(request => request.scopeKey === scopeKey
      && request.paneId === pane.paneId && request.tabId === view.activeTab?.tabId
      && request.documentId === (view.activeTab && (
        getSavedTabNoteIdentity(view.activeTab)?.id
        ?? (isDraftNoteTab(view.activeTab) ? view.activeTab.draftId : isBlankNoteTab(view.activeTab) ? view.activeTab.tabId : view.activeTab.noteId)
      ))) : [];
    const requestId = (kind: EditorRequest['kind']) => requests.find(request => request.kind === kind)?.id ?? 0;

    return (
    <>
    {renderPaneHeader?.(pane, {
      topRow: topRow.has(pane.paneId),
      leading: pane.paneId === cornerPaneId,
      trailing: pane.paneId === trailingCornerPaneId,
    })}
    <section
      id={documentPaneId(pane.paneId)}
      role={isActivePane ? 'tabpanel' : 'region'}
      aria-labelledby={isActivePane && view.activeTab ? documentTabId(view.activeTab.tabId) : undefined}
      data-navigation-editor-id={view.activeTab?.tabId}
      data-document-pane-id={pane.paneId}
      aria-current={isActivePane ? 'true' : undefined}
      aria-label={isActivePane ? `Active document pane ${index + 1}` : `Document pane ${index + 1}`}
      data-active-pane={isActivePane ? 'true' : 'false'}
      className={cn(
        'scroll-edges relative flex min-h-0 min-w-0 flex-1 flex-col',
        CARD_SURFACE_CLASS,
        // Only several panes need telling apart; zoom and Hack Mode leave one.
        isActivePane && panes.length > 1 && !zoomedPaneId && 'border-primary-default/50',
      )}
      onFocusCapture={() => onFocusPane(pane.paneId)}
    >
      {view.isBlank ? (
        <BlankTabPage
          canCreateNote={canCreateNote}
          onCreateNote={onCreateNote}
          onQuickOpen={onQuickOpen}
          onOpenNoteTarget={onOpenNoteTarget}
          recentNotes={recentNotes}
        />
      ) : view.unavailable && view.activeTab && !view.document && !view.isDraft && !view.isLoading ? (
        <UnavailableDocumentDetail
          unavailable={view.unavailable}
          title={view.title}
          content={view.content}
          onCopyDraft={onCopyDraft}
          onExportDraft={onExportDraft}
          onOpenAsNewDraft={(title, content) => onOpenAsNewDraft(title, content, pane.paneId)}
          onRetry={() => view.activeTab && onRetryLoad(view.activeTab)}
        />
      ) : (
        // Book reading shows in the book's own tab only; this pane says which tab it shows.
        <PaneTabIdContext.Provider value={view.activeTab?.tabId ?? null}>
          <PaneDocumentActions tab={view.activeTab} paneId={pane.paneId}>
            <DocumentDetail
              // With the tab's note: a book's tab turns chapters in place, and each needs its own editor and undo history.
              editorKey={view.activeTab ? getNoteTabEditorKey(view.activeTab) : `${pane.paneId}:empty`}
              editorMode={editorMode}
              folderTree={folderTree}
              documentState={{
                selectedNote: view.selectedNote,
                document: view.document,
                isDraft: view.isDraft,
                title: view.title,
                documentKey: getDocumentKey(scopeKey, view.activeTab),
                uri: getViewUri(view),
                ...(view.activeTab && !isBlankNoteTab(view.activeTab) ? { view: view.activeTab.view, viewStates: view.activeTab.viewStates } : {}),
                content: view.content,
                recovery: view.recovery,
                syncState: view.syncState,
              }}
              layout={{
                focusZone: 'editor',
                inspectorPanelId: `note-inspector-panel-${pane.paneId}`,
                focusRequestId: requestId('focus'),
                searchRequestId: requestId('search'),
                attachImageRequestId: requestId('attach-image'),
                renameRequestId: requestId('rename'),
                aiAssistRequestId: requestId('ai-assist'),
                dictateRequestId: requestId('dictate'),
                onRequestHandled: onEditorRequestHandled,
                noteMetadataOpen: isActivePane && noteMetadataOpen,
                shareOpen: isActivePane && shareOpen,
                versionsOpen: isActivePane && versionsOpen,
                inspectorCollapsed: isPaneInspectorCollapsed ? isPaneInspectorCollapsed(pane.paneId) : (!isActivePane || isInspectorCollapsed),
              }}
              status={{
                loading: view.isLoading,
                saving: view.isSaving,
                savingMetadata: view.isSavingMetadata,
                uploadingImage: view.isUploadingImage,
                deleting: view.isDeleting,
              }}
            />
          </PaneDocumentActions>
        </PaneTabIdContext.Provider>
      )}
    </section>
    </>
    );
  };

  // A split is a panel group running its way; a pane is a card. Each child is known by its id, which
  // is also how the group reports sizes back.
  // A group along the top edge has the taller, title bar tab bars above its cards (see PaneTabBar);
  // the line of a resize handle between side-by-side panes starts below them.
  const renderGroup = (node: PaneLayoutNode, children: PaneLayoutNode[], orientation: 'horizontal' | 'vertical', sizes: number[], onTopRow = true) => (
    <PaneGroup
      id={node.type === 'split' ? node.id : 'document-workspace-panes'}
      orientation={orientation}
      className="min-h-0 min-w-0 flex-1"
      data-pane-row={onTopRow ? 'top' : 'inner'}
      layout={Object.fromEntries(children.map((child, index) => [layoutNodeId(child), sizes[index]]))}
      onLayoutChanged={node.type === 'split' ? (sizesById) => onResizeSplit(node.id, sizesById) : undefined}
    >
      {children.map((child, index) => {
        const childId = layoutNodeId(child);
        const pane = child.type === 'pane' ? panes.find(candidate => candidate.paneId === child.paneId) : undefined;
        return (
          <Fragment key={childId}>
            {index > 0 ? (
              <Separator
                id={`document-pane-separator-${childId}`}
                aria-label={`Resize document panes ${orientation === 'horizontal' ? 'side by side' : 'stacked'}, between pane ${paneOrder.indexOf(layoutPaneIds(children[index - 1]).at(-1)!) + 1} and pane ${paneOrder.indexOf(layoutPaneIds(child)[0]) + 1}`}
                className={orientation === 'horizontal' ? PANE_GAP_SASH_CLASS : GAP_SASH_ROW_CLASS}
                onDoubleClick={node.type === 'split' && onEqualizeSplit ? () => onEqualizeSplit(node.id) : undefined}
              />
            ) : null}
            <Panel
              id={childId}
              minSize={orientation === 'horizontal' ? '24rem' : '10rem'}
              className="flex min-h-0 min-w-0 overflow-hidden"
            >
              {child.type === 'split'
                ? renderGroup(child, child.children, child.orientation, child.sizes, onTopRow && (orientation === 'horizontal' || index === 0))
                : pane ? <PaneOutlet host={paneHost(pane.paneId)} /> : null}
            </Panel>
          </Fragment>
        );
      })}
    </PaneGroup>
  );

  const dropOverlay = workspaceDnd.dropOverlay;

  return (
    // While a pane is zoomed, the others stay mounted but hidden, keeping their editors' state.
    <div
      ref={attachWorkspace}
      data-document-workspace=""
      data-pane-zoomed={zoomedPaneId ? 'true' : undefined}
      className="relative flex min-h-0 min-w-0 flex-1"
    >
      {layout.type === 'split'
        ? renderGroup(layout, layout.children, layout.orientation, layout.sizes)
        : renderGroup(layout, [layout], 'horizontal', [100])}
      {/* Editor ownership stays flat even when the resize tree gains or loses split groups. */}
      {panes.map(pane => createPortal(renderPane(pane), paneHost(pane.paneId).element, `${scopeKey}:${pane.paneId}`))}
      {dropOverlay ? (
        <div
          aria-hidden="true"
          data-drop-preview-kind={dropOverlay.kind}
          data-drop-preview-direction={'direction' in dropOverlay ? dropOverlay.direction : undefined}
          className="workspace-drop-preview pointer-events-none absolute z-30 rounded-lg border-2 border-primary-default bg-primary-soft/35"
          style={{
            '--drop-preview-left': `${dropOverlay.rect.left}px`,
            '--drop-preview-top': `${dropOverlay.rect.top}px`,
            '--drop-preview-width': `${dropOverlay.rect.width}px`,
            '--drop-preview-height': `${dropOverlay.rect.height}px`,
          } as CSSProperties}
        />
      ) : null}
    </div>
  );
}
