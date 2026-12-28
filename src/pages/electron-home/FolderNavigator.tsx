import {
  AlertCircle,
  FileText,
  Loader2,
  Search,
} from 'lucide-react';
import { createContext, memo, useCallback, useContext, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  type Modifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  type SortingStrategy,
} from '@dnd-kit/sortable';

import type { ProviderFeature } from '@/core/providers/features';
import { Button } from '@/components/ui/button';
import { getHackDeskAPI, type NoteSummary } from '@/lib/electron-api';
import { callCancellable } from '@/lib/cancellable-requests';
import { removeFromHistory, useHistoryDismissals, withoutDismissedHistory } from '@/lib/history-dismissals';
import type { WorkspaceLists } from '@/core/providers/note-provider';
import type { LocalVaultSkippedFile } from '@/lib/local-vault';
import {
  buildFolderDropOperation,
  flattenFolderTree,
  getFolderDropPlacement,
  getPlacedFolderDrop,
  getProjectedFolderDrop,
  ROOT_FOLDER_DROP_ID,
  type FolderDropOperation,
  type FolderDropPlacement,
} from '@/lib/hackmd-folder-dnd';
import {
  buildNoteDropOperation,
  getDropFolderId,
  getNoteCurrentFolderId,
  parseNoteDragId,
  type NoteDropOperation,
} from '@/lib/hackmd-note-dnd';
import {
  DEFAULT_NOTE_FINDER_STATE,
  applyNoteFinder,
  getNoteFinderOptions,
  isNoteFinderActive,
  sortFolderTreeNotes,
  type NoteFinderState,
} from '@/lib/electron-note-finder';
import { buildNoteTagIndex } from '@/lib/electron-note-tags';
import { groupNotesByFirstTag, type TagGroup } from '@/lib/electron-tag-groups';
import { useCollapsedTagGroups, toggleCollapsedTagGroup, useTagGroupingEnabled, useTagGroupOrder } from './tag-group-preference';
import type { FolderTree, FolderTreeNode, FolderTreeNote } from '@/lib/hackmd-folders';
import { buildHackmdFolderTree, UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';
import { isMacPlatform } from '@/lib/keyboard-shortcuts';
import { arePanelPropsEqual, useStableCallbacks } from '@/lib/stable-props';
import { createPortal } from 'react-dom';
import { useScrollOverflow } from './useScrollOverflow';
import { RowOverlayHost } from './row-overlays';
import { FOLDER_EXPANDED_PREFIX } from './ui-preferences';

import { applyTreeGuides } from './tree-guides-preference';
import { cn } from '@/lib/utils';
import { HACK_MODE_HIDDEN_CLASS } from './ui';
import { useWorkspaceNoteDrop } from './WorkspaceTabDnd';

import { EmptyState, PanelHeader, PanelShell } from './interaction-primitives';
import type { WorkspaceScope } from './types';
import { NOTE_FINDER_RESULTS_ID, NoteFilterChips, NoteSearchField, NoteViewOptionsMenu, type NoteFinderResults } from './FolderNavigatorFinder';
import {
  DragCount,
  FolderDragOverlay,
  RowOperationsContext,
  SelectedItemsMenu,
  NoteDragOverlay,
  NoteListSkeleton,
  NoteRow,
  TREE_CHILDREN_INDENT_CLASS,
  isNoteDropOnTreeRoot,
  TreeRootDropHighlight,
  TreeBlankArea,
  SidebarTrashRow,
  SidebarHistoryRow,
  buildWorkspaceFolderDragId,
  parseWorkspaceFolderDragId,
  WorkspaceFolderPreview,
  WorkspaceFolderSection,
  WorkspaceRootScopeIcon,
  WorkspaceRootTreeRow,
} from './FolderNavigatorRows';
import { DropFolderHighlight, FolderDropHighlight, FolderTreeRow } from './FolderTreeRow';
import { canDoWithTreeItems, canMoveTreeItems, countTreeItems, getTreeItems, type TreeItems } from './tree-items';
import { ActionShortcutContext } from './ActionShortcutContext';
import { useFileClipboard } from './useFileClipboard';
import { useUndoKeys } from './useUndoKeys';
import { getTreeTarget, useFileDrop, type FilesToAdd } from './useFileDrop';
import { TREE_ROW_GAP_PX, VirtualTreeRows } from './VirtualTreeRows';
import { RepositoryNotice } from './RepositoryNotice';
import { SkippedFilesNotice } from './SkippedFilesNotice';
import { createFolderFocusId, createNoteFocusId, WORKSPACE_ROOT_FOCUS_ID } from './folder-tree-focus';
import { getScopeStorageKey, historyQueryKey } from './repository';
import { readRootSectionExpanded, writeRootSectionExpanded } from './workspace-root-section-preference';
import { trashNavigatorRowLabel, workspaceRootLabel } from './workspace-root-labels';
import { FolderTreeFocusContext } from './FolderTreeFocusContext';
import { useFolderTreeKeyboardNavigation } from './useFolderTreeKeyboardNavigation';
import { useWorkspaceNavigation } from './WorkspaceNavigationContext';
import { useActiveHackmdAccountId } from './useElectronSettings';
import { SidebarFooter, WorkspaceSwitcher } from './WorkspaceSwitcher';
import type { NoteTextSearch } from './useNoteTextSearch';
import { TrashNavigatorHeader, TrashNavigatorList, type TrashNavigatorViewProps } from './TrashView';
import { trashTeamPathForScope, useTrashList } from './useTrash';
import { useOverlay, useOverlayControls } from './WorkbenchOverlaysContext';

/**
 * A pointer drop lands on the row under the pointer, found by where each row is on screen now.
 * dnd-kit's remembered positions go stale during a drag: the dragged folder's contents fold away
 * as it starts, moving every row below, and the workspace row stays pinned while the tree scrolls
 * under it. The workspace row is checked first, since rows scroll beneath it. Keyboard drags have
 * no pointer and step through the nearest rows.
 */
const treeCollisionDetection: CollisionDetection = (input) => {
  // A workspace folder section only lands on another section, and a note or folder never lands on
  // a section: the section wraps the whole active tree, so it would hide every row inside it.
  const sectionDrag = parseWorkspaceFolderDragId(String(input.active.id)) !== null;
  const args = {
    ...input,
    droppableContainers: input.droppableContainers.filter((container) => (
      (parseWorkspaceFolderDragId(String(container.id)) !== null) === sectionDrag
    )),
  };
  const pointer = args.pointerCoordinates;
  if (!pointer) {
    return closestCenter(args).filter((collision) => collision.id !== ROOT_FOLDER_DROP_ID);
  }
  const containers = [...args.droppableContainers].sort((left, right) => (
    Number(right.id === ROOT_FOLDER_DROP_ID) - Number(left.id === ROOT_FOLDER_DROP_ID)
  ));
  for (const container of containers) {
    if (container.disabled) continue;
    const bounds = container.node.current?.getBoundingClientRect();
    // A row takes its indent and the gap below it too, so a drop beside or between a folder's rows
    // still lands in that folder.
    if (bounds && bounds.height > 0 && pointer.x <= bounds.right
      && pointer.y >= bounds.top && pointer.y < bounds.bottom + TREE_ROW_GAP_PX) {
      return [{ id: container.id }];
    }
  }
  return [];
};

/**
 * A pointer drag leaves the other folders in place and marks where the folder would land (see
 * FolderButton); only keyboard drags slide the rows apart to preview the new order.
 */
const POINTER_FOLDER_SORTING: SortingStrategy = () => null;

/**
 * The drag preview follows the pointer from just below and to the right of it, like a cursor
 * badge, so the row being dropped on stays in sight with its drop mark. Keyboard drags keep it
 * over the moving row.
 */
const PREVIEW_BESIDE_POINTER: Modifier = ({ transform, activatorEvent, draggingNodeRect }) => {
  if (!(activatorEvent instanceof PointerEvent) || !draggingNodeRect) return transform;
  return {
    ...transform,
    x: transform.x + activatorEvent.clientX - draggingNodeRect.left + 12,
    y: transform.y + activatorEvent.clientY - draggingNodeRect.top + 12,
  };
};
const PREVIEW_MODIFIERS = [PREVIEW_BESIDE_POINTER];

type FolderDropIndicator = { overId: string; placement: FolderDropPlacement; row: HTMLElement };

// Search input updates the root menu, not the memoized tree and its drag context.
const TreeViewOptionsContext = createContext<ComponentProps<typeof NoteViewOptionsMenu> | null>(null);

function TreeViewOptions({ tabIndex }: { tabIndex?: number }) {
  const props = useContext(TreeViewOptionsContext);
  return props ? <NoteViewOptionsMenu {...props} tabIndex={tabIndex} treeControl /> : null;
}

function TrashNavigatorTitleBar({ trash }: { trash: TrashNavigatorViewProps }) {
  const teamPath = trashTeamPathForScope(trash.scope);
  const list = useTrashList(trash.open && teamPath !== undefined, teamPath ?? null);
  const count = list.isSuccess ? list.data?.length : undefined;
  return <TrashNavigatorHeader count={count} onBack={() => trash.onOpenChange(false)} />;
}

/**
 * Where the sidebar groups its folder-less notes under each note's first tag (the pre-folder
 * legacy view). Null keeps the root notes flat under the workspace row.
 */
export type FolderTagGrouping = {
  collapsed: Set<string>;
  groups: TagGroup[];
  onToggle: (tag: string) => void;
};

/** Local folders have no HackMD tags to group by, so their trees are never grouped. */
function useFolderTagGrouping(unfiledNotes: FolderTreeNote[], available: boolean): FolderTagGrouping | null {
  const enabled = useTagGroupingEnabled() && available;
  const order = useTagGroupOrder();
  const collapsed = useCollapsedTagGroups();
  const groups = useMemo(
    () => enabled && unfiledNotes.length > 0 ? groupNotesByFirstTag(unfiledNotes, order) : null,
    [enabled, order, unfiledNotes],
  );
  return useMemo(
    () => groups ? { collapsed, groups, onToggle: toggleCollapsedTagGroup } : null,
    [collapsed, groups],
  );
}

export type FolderNavigatorSelection = {
  selectedFolderId: string | null;
  selectedNoteId: string | null;
};

export type FolderNavigatorLayout = {
  collapsed: boolean;
  collapsedFolderIds: Set<string>;
  width: number;
};

export type FolderNavigatorStatus = {
  activeError: string | null;
  canCreate: boolean;
  /** What the open workspace has: the sidebar offers only that. */
  features: readonly ProviderFeature[];
  hasLocalVault: boolean;
  hasToken: boolean;
  /** The plugin with the workspace's notes is. */
  isTurnedOff?: boolean;
  /** Its notes could not be read, so there may be some. */
  couldNotLoad?: boolean;
  isCreating: boolean;
  isFetching: boolean;
  isLoading: boolean;
  isMovingFolder: boolean;
  isMovingNote: boolean;
  showingCachedFallback: boolean;
  skippedFiles?: LocalVaultSkippedFile[];
};

export type FolderNavigatorEmptyState = {
  description: string;
  title: string;
};

export type FolderNavigatorActions = {
  onCopyNoteLink: (note: NoteSummary) => void;
  onCopyNoteMarkdownLink: (note: NoteSummary) => void;
  onCreate: () => void;
  onCreateFolder: () => void;
  /** Absent where templates aren't available. */
  onCreateFromTemplate?: () => void;
  onCreateFolderInside: (folderId: string | null) => void;
  onCreateNoteInside: (folderId: string | null) => void;
  onChooseLocalVault: () => void;
  onDeleteFolder: (folderId: string) => void;
  onDeleteNote: (note: NoteSummary) => void;
  onDuplicateNote: (note: NoteSummary) => void;
  onExportNoteMarkdown: (note: NoteSummary) => void;
  onFinderStateChange: (state: NoteFinderState) => void;
  onFolderDrop: (operation: FolderDropOperation) => void;
  onFolderSelect: (folderId: string | null) => void;
  onFolderToggle: (folderId: string) => void;
  onExpandAllFolders?: () => void;
  onCollapseAllFolders?: () => void;
  onFolderRevealInFinder: (folderId: string) => void;
  onImportMarkdown: () => void;
  /** The pointer began to drag these in a workspace of files. Returns what to call when the tree's own drag ends. */
  onRowsDrag: (items: TreeItems) => (() => void) | null;
  /** Files were dropped or pasted, for a folder or the top level. */
  onFilesAdd: (files: FilesToAdd, folderId: string | null, from: 'drop' | 'paste') => void;
  /** Puts notes and folders on the clipboard as files. */
  onCopyItems: (items: TreeItems) => void;
  /** Takes the last move back, or makes it again. */
  onStepMoves: (kind: 'undo' | 'redo') => void;
  onDeleteItems: (items: TreeItems) => void;
  /** Moves them into a folder, or to the top level for null. */
  onMoveItems: (items: TreeItems, folderId: string | null) => void;
  /** Asks for the folder first. */
  onMoveItemsRequest?: (items: TreeItems) => void;
  onNoteMove: (operation: NoteDropOperation) => void;
  onNoteSelect: (note: NoteSummary) => void;
  /** Opens a note in a tab that stays: what double-clicking it in the sidebar does. */
  onNoteKeep?: (note: NoteSummary) => void;
  onNoteRevealInFinder: (note: NoteSummary) => void;
  onOpenNote: (note: NoteSummary) => void;
  /** Moves the selection into another folder in the open working set, switching it in first. */
  onOpenWorkspaceFolder?: (vaultId: string, folderIds: string[]) => void;
  onWorkspaceFolderAction?: (vaultId: string, folderIds: string[], action: 'create-note' | 'create-folder' | 'rename' | 'move' | 'delete' | 'reveal', name?: string) => void;
  /** Opens a note that lives in another folder of the open working set. */
  onOpenWorkspaceNote?: (vaultId: string, note: NoteSummary) => void;
  /** Saves a new order for the folders of the open working set. */
  onReorderWorkspaceFolders?: (vaultIds: string[]) => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onRevealNoteFolder: (entry: FolderTreeNote) => void;
  onRenameFolder: (folderId: string) => void;
  onRenameNoteInline?: (note: NoteSummary, name: string) => void;
  onRenameFolderInline?: (folderId: string, name: string) => void;
  onMoveNoteRequest?: (note: NoteSummary) => void;
  onMoveFolderRequest?: (folderId: string) => void;
  onCopyNoteContent?: (note: NoteSummary) => void;
};

export type WorkspaceFolderTree = {
  id: string;
  label: string;
  path: string;
  /** The open folder: the navigator shows the live tree in its place. */
  active: boolean;
  /** Its own id, known once it is read, which keys its saved state (expanded folders, tabs) like a scope. */
  vaultId: string | null;
  /** What it holds; null for the open folder, whose lists the session has. */
  lists?: WorkspaceLists | null;
  tree: FolderTree;
  isLoading: boolean;
  error: string | null;
};

export type FolderNavigatorProps = {
  actions: FolderNavigatorActions;
  emptyState: FolderNavigatorEmptyState;
  entries: FolderTreeNote[];
  finderState: NoteFinderState;
  id: string;
  layout: FolderNavigatorLayout;
  scope: WorkspaceScope;
  /** The active vault's folder name; the root row shows it instead of the generic scope label. */
  vaultFolderName?: string | null;
  /** The open named working set, whose name becomes the root row. */
  localWorkspaceName?: string | null;
  /** Every other folder in the working set, each with its own tree. */
  workspaceFolders?: WorkspaceFolderTree[];
  selection: FolderNavigatorSelection;
  status: FolderNavigatorStatus;
  /** Notes whose text matched the finder query, with snippets. */
  textSearch?: NoteTextSearch;
  tree: FolderTree;
  /** The Trash panel's notes, where this workspace has a trash. Whether it is open is a workbench overlay. */
  trash?: TrashPanelSource;
  /** How the tree's root notes group by first tag while the view option is on. */
  tagGrouping?: FolderTagGrouping | null;
};

/**
 * The sidebar re-renders only when its data changes. The workbench rebuilds these props on every
 * keystroke in the editor, and re-rendering every note row (each with its menu, hover card and drag
 * hooks) cost ~200ms a key; callbacks go through stable wrappers so skipped renders stay correct.
 */
export function FolderNavigator(props: FolderNavigatorProps) {
  useEffect(() => applyTreeGuides(), []);
  const actions = useStableCallbacks(props.actions);
  // Its callbacks are rebuilt each render too (openTrashNote is inline), which would defeat the memo.
  const trash = useStableCallbacks(props.trash ?? NO_TRASH);
  // Sorting reorders each folder's notes in place; the folders stay.
  const sortMode = props.finderState.sortMode;
  const tree = useMemo(() => sortFolderTreeNotes(props.tree, sortMode), [props.tree, sortMode]);
  const workspaceFolders = useMemo(
    () => props.workspaceFolders?.map((folder) => ({ ...folder, tree: sortFolderTreeNotes(folder.tree, sortMode) })),
    [props.workspaceFolders, sortMode],
  );
  // Read in the top component: the memoized panels below would miss a preference change.
  const tagGrouping = useFolderTagGrouping(tree.unfiled.notes, props.status.features.includes('noteSettings'));
  return <MemoFolderNavigator {...props} tree={tree} workspaceFolders={workspaceFolders} actions={actions} trash={props.trash ? trash as TrashPanelSource : undefined} tagGrouping={tagGrouping} />;
}

const NO_TRASH = {};

type TrashPanelSource = Omit<TrashNavigatorViewProps, 'open' | 'onOpenChange'>;
type HistoryPanel = { open: boolean; onOpenChange: (open: boolean) => void };

/**
 * Trash and History open in place of the tree. Whether they are open lives in the workbench
 * overlays; reading just those two keeps the sidebar from re-rendering for other overlays.
 */
function useSidebarPanels(trashSource: TrashPanelSource | undefined) {
  const overlayControls = useOverlayControls();
  const trashOpen = useOverlay((overlays) => overlays.trash);
  const historyOpen = useOverlay((overlays) => overlays.history);
  const trash = useMemo<TrashNavigatorViewProps | undefined>(() => (trashSource ? {
    ...trashSource,
    open: trashOpen,
    onOpenChange: (open) => overlayControls.set('trash', open),
  } : undefined), [overlayControls, trashOpen, trashSource]);
  const history = useMemo<HistoryPanel>(() => ({
    open: historyOpen,
    onOpenChange: (open) => overlayControls.set('history', open),
  }), [historyOpen, overlayControls]);
  return { trash, history };
}

const MemoFolderNavigator = memo(FolderNavigatorPanel, arePanelPropsEqual);

function FolderNavigatorPanel({
  actions,
  emptyState,
  entries,
  finderState,
  id,
  layout,
  scope,
  vaultFolderName,
  localWorkspaceName,
  workspaceFolders,
  selection,
  status,
  textSearch,
  tree,
  trash: trashSource,
  tagGrouping,
}: FolderNavigatorProps) {
  const { trash, history } = useSidebarPanels(trashSource);
  const { features } = status;
  const { onRenameNoteInline, onRenameFolderInline, onMoveNoteRequest, onMoveFolderRequest, onCopyNoteContent, onCopyItems } = actions;
  // Every row reads this, so a new object would render them all again. `actions` is a new object
  // on each render, but its callbacks stay the same.
  const rowOperations = useMemo(() => ({
    features,
    renameNote: onRenameNoteInline,
    renameFolder: onRenameFolderInline,
    moveNote: onMoveNoteRequest,
    moveFolder: onMoveFolderRequest,
    copyNoteContent: onCopyNoteContent,
    copyItems: onCopyItems,
  }), [features, onCopyItems, onCopyNoteContent, onMoveFolderRequest, onMoveNoteRequest, onRenameFolderInline, onRenameNoteInline]);
  return (
    <PanelShell
      id={id}
      as="aside"
      ariaLabel="Sidebar"
      focusZone="navigator"
      collapsed={layout.collapsed}
      width={layout.width}
      collapsedWidth={0}
      className={cn('bg-(--background-sidebar)', layout.collapsed && 'mr-1.5', HACK_MODE_HIDDEN_CLASS)}
      // On the panel, not the content, so the resize handle can update both widths while dragging.
      style={{ '--sidebar-content-width': `${layout.width}px` } as CSSProperties}
    >
      {/* Stays mounted at its full width while collapsed, so the panel clips it as the width
          animates instead of reflowing it every frame. Held to the panel's right edge, it slides out
          to the left with that edge rather than sitting still under the note card. The width queries
          (note-navigator) read this full width, so rows never change mid-animation. */}
      <div className="note-navigator scroll-edges flex min-h-0 w-(--sidebar-content-width) flex-1 shrink-0 flex-col self-end">
        <RowOperationsContext.Provider value={rowOperations}><ExpandedNavigator
          actions={actions}
          emptyState={emptyState}
          entries={entries}
          finderState={finderState}
          layout={layout}
          scope={scope}
          vaultFolderName={vaultFolderName}
          localWorkspaceName={localWorkspaceName}
          workspaceFolders={workspaceFolders}
          selection={selection}
          status={status}
          textSearch={textSearch}
          tree={tree}
          trash={trash}
          history={history}
          tagGrouping={tagGrouping}
        /></RowOperationsContext.Provider>
        {/* Pinned above the account row rather than at the end of the tree, so a long workspace
            never pushes it out of reach. Search hides it with the tree. */}
        {!isNoteFinderActive(finderState) && (status.features.includes('history') || trash) ? (
          // No rule: the list above fades out at its edge while it scrolls, which separates enough.
          <div data-testid="sidebar-destinations" className="mx-2 shrink-0 pt-1">
            {status.features.includes('history') ? <SidebarHistoryRow selected={history.open} onOpen={() => history.onOpenChange(true)} /> : null}
            {trash ? <SidebarTrashRow
              label={trashNavigatorRowLabel(scope)}
              selected={Boolean(trash.open)}
              onOpen={() => trash.onOpenChange(true)}
            /> : null}
          </div>
        ) : null}
        <SidebarFooter />
      </div>
    </PanelShell>
  );
}

function ExpandedNavigator({
  actions,
  emptyState,
  entries,
  finderState,
  layout,
  scope,
  vaultFolderName,
  localWorkspaceName,
  workspaceFolders,
  selection,
  status,
  textSearch,
  tree,
  trash,
  history,
  tagGrouping,
}: Omit<FolderNavigatorProps, 'id' | 'trash'> & { trash?: TrashNavigatorViewProps; history: HistoryPanel }) {
  const [historyFinder, setHistoryFinder] = useState(DEFAULT_NOTE_FINDER_STATE);
  const historyQuery = useQuery({
    queryKey: historyQueryKey,
    queryFn: ({ signal }) => {
      const api = getHackDeskAPI();
      if (!api) throw new Error('The HackDesk desktop app is unavailable.');
      return callCancellable(api, signal, 'hackmd', 'listHistory', 40);
    },
    enabled: history.open,
  });
  const historyDismissals = useHistoryDismissals(useActiveHackmdAccountId());
  const historyTree = useMemo(
    () => buildHackmdFolderTree(withoutDismissedHistory(historyQuery.data?.data ?? [], historyDismissals), []),
    [historyQuery.data, historyDismissals],
  );
  const historyEntries = useMemo(() => applyNoteFinder(historyTree, historyFinder, null), [historyTree, historyFinder]);
  const isFinderMode = isNoteFinderActive(finderState);
  const finderOptions = useMemo(() => getNoteFinderOptions(tree.allNotes), [tree.allNotes]);
  const tagIndex = useMemo(() => buildNoteTagIndex(tree.allNotes), [tree.allNotes]);
  const selectedConcreteFolder = selection.selectedFolderId && selection.selectedFolderId !== UNFILED_FOLDER_ID
    ? tree.nodesById.get(selection.selectedFolderId) ?? null
    : null;
  const selectedFolderForNoteMove = selection.selectedFolderId === UNFILED_FOLDER_ID
    ? tree.unfiled
    : selectedConcreteFolder;
  const [treeFocusRequestId, setTreeFocusRequestId] = useState(0);
  const requestTreeFocus = () => setTreeFocusRequestId((current) => current + 1);
  // The highlighted result follows the search box's arrow keys and starts over when results change.
  const resultsKey = entries.map((entry) => entry.note.id).join('\n');
  const [highlight, setHighlight] = useState({ key: '', index: 0 });
  const highlightedIndex = isFinderMode && entries.length ? (highlight.key === resultsKey ? highlight.index : 0) : -1;
  const highlightedEntry = highlightedIndex >= 0 ? entries[highlightedIndex] : undefined;
  const results: NoteFinderResults | undefined = isFinderMode ? {
    activeId: highlightedEntry ? finderResultId(highlightedEntry) : undefined,
    announcement: highlightedEntry
      ? `${highlightedEntry.note.title || 'Untitled'}, ${highlightedIndex + 1} of ${entries.length}. Enter opens it.`
      : '',
    count: entries.length,
    move: (step) => {
      if (!entries.length) return;
      setHighlight({ key: resultsKey, index: (Math.max(highlightedIndex, 0) + step + entries.length) % entries.length });
    },
    open: () => { if (highlightedEntry) actions.onNoteSelect(highlightedEntry.note); },
  } : undefined;

  return (
    <>
      <NavigatorHeader
        status={status}
        search={(
          <NoteSearchField
            state={finderState}
            onChange={actions.onFinderStateChange}
            results={results}
            onEscapeToTree={requestTreeFocus}
          />
        )}
      />
      <NavigatorFilterBar actions={actions} scope={scope} status={status} />
      {trash?.open ? <TrashNavigatorTitleBar trash={trash} /> : history.open ? <TrashNavigatorHeader title="History" count={undefined} onBack={() => history.onOpenChange(false)} trailing={<NoteViewOptionsMenu state={historyFinder} selectedFolderId={null} options={getNoteFinderOptions(historyTree.allNotes)} onChange={setHistoryFinder} tags={buildNoteTagIndex(historyTree.allNotes)} features={status.features} />} /> : null}
      {/* A flat list (results or a changed view) has no root row to hold View options,
          so it gets a header row of its own in the same place. */}
      {!trash?.open && !history.open && (isFinderMode || (scope.type === 'local' && tree.roots.length === 0 && tree.unfiled.notes.length === 0 && !workspaceFolders?.some((folder) => folder.tree.roots.length || folder.tree.allNotes.length))) ? (
        <>
          {/* Icon and label on the same columns as the root row it stands in for. */}
          <div className="flex h-8 shrink-0 items-center gap-1.5 px-4 text-sm text-text-subtle">
            <span aria-hidden="true" className="flex w-3.5 shrink-0 justify-center text-icon-subtle">
              {finderState.query.trim() ? <Search className="h-3.5 w-3.5" /> : <WorkspaceRootScopeIcon scope={scope} />}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {finderState.query.trim() ? 'Results' : workspaceRootLabel(scope, vaultFolderName)}
            </span>
            {results ? (
              <span className="shrink-0 text-xs tabular-nums">{`${results.count} ${results.count === 1 ? 'result' : 'results'}`}</span>
            ) : null}
            <NoteViewOptionsMenu
              state={finderState}
              selectedFolderId={selection.selectedFolderId}
              options={finderOptions}
              onChange={actions.onFinderStateChange}
              tags={tagIndex}
              features={status.features}
              className="-mr-1.5"
            />
          </div>
          <NoteFilterChips state={finderState} onChange={actions.onFinderStateChange} />
        </>
      ) : null}
      <MemoNavigatorContent
        actions={actions}
        emptyState={emptyState}
        entries={entries}
        finderState={finderState}
        finderOptions={finderOptions}
        tagIndex={tagIndex}
        isFinderMode={isFinderMode}
        highlightedResultId={results?.activeId}
        layout={layout}
        selectedFolderForNoteMove={selectedFolderForNoteMove}
        selection={selection}
        scope={scope}
        vaultFolderName={vaultFolderName}
        localWorkspaceName={localWorkspaceName}
        workspaceFolders={workspaceFolders}
        status={status}
        textSearch={textSearch}
        tree={tree}
        trash={trash}
        history={history}
        historyEntries={historyEntries}
        historyLoading={historyQuery.isLoading}
        historyError={historyQuery.error instanceof Error ? historyQuery.error.message : historyQuery.data?.source === 'error' && !historyQuery.data.data ? historyQuery.data.error : null}
        treeFocusRequestId={treeFocusRequestId}
        tagGrouping={tagGrouping}
      />
    </>
  );
}

function NavigatorHeader({
  status,
  search,
}: {
  status: FolderNavigatorStatus;
  /** The search field: an icon at the row's end that opens across the row. */
  search: ReactNode;
}) {
  // Status sits in the action row, so the header keeps one height: a spinner while the list loads
  // or syncs. The result count shows in the search field, so typing never squeezes the name.
  const busyLabel = status.isLoading ? 'Loading notes…' : status.isFetching ? 'Syncing notes…' : undefined;

  return (
    <PanelHeader
      title={(
        <div className="relative flex min-w-0 items-center gap-1">
          <div className="min-w-0 flex-1"><WorkspaceSwitcher /></div>
          {/* A fixed slot beside search, so the spinner never moves anything when it appears. */}
          <span className="flex size-6 shrink-0 items-center justify-center text-icon-subtle">
            {busyLabel ? (
              <span role="status" aria-label={busyLabel} title={busyLabel}>
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
              </span>
            ) : null}
          </span>
          {search}
        </div>
      )}
      titleElement="div"
      // Keep a little separation between the workspace and the controls below it.
      className="px-4 pb-0.5 pt-2.5"
      // Icon buttons carry 8px of padding, so pulling them out by 8px puts their glyphs on the
      // same 16px edge as the rest of the sidebar.
      // No action buttons: search, and the sync spinner beside it, are in the title row. Folder
      // actions live in each folder's context menu, creating and view options on the workspace row,
      // the command palette is a keyboard path (⌘K), and lists refresh on window focus.
    />
  );
}

function NavigatorFilterBar({
  actions,
  scope,
  status,
}: {
  actions: FolderNavigatorActions;
  scope: WorkspaceScope;
  status: FolderNavigatorStatus;
}) {
  return (
    // Only notices live here now; with none, it takes no space.
    <div className="space-y-1 px-2 pb-2 empty:hidden">
      {!status.hasToken ? (
        <Button
          size="sm"
          variant="secondary-subtle"
          onClick={actions.onOpenSettings}
          className="w-full justify-start"
        >
          <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 truncate">Configure HackMD API Token</span>
        </Button>
      ) : null}

      <RepositoryNotice error={status.activeError} cached={status.showingCachedFallback} />
      {scope.type === 'local' ? <SkippedFilesNotice files={status.skippedFiles} /> : null}
    </div>
  );
}

// The note list re-renders only on its own data: opening the workspace switcher or typing in the
// header must not re-render every row.
const MemoNavigatorContent = memo(function NavigatorContent({
  actions,
  emptyState,
  entries,
  finderState,
  finderOptions,
  tagIndex,
  isFinderMode,
  highlightedResultId,
  layout,
  selectedFolderForNoteMove,
  selection,
  scope,
  vaultFolderName,
  localWorkspaceName,
  workspaceFolders,
  status,
  textSearch,
  tree,
  trash,
  history,
  historyEntries,
  historyLoading,
  historyError,
  treeFocusRequestId,
  tagGrouping,
}: {
  actions: FolderNavigatorActions;
  emptyState: FolderNavigatorEmptyState;
  entries: FolderTreeNote[];
  finderState: NoteFinderState;
  finderOptions: ReturnType<typeof getNoteFinderOptions>;
  tagIndex: ReturnType<typeof buildNoteTagIndex>;
  isFinderMode: boolean;
  highlightedResultId?: string;
  layout: FolderNavigatorLayout;
  selectedFolderForNoteMove: FolderTreeNode | null;
  selection: FolderNavigatorSelection;
  scope: WorkspaceScope;
  vaultFolderName?: string | null;
  localWorkspaceName?: string | null;
  workspaceFolders?: WorkspaceFolderTree[];
  status: FolderNavigatorStatus;
  textSearch?: NoteTextSearch;
  tree: FolderTree;
  trash?: TrashNavigatorViewProps;
  history: HistoryPanel;
  historyEntries: FolderTreeNote[];
  historyLoading: boolean;
  historyError: string | null;
  treeFocusRequestId: number;
  tagGrouping?: FolderTagGrouping | null;
}) {
  const { activeLocalVaultId, activeLocalWorkspaceId } = useWorkspaceNavigation();
  const hasTreeContent = tree.roots.length > 0 || tree.unfiled.notes.length > 0
    || Boolean(workspaceFolders?.some((folder) => folder.tree.roots.length || folder.tree.allNotes.length));
  const trashActive = Boolean(trash?.open || history.open);
  // The pinned workspace row (36px, 2.25rem) stays on top; rows fade under it.
  const pinnedRootShown = !trashActive && !isFinderMode && !status.isLoading && hasTreeContent;
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const overflow = useScrollOverflow(scroller, 'y');
  const takesFiles = !trashActive && !isFinderMode && !status.isLoading && status.canCreate && status.features.includes('newNotes');
  const openSectionId = !isFinderMode && scope.type === 'local' && localWorkspaceName ? workspaceFolders?.find((folder) => folder.active)?.id ?? null : null;
  const { dropFolder, dropHandlers } = useFileDrop({
    enabled: takesFiles,
    tree,
    openSectionId,
    collapsedFolderIds: layout.collapsedFolderIds,
    onOpenFolder: actions.onFolderToggle,
    onDrop: (files, folderId) => actions.onFilesAdd(files, folderId, 'drop'),
  });
  const treeSelectionRef = useRef<TreeSelection>(null);
  const getSelectedItems = useCallback((focused: Element) => treeSelectionRef.current?.getItems(focused) ?? null, []);
  const getSelectedMenu = (row: HTMLElement) => {
    const items = treeSelectionRef.current?.getItemsWith(row);
    return items ? () => (
      <SelectedItemsMenu
        rowId={row.dataset.folderTreeRowId ?? ''}
        items={items}
        onMove={actions.onMoveItemsRequest}
        onDelete={actions.onDeleteItems}
      />
    ) : null;
  };
  useFileClipboard({
    container: scroller,
    tree,
    openSectionId,
    copiesFiles: status.features.includes('files'),
    takesFiles,
    getSelectedItems,
    onCopy: actions.onCopyItems,
    onPaste: actions.onFilesAdd,
  });
  useUndoKeys(trashActive ? null : scroller, actions.onStepMoves);

  return (
    // One context menu and one hover card for every row in the list (see row-overlays.tsx).
    // Around the scroller, not inside it, so the scroller's children stay the rows' real boxes.
    <RowOverlayHost getMenu={getSelectedMenu}>
      {/* While the workspace row is pinned, rows scrolled into view (keyboard, reveal, hints) stop
          below it instead of under it: 2.25rem is its row. */}
      <div
        ref={setScroller}
        {...dropHandlers}
        // One listener for every note row (tree, search results and the other folders of a set): a
        // click previews the note, a double-click keeps its tab.
        onDoubleClick={actions.onNoteKeep ? (event) => {
          // With a modifier key, both clicks were for the selection.
          if (event.shiftKey || event.metaKey || event.ctrlKey) return;
          const target = event.target instanceof Element ? event.target : null;
          const row = target?.closest<HTMLElement>('[data-folder-tree-note-id], [data-workspace-note-id]');
          if (!row) return;
          const noteId = row.dataset.folderTreeNoteId ?? row.dataset.workspaceNoteId;
          const entry = tree.allNotes.find((candidate) => candidate.note.id === noteId)
            ?? workspaceFolders?.flatMap((folder) => folder.tree.allNotes).find((candidate) => candidate.note.id === noteId);
          if (entry) actions.onNoteKeep?.(entry.note);
        } : undefined}
        data-overflow-start={overflow.start || undefined}
        data-overflow-end={overflow.end || undefined}
        className={cn('scroll-edges-source min-h-0 min-w-0 mt-2 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2', pinnedRootShown && 'scroll-pt-9', !hasTreeContent && dropFolder === null && 'bg-background-primary-subtler/60')}
      >
        {/* Edge fades (see .edge-fade-top in styles.css): zero-height, so they never move the rows.
            Each shows only while rows lie past its edge, so a list that fits shows neither. */}
        <div aria-hidden="true" className={cn('edge-fade-top pointer-events-none sticky z-10 -mx-2 h-0', pinnedRootShown ? 'sidebar-pinned-fade top-9' : 'top-0')}>
          <div className="h-8 bg-linear-to-b from-background-muted to-transparent" />
        </div>
        {history.open ? (
          historyLoading ? <NoteListSkeleton /> : historyError ? <EmptyState title="Could not load history" description={historyError} /> : historyEntries.length ? <HistoryList actions={actions} entries={historyEntries} selectedNoteId={selection.selectedNoteId} selectedFolderForNoteMove={null} /> : <EmptyState title="No matching recent notes" />
        ) : trash?.open ? (
          <TrashNavigatorList
            open={trash.open}
            onOpenChange={trash.onOpenChange}
            onOpenNote={trash.onOpenNote}
            scope={trash.scope}
          />
        ) : status.isLoading ? (
          <NoteListSkeleton />
        ) : entries.length === 0 && (!hasTreeContent || isFinderMode) ? (
          <EmptyState
            icon={<FileText aria-hidden="true" className="h-7 w-7" />}
            title={emptyState.title}
            description={emptyState.description}
            action={(
              <NavigatorEmptyAction
                actions={actions}
                finderState={finderState}
                isFinderMode={isFinderMode}
                scope={scope}
                status={status}
              />
            )}
          />
        ) : isFinderMode ? (
          <FinderResultList
            actions={actions}
            entries={entries}
            highlightedResultId={highlightedResultId}
            selectedFolderForNoteMove={selectedFolderForNoteMove}
            selectedNoteId={selection.selectedNoteId}
            textSearch={finderState.query.trim() ? textSearch : undefined}
          />
        ) : null}
        {/* The tree stays mounted (hidden) while search results show: rebuilding hundreds of rows
            when the search clears was the slowest keystroke. */}
        {!trashActive && !status.isLoading && hasTreeContent ? (
          <div hidden={isFinderMode}>
            <TreeViewOptionsContext.Provider value={{
              state: finderState,
              selectedFolderId: selection.selectedFolderId,
              options: finderOptions,
              onChange: actions.onFinderStateChange,
              tags: tagIndex,
              features: status.features,
            }}>
              <MemoNavigatorTree
                actions={actions}
                layout={layout}
                scope={scope}
                vaultFolderName={vaultFolderName}
                localWorkspaceName={localWorkspaceName}
                workspaceFolders={workspaceFolders}
                activeLocalVaultId={activeLocalVaultId ?? null}
                activeLocalWorkspaceId={activeLocalWorkspaceId ?? null}
                selectedFolderForNoteMove={selectedFolderForNoteMove}
                selection={selection}
                status={status}
                tree={tree}
                treeFocusRequestId={treeFocusRequestId}
                tagGrouping={tagGrouping}
                scroller={scroller}
                fileDropFolder={dropFolder}
                openSectionId={openSectionId}
                selectionRef={treeSelectionRef}
              />
            </TreeViewOptionsContext.Provider>
          </div>
        ) : null}
        <div aria-hidden="true" className="edge-fade-bottom pointer-events-none sticky -bottom-2 z-10 -mx-2 h-0">
          <div className="absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-background-muted to-transparent" />
        </div>
      </div>
    </RowOverlayHost>
  );
}, arePanelPropsEqual);

function NavigatorEmptyAction({
  actions,
  finderState,
  isFinderMode,
  scope,
  status,
}: {
  actions: FolderNavigatorActions;
  finderState: NoteFinderState;
  isFinderMode: boolean;
  scope: WorkspaceScope;
  status: FolderNavigatorStatus;
}) {
  if (scope.type === 'local' && !status.hasLocalVault) {
    return (
      <Button
        variant="primary"
        onClick={actions.onChooseLocalVault}
      >
        Open Local Vault
      </Button>
    );
  }

  if (!status.hasToken || status.isTurnedOff) {
    return (
      <Button
        variant="primary"
        onClick={actions.onOpenSettings}
      >
        {status.isTurnedOff ? 'Open Settings' : 'Configure Token'}
      </Button>
    );
  }

  const refresh = <Button onClick={actions.onRefresh}>Refresh</Button>;
  if (status.couldNotLoad) return refresh;

  if (isFinderMode) {
    return (
      <Button
        onClick={() => actions.onFinderStateChange(DEFAULT_NOTE_FINDER_STATE)}
        disabled={finderState === DEFAULT_NOTE_FINDER_STATE}
      >
        Clear Filters
      </Button>
    );
  }

  if (status.canCreate && status.features.includes('newNotes')) {
    return (
      <Button
        variant="primary"
        onClick={actions.onCreate}
        disabled={status.isCreating}
      >
        Create Note
      </Button>
    );
  }

  return refresh;
}

function finderResultId(entry: FolderTreeNote) {
  return `note-finder-result-${entry.note.id}`;
}

/**
 * History is a time order, not a place, so it lists notes most recent first instead of nesting
 * them in folders. Each row's hover card names its workspace folder.
 */
function HistoryList({
  actions,
  entries,
  selectedFolderForNoteMove,
  selectedNoteId,
}: {
  actions: FolderNavigatorActions;
  entries: FolderTreeNote[];
  selectedFolderForNoteMove: FolderTreeNode | null;
  selectedNoteId: string | null;
}) {
  const accountId = useActiveHackmdAccountId();
  return (
    <ul className="m-0 grid min-w-0 list-none gap-0.5 p-0" aria-label="Recently opened notes">
      {entries.map((entry) => (
        <li key={`history:${entry.note.id}`} className="min-w-0">
          <NoteRow
            entry={entry}
            selected={entry.note.id === selectedNoteId}
            focusTarget={entry.note.id === selectedNoteId}
            onSelect={actions.onNoteSelect}
            onOpen={actions.onOpenNote}
            onCopyLink={actions.onCopyNoteLink}
            onCopyMarkdownLink={actions.onCopyNoteMarkdownLink}
            onDuplicate={actions.onDuplicateNote}
            onExportMarkdown={actions.onExportNoteMarkdown}
            onDelete={actions.onDeleteNote}
            // A History row is the visit, not the note: removing it leaves the note alone (#417).
            onRemoveFromHistory={(note) => removeFromHistory(accountId, note.id)}
            onRevealFolder={actions.onRevealNoteFolder}
            onRevealInFinder={actions.onNoteRevealInFinder}
            onMoveToSelectedFolder={(noteEntry) => moveNoteToSelectedFolder(noteEntry, selectedFolderForNoteMove, actions.onNoteMove)}
            selectedFolder={selectedFolderForNoteMove}
            showInFolderAction
            compact
          />
        </li>
      ))}
    </ul>
  );
}

const RESULT_BATCH_SIZE = 50;

function FinderResultList({
  actions,
  entries,
  highlightedResultId,
  selectedFolderForNoteMove,
  selectedNoteId,
  textSearch,
}: {
  actions: FolderNavigatorActions;
  entries: FolderTreeNote[];
  highlightedResultId?: string;
  selectedFolderForNoteMove: FolderTreeNode | null;
  selectedNoteId: string | null;
  textSearch?: NoteTextSearch;
}) {
  // Results render in batches: a one-letter search can match hundreds of notes, and mounting them
  // all at once made that keystroke slow. More load as the end scrolls near; the keyboard-highlighted
  // result is always rendered so arrow keys and End can reach it.
  const [batch, setBatch] = useState({ entries, limit: RESULT_BATCH_SIZE });
  if (batch.entries !== entries) setBatch({ entries, limit: RESULT_BATCH_SIZE });
  const highlightedIndex = highlightedResultId ? entries.findIndex((entry) => finderResultId(entry) === highlightedResultId) : -1;
  const shownCount = Math.min(entries.length, Math.max(batch.limit, highlightedIndex + 1));
  const sentinelRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((records) => {
      if (records.some((record) => record.isIntersecting)) {
        setBatch((current) => ({ ...current, limit: current.limit + RESULT_BATCH_SIZE }));
      }
    }, { rootMargin: '240px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [shownCount]);

  return (
    <>
      <ul id={NOTE_FINDER_RESULTS_ID} className="m-0 min-w-0 list-none space-y-1 p-0" aria-label="Search results">
        {entries.slice(0, shownCount).map((entry) => (
          <li key={`${entry.folderLabel}:${entry.note.id}`} className="min-w-0">
            <NoteRow
              entry={entry}
              highlightId={finderResultId(entry) === highlightedResultId ? highlightedResultId : undefined}
              selected={entry.note.id === selectedNoteId}
              onSelect={actions.onNoteSelect}
              onOpen={actions.onOpenNote}
              onCopyLink={actions.onCopyNoteLink}
              onCopyMarkdownLink={actions.onCopyNoteMarkdownLink}
              onDuplicate={actions.onDuplicateNote}
              onExportMarkdown={actions.onExportNoteMarkdown}
              onDelete={actions.onDeleteNote}
              onRevealFolder={actions.onRevealNoteFolder}
              onRevealInFinder={actions.onNoteRevealInFinder}
              onMoveToSelectedFolder={(noteEntry) => moveNoteToSelectedFolder(noteEntry, selectedFolderForNoteMove, actions.onNoteMove)}
              selectedFolder={selectedFolderForNoteMove}
              showInFolderAction
              snippet={textSearch?.matches.get(entry.note.id)}
            />
          </li>
        ))}
        {shownCount < entries.length ? <li ref={sentinelRef} aria-hidden="true" className="h-px" /> : null}
      </ul>
      {textSearch?.source === 'hackmd' ? (
        // HackMD note text is known only for notes opened on this computer.
        <p className="px-2 pt-3 text-xs text-text-subtle">
          {`Searched the text of ${textSearch.indexedCount} ${textSearch.indexedCount === 1 ? 'note' : 'notes'} you've opened.`}
        </p>
      ) : null}
    </>
  );
}

/** What is selected in the tree, for what is around it. Null where nothing is, or the element is not in the open tree. */
type TreeSelection = {
  getItems: (element: Element) => TreeItems | null;
  /** Only when the element's row is one of several selected. */
  getItemsWith: (element: Element) => TreeItems | null;
};

/** What a row holds that does something of its own when clicked. */
const ROW_CONTROLS = 'input, [data-folder-tree-kind]:not([data-folder-tree-kind="note"]) button:not([data-folder-tree-primary])';

const MemoNavigatorTree = memo(NavigatorTree, arePanelPropsEqual);

function NavigatorTree({
  actions,
  layout,
  scope,
  vaultFolderName,
  localWorkspaceName,
  workspaceFolders,
  activeLocalVaultId,
  activeLocalWorkspaceId,
  selectedFolderForNoteMove,
  selection,
  status,
  tree,
  treeFocusRequestId,
  tagGrouping = null,
  scroller,
  fileDropFolder,
  openSectionId,
  selectionRef,
}: {
  actions: FolderNavigatorActions;
  layout: FolderNavigatorLayout;
  scope: WorkspaceScope;
  vaultFolderName?: string | null;
  localWorkspaceName?: string | null;
  workspaceFolders?: WorkspaceFolderTree[];
  activeLocalVaultId?: string | null;
  activeLocalWorkspaceId?: string | null;
  selectedFolderForNoteMove: FolderTreeNode | null;
  selection: FolderNavigatorSelection;
  status: FolderNavigatorStatus;
  tree: FolderTree;
  treeFocusRequestId: number;
  tagGrouping?: FolderTagGrouping | null;
  /** The sidebar's scroll area, which the tree draws only the visible rows of. */
  scroller: HTMLElement | null;
  /** Where files from another app would go; null is the top level. */
  fileDropFolder?: string | null;
  /** The open folder of a workspace that shows several. */
  openSectionId: string | null;
  selectionRef: Ref<TreeSelection>;
}) {
  const treeRef = useRef<HTMLDivElement | null>(null);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  /** What is dragged when the row that is held is one of several selected. */
  const [draggedItems, setDraggedItems] = useState<TreeItems | null>(null);
  const [keyboardFolderDrag, setKeyboardFolderDrag] = useState(false);
  // Pointer folder drags: where the pointer is, and the row marked as the drop target. Both live
  // outside React state; the mark is a data attribute, so moving the pointer re-renders nothing.
  const pointerYRef = useRef<number | null>(null);
  const stopPointerTrackingRef = useRef<(() => void) | null>(null);
  // A note dragged out of the tree onto the panes opens there (see WorkspaceNoteDrop).
  const noteDrop = useWorkspaceNoteDrop();
  const notePointerRef = useRef<{ x: number; y: number } | null>(null);
  const stopNotePointerRef = useRef<(() => void) | null>(null);
  const stopFileDragRef = useRef<(() => void) | null>(null);
  // dnd-kit scrolls a list by the pointer's height alone, so a note held low over the panes would
  // keep scrolling the tree. Only scroll a list while the pointer is beside it.
  const autoScroll = useMemo(() => ({
    canScroll: (element: Element) => {
      const point = notePointerRef.current;
      if (!point) return true;
      const bounds = element.getBoundingClientRect();
      return point.x >= bounds.left && point.x <= bounds.right;
    },
  }), []);
  const folderDropRef = useRef<FolderDropIndicator | null>(null);
  const visibleFolderItems = useMemo(
    () => flattenFolderTree(tree, layout.collapsedFolderIds),
    [layout.collapsedFolderIds, tree],
  );
  // One array per distinct list of IDs: SortableContext treats a new array as a new list and
  // re-renders every sortable folder row, which made each expand and collapse re-render them all.
  const sortableFolderKey = visibleFolderItems.map((item) => item.id).join('\n');
  const sortableFolderIds = useMemo(() => (sortableFolderKey ? sortableFolderKey.split('\n') : []), [sortableFolderKey]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const activeNote = activeNoteId
    ? tree.allNotes.find((entry) => entry.note.id === activeNoteId) ?? null
    : null;
  const treeId = useId();
  const workspaceChildrenGroupId = `${treeId}-workspace-children`;
  const rootLabel = scope.type === 'local' ? 'Files' : workspaceRootLabel(scope, vaultFolderName, localWorkspaceName);
  const scopeStorageKey = getScopeStorageKey(scope);
  const [rootSectionExpanded, setRootSectionExpanded] = useState(() => (
    scopeStorageKey ? readRootSectionExpanded(scopeStorageKey) : true
  ));
  // Each workspace keeps its own: switching to another shows its root section as it was left there.
  const [rootSectionScope, setRootSectionScope] = useState(scopeStorageKey);
  if (rootSectionScope !== scopeStorageKey) {
    setRootSectionScope(scopeStorageKey);
    if (scopeStorageKey) setRootSectionExpanded(readRootSectionExpanded(scopeStorageKey));
  }
  // Every folder in the open set has its own section; collapse is per folder, not per workspace.
  const [collapsedWorkspaceFolderIds, setCollapsedWorkspaceFolderIds] = useState<Set<string>>(new Set());
  const [expandCommand, setExpandCommand] = useState<{ sequence: number; expanded: boolean }>();
  const [workspaceFolderKey, setWorkspaceFolderKey] = useState(activeLocalWorkspaceId ?? null);
  if (workspaceFolderKey !== (activeLocalWorkspaceId ?? null)) {
    setWorkspaceFolderKey(activeLocalWorkspaceId ?? null);
    setCollapsedWorkspaceFolderIds(new Set());
  }
  const toggleWorkspaceFolder = (vaultId: string) => {
    setCollapsedWorkspaceFolderIds((current) => {
      const next = new Set(current);
      if (next.has(vaultId)) next.delete(vaultId);
      else next.add(vaultId);
      return next;
    });
  };
  // Sections follow the set's stored order, so opening a folder never moves it. A set of one
  // folder is just that folder's tree.
  // Only while a local scope is on screen: a HackMD workspace never shows the local folders, even
  // though the set stays open for when the user comes back.
  const localScope = scope.type === 'local';
  const showWorkspaceFolders = Boolean(
    localScope && localWorkspaceName && activeLocalVaultId && (workspaceFolders?.length ?? 0) > 0
    && workspaceFolders?.some((folder) => folder.active),
  );
  const workspaceFolderSections = useMemo(() => {
    if (!showWorkspaceFolders || !workspaceFolders) return [];
    return workspaceFolders.map((folder) => (
      folder.active ? { ...folder, label: vaultFolderName ?? folder.label, tree } : folder
    ));
  }, [showWorkspaceFolders, tree, vaultFolderName, workspaceFolders]);
  // Walks every folder, so only when the tree or the open folders change, not on every render.
  const everyFolderOpen = useMemo(
    () => [...tree.nodesById.values()].every((node) => (!node.children.length && !node.notes.length) || !layout.collapsedFolderIds.has(node.id)),
    [layout.collapsedFolderIds, tree],
  );
  const allExpanded = rootSectionExpanded && collapsedWorkspaceFolderIds.size === 0
    && everyFolderOpen
    && (!showWorkspaceFolders || workspaceFolderSections.every((section) => section.active || section.tree.nodesById.size === 0 || expandCommand?.expanded));
  const toggleAll = () => {
    const expanded = !allExpanded;
    setRootSectionExpanded(true);
    if (scopeStorageKey) writeRootSectionExpanded(scopeStorageKey, true);
    setCollapsedWorkspaceFolderIds(new Set(expanded ? [] : workspaceFolderSections.map((section) => section.id)));
    if (expanded) actions.onExpandAllFolders?.();
    else actions.onCollapseAllFolders?.();
    setExpandCommand((previous) => ({ sequence: (previous?.sequence ?? 0) + 1, expanded }));
  };
  const [activeWorkspaceFolderId, setActiveWorkspaceFolderId] = useState<string | null>(null);
  const [workspaceFolderDrop, setWorkspaceFolderDrop] = useState<{ overId: string; placement: 'before' | 'after' } | null>(null);
  const reorderWorkspaceFolders = actions.onReorderWorkspaceFolders;
  const moveWorkspaceFolder = (vaultId: string, targetIndex: number) => {
    const ids = workspaceFolderSections.map((section) => section.id);
    const from = ids.indexOf(vaultId);
    if (from === -1 || targetIndex < 0 || targetIndex >= ids.length || targetIndex === from) return;
    ids.splice(from, 1);
    ids.splice(targetIndex, 0, vaultId);
    reorderWorkspaceFolders?.(ids);
  };
  const toggleRootSection = () => {
    setRootSectionExpanded((previous) => {
      const next = !previous;
      if (scopeStorageKey) writeRootSectionExpanded(scopeStorageKey, next);
      return next;
    });
  };
  const rootSelected = !selection.selectedNoteId
    && (selection.selectedFolderId === UNFILED_FOLDER_ID || selection.selectedFolderId === null);
  const selectedRowId = selection.selectedNoteId
      ? `note:${selection.selectedNoteId}`
      : selection.selectedFolderId && selection.selectedFolderId !== UNFILED_FOLDER_ID
        ? `folder:${selection.selectedFolderId}`
        : WORKSPACE_ROOT_FOCUS_ID;
  // The open note's folder is the selected folder too; only the note shows it, so one selection never
  // lights up two rows. Clicking another folder moves the highlight there.
  const selectedFolder = selection.selectedFolderId ? tree.nodesById.get(selection.selectedFolderId) : undefined;
  const openEntry = selection.selectedNoteId ? tree.allNotes.find(({ note }) => note.id === selection.selectedNoteId) : undefined;
  const openNoteFolderId = openEntry ? getNoteCurrentFolderId(openEntry) ?? UNFILED_FOLDER_ID : null;
  let highlightedRowId: string | null = null;
  if (openEntry && (!selection.selectedFolderId || selection.selectedFolderId === openNoteFolderId)) highlightedRowId = createNoteFocusId(openEntry.note.id);
  else if (selectedFolder) highlightedRowId = createFolderFocusId(selectedFolder.id);
  const { focusContext, treeItems, tabStopId, focusTreeItem, withTreeRow, selectedRows } = useFolderTreeKeyboardNavigation({
    treeId,
    selectedRowId,
    highlightedRowId,
    features: status.features,
    actions,
    collapsedFolderIds: layout.collapsedFolderIds,
    tree,
    treeRef,
    rootSectionExpanded,
    rootLabel,
    onRootSectionToggle: toggleRootSection,
    tagGrouping,
  });

  const getRowId = (element: Element) => (
    treeRef.current?.contains(element) ? getTreeTarget(element, tree, openSectionId)?.rowId ?? null : null
  );
  useImperativeHandle(selectionRef, () => ({
    getItems: (element) => (treeRef.current?.contains(element) ? selectedRows.getItems() : null),
    getItemsWith: (element) => selectedRows.getItemsWith(getRowId(element)),
  }));

  // Every click on a row comes here first: with Shift, Cmd or Ctrl it selects more rows, and the row itself never hears of it.
  const { platform } = useContext(ActionShortcutContext);
  const handleClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (!(event.target instanceof Element) || event.target.closest(ROW_CONTROLS)) return;
    const rowId = getRowId(event.target);
    const togglesRow = isMacPlatform(platform) ? event.metaKey : event.ctrlKey;
    if (!rowId || !(event.shiftKey || togglesRow)) {
      selectedRows.clear();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) selectedRows.selectTo(rowId, highlightedRowId);
    else selectedRows.toggle(rowId);
    focusTreeItem(rowId);
  };
  // A menu is for the rows selected with its row; a row that isn't selected has its own, and ends the selection.
  const handleContextMenuCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.target instanceof Element && !selectedRows.getItemsWith(getRowId(event.target))) selectedRows.clear();
  };

  // Keep the open note in view, so opening it from a tab, link or the palette shows where it lives.
  useEffect(() => {
    if (!selection.selectedNoteId) {
      return;
    }

    withTreeRow(`note:${selection.selectedNoteId}`, (row) => row.scrollIntoView?.({ block: 'nearest' }));
  }, [selection.selectedNoteId, withTreeRow]);

  useEffect(() => {
    if (treeFocusRequestId === 0) {
      return;
    }

    focusTreeItem(selectedRowId);
  }, [focusTreeItem, selectedRowId, treeFocusRequestId]);

  // A dragged note goes into a folder, and so do several items; a folder on its own also goes beside another.
  const dragsInto = Boolean(activeNoteId || draggedItems);
  const takesDrop = (folderId: string | null) => dragsInto && (draggedItems
    ? canDoWithTreeItems(status.features, draggedItems, 'move') && canMoveTreeItems(tree, draggedItems, folderId)
    : status.features.includes('moveNotes'));

  const showFolderDrop = (next: FolderDropIndicator | null) => {
    const current = folderDropRef.current;
    if (current?.row === next?.row && current?.placement === next?.placement) return;
    if (current) delete current.row.dataset.dropPlacement;
    if (next) next.row.dataset.dropPlacement = next.placement;
    folderDropRef.current = next;
  };

  const endPointerFolderDrag = () => {
    stopPointerTrackingRef.current?.();
    stopPointerTrackingRef.current = null;
    pointerYRef.current = null;
    showFolderDrop(null);
  };

  // Marks the folder row a pointer drag would drop on, and on which side.
  const handleDragMove = (event: DragMoveEvent) => {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    const pointerY = pointerYRef.current;
    if (parseWorkspaceFolderDragId(activeId) !== null) {
      setWorkspaceFolderDrop(getWorkspaceFolderDrop(activeId, overId, pointerY, event.over?.rect ?? null));
      return;
    }
    if (pointerY === null || dragsInto || !overId || overId === ROOT_FOLDER_DROP_ID) {
      showFolderDrop(null);
      return;
    }
    const row = treeRef.current?.querySelector<HTMLElement>(`[data-folder-tree-row-id="folder:${CSS.escape(overId)}"]`);
    const node = tree.nodesById.get(overId);
    if (!row || !node) {
      showFolderDrop(null);
      return;
    }
    const bounds = row.getBoundingClientRect();
    const placement = getFolderDropPlacement({
      pointerY,
      top: bounds.top,
      height: bounds.height,
      showsChildrenBelow: (node.children.length > 0 || node.notes.length > 0) && !layout.collapsedFolderIds.has(overId),
    });
    const valid = getPlacedFolderDrop({ items: visibleFolderItems, activeId, overId, placement });
    showFolderDrop(valid ? { overId, placement, row } : null);
  };

  const trackPointer = (event: DragStartEvent) => {
    const pointerStart = event.activatorEvent instanceof PointerEvent ? event.activatorEvent : null;
    if (!pointerStart) return false;
    pointerYRef.current = pointerStart.clientY;
    const track = (moveEvent: PointerEvent) => { pointerYRef.current = moveEvent.clientY; };
    document.addEventListener('pointermove', track, { passive: true });
    stopPointerTrackingRef.current = () => document.removeEventListener('pointermove', track);
    return true;
  };

  // Where a dragged section lands: above or below the section under the pointer, or for a keyboard
  // drag, on the side it came from.
  const getWorkspaceFolderDrop = (
    activeId: string,
    overId: string | null,
    pointerY: number | null,
    rect: { top: number; height: number } | null,
  ) => {
    if (!overId || overId === activeId) return null;
    const ids = workspaceFolderSections.map((section) => buildWorkspaceFolderDragId(section.id));
    const from = ids.indexOf(activeId);
    const to = ids.indexOf(overId);
    if (from === -1 || to === -1) return null;
    const placement: 'before' | 'after' = pointerY !== null && rect
      ? (pointerY < rect.top + rect.height / 2 ? 'before' : 'after')
      : (to < from ? 'before' : 'after');
    // Dropping right next to where it already is would not move it.
    if ((placement === 'after' && to === from - 1) || (placement === 'before' && to === from + 1)) return null;
    return { overId, placement };
  };

  const handleDragStart = (event: DragStartEvent) => {
    const activeId = String(event.active.id);
    const workspaceFolderId = parseWorkspaceFolderDragId(activeId);
    if (workspaceFolderId !== null) {
      setActiveWorkspaceFolderId(workspaceFolderId);
      trackPointer(event);
      return;
    }
    const noteId = parseNoteDragId(activeId);
    const rowId = noteId ? createNoteFocusId(noteId) : createFolderFocusId(activeId);
    const items = selectedRows.getItemsWith(rowId);
    if (!items) selectedRows.clear();
    setDraggedItems(items);
    if (status.features.includes('files') && event.activatorEvent instanceof PointerEvent) {
      stopFileDragRef.current = actions.onRowsDrag(items ?? getTreeItems(tree, new Set([rowId])));
    }
    if (noteId) {
      setActiveNoteId(noteId);
      setActiveFolderId(null);
      const pointerStart = event.activatorEvent instanceof PointerEvent ? event.activatorEvent : null;
      if (noteDrop && pointerStart) {
        notePointerRef.current = { x: pointerStart.clientX, y: pointerStart.clientY };
        const track = (moveEvent: PointerEvent) => {
          notePointerRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };
          noteDrop.preview(notePointerRef.current);
        };
        document.addEventListener('pointermove', track, { passive: true });
        stopNotePointerRef.current = () => document.removeEventListener('pointermove', track);
      }
      return;
    }

    setActiveFolderId(activeId);
    setActiveNoteId(null);
    setKeyboardFolderDrag(!trackPointer(event) && !items);
  };

  const endFileDrag = () => {
    stopFileDragRef.current?.();
    stopFileDragRef.current = null;
  };

  const endNotePointerDrag = () => {
    stopNotePointerRef.current?.();
    stopNotePointerRef.current = null;
    const point = notePointerRef.current;
    notePointerRef.current = null;
    return point;
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    endFileDrag();
    const notePoint = endNotePointerDrag();
    const droppedNoteId = parseNoteDragId(activeId);
    if (droppedNoteId && notePoint && noteDrop) {
      const entry = tree.allNotes.find((candidate) => candidate.note.id === droppedNoteId);
      if (entry && noteDrop.drop(notePoint, entry.note)) {
        setActiveNoteId(null);
        setDraggedItems(null);
        return;
      }
    }
    let overId = event.over ? String(event.over.id) : null;
    // What goes into a folder and is dropped in the tree but on no row or folder (the blank space below it, or beside
    // top-level rows) moves to the top level, as TreeRootDropHighlight shows while dragging.
    if (dragsInto && !overId && isNoteDropOnTreeRoot(event, treeRef.current)) overId = ROOT_FOLDER_DROP_ID;
    const pointerFolderDrop = pointerYRef.current === null ? undefined : folderDropRef.current;
    const sectionDrop = parseWorkspaceFolderDragId(activeId) !== null
      ? getWorkspaceFolderDrop(activeId, overId, pointerYRef.current, event.over?.rect ?? null)
      : null;
    endPointerFolderDrag();
    setActiveFolderId(null);
    setActiveNoteId(null);
    setDraggedItems(null);
    setActiveWorkspaceFolderId(null);
    setWorkspaceFolderDrop(null);

    const movedWorkspaceFolderId = parseWorkspaceFolderDragId(activeId);
    if (movedWorkspaceFolderId !== null) {
      if (!sectionDrop) return;
      const ids = workspaceFolderSections.map((section) => section.id);
      const overIndex = ids.indexOf(parseWorkspaceFolderDragId(sectionDrop.overId) ?? '');
      const fromIndex = ids.indexOf(movedWorkspaceFolderId);
      if (overIndex === -1 || fromIndex === -1) return;
      // The index the section ends up at once it has left its old place.
      const insertAt = overIndex + (sectionDrop.placement === 'after' ? 1 : 0);
      moveWorkspaceFolder(movedWorkspaceFolderId, insertAt > fromIndex ? insertAt - 1 : insertAt);
      return;
    }

    if (draggedItems) {
      const folderId = overId ? getDropFolderId(tree, overId) : undefined;
      if (folderId !== undefined && takesDrop(folderId)) actions.onMoveItems(draggedItems, folderId);
      return;
    }

    const noteOperation = buildNoteDropOperation({ tree, activeId, overId });
    if (noteOperation) {
      if (!status.isMovingNote && status.features.includes('moveNotes')) {
        actions.onNoteMove(noteOperation);
      }
      return;
    }

    if (!overId || activeId === overId || status.isMovingFolder) {
      return;
    }

    // A pointer drop on a folder row goes where its mark showed: before, after or inside. With
    // no mark (an invalid target) nothing moves. The workspace row and keyboard drags project the
    // drop from the drag itself.
    const placed = pointerFolderDrop !== undefined && overId !== ROOT_FOLDER_DROP_ID;
    if (placed && pointerFolderDrop?.overId !== overId) {
      return;
    }
    const placement = placed ? pointerFolderDrop?.placement : undefined;
    const projection = placement
      ? getPlacedFolderDrop({ items: visibleFolderItems, activeId, overId, placement })
      : getProjectedFolderDrop({
        items: visibleFolderItems,
        activeId,
        overId,
        dragOffsetX: event.delta.x,
      });
    if (!projection) {
      return;
    }

    const operation = buildFolderDropOperation({
      tree,
      visibleItems: visibleFolderItems,
      activeId,
      overId,
      projection,
      placement,
    });
    if (operation) {
      actions.onFolderDrop(operation);
    }
  };

  const handleDragCancel = () => {
    endFileDrag();
    if (endNotePointerDrag()) noteDrop?.preview(null);
    endPointerFolderDrag();
    setActiveFolderId(null);
    setActiveNoteId(null);
    setDraggedItems(null);
    setActiveWorkspaceFolderId(null);
    setWorkspaceFolderDrop(null);
  };

  // The contents of a folder that is dragged on its own fold away while it moves.
  const rows = useMemo(() => {
    const items = treeItems.filter((item) => item.id !== WORKSPACE_ROOT_FOCUS_ID);
    const dragged = activeFolderId && !draggedItems ? items.findIndex((item) => item.folderId === activeFolderId) : -1;
    if (dragged < 0) return items;
    const next = items.findIndex((item, index) => index > dragged && item.depth <= items[dragged].depth);
    return [...items.slice(0, dragged + 1), ...(next < 0 ? [] : items.slice(next))];
  }, [activeFolderId, draggedItems, treeItems]);
  let draggedRowId: string | null = null;
  if (activeNoteId) draggedRowId = createNoteFocusId(activeNoteId);
  else if (activeFolderId) draggedRowId = createFolderFocusId(activeFolderId);
  const treeRows = (
    <VirtualTreeRows
      rows={rows}
      scroller={scroller}
      // The tab stop, so Tab always reaches the tree; the open note, so it can be scrolled to; and
      // what is being dragged, so the drag survives scrolling it out of view.
      keptIds={[
        tabStopId,
        selectedRowId,
        draggedRowId,
      ]}
      renderRow={(item) => (
        <FolderTreeRow
          item={item}
          actions={actions}
          selection={selection}
          status={status}
          collapsedFolderIds={layout.collapsedFolderIds}
          tagGrouping={tagGrouping}
          selected={selectedRows.rowIds.size > 0 ? selectedRows.rowIds.has(item.id) : item.id === highlightedRowId}
          dragged={draggedItems ? selectedRows.rowIds.has(item.id) : item.id === draggedRowId}
          dragsInto={dragsInto}
          takesDrop={item.folderId !== undefined && takesDrop(item.folderId)}
          selectedFolderForNoteMove={selectedFolderForNoteMove}
          onNoteMoveToSelectedFolder={(entry) => moveNoteToSelectedFolder(entry, selectedFolderForNoteMove, actions.onNoteMove)}
        />
      )}
    >
      <DropFolderHighlight rows={rows} tree={tree} takesDrop={takesDrop} />
      {fileDropFolder !== undefined ? <FolderDropHighlight rows={rows} folderId={fileDropFolder} testId="file-drop-highlight" /> : null}
    </VirtualTreeRows>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={treeCollisionDetection}
      autoScroll={autoScroll}
      onDragStart={handleDragStart}
      onDragMove={handleDragMove}
      // The last move can enter a new row before dnd-kit updates event.over.
      onDragOver={handleDragMove}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={sortableFolderIds}
        strategy={keyboardFolderDrag ? verticalListSortingStrategy : POINTER_FOLDER_SORTING}
      >
        <div
          ref={treeRef}
          className="relative grid min-w-0 gap-0.5"
          data-testid="folder-navigator-tree"
          role="tree"
          aria-label="Folders and notes"
          aria-multiselectable="true"
          onClickCapture={handleClickCapture}
          onContextMenuCapture={handleContextMenuCapture}
        >
          <TreeRootDropHighlight treeRef={treeRef} enabled={takesDrop(null)} />
          <FolderTreeFocusContext.Provider value={focusContext}>
            <WorkspaceRootTreeRow
              scope={scope}
              label={rootLabel}
              selected={rootSelected && selectedRows.rowIds.size === 0}
              sectionExpanded={rootSectionExpanded}
              dragActive={dragsInto ? takesDrop(null) : Boolean(activeFolderId)}
              onSelectTopLevel={() => actions.onFolderSelect(UNFILED_FOLDER_ID)}
              onSectionToggle={toggleRootSection}
              onToggleAll={actions.onExpandAllFolders && actions.onCollapseAllFolders ? toggleAll : undefined}
              allExpanded={allExpanded}
              onCreateFolder={() => actions.onCreateFolderInside(null)}
              onCreateNote={() => actions.onCreateNoteInside(null)}
              canCreate={status.canCreate && !status.isCreating}
              onCreateFromTemplate={actions.onCreateFromTemplate}
              onImportMarkdown={actions.onImportMarkdown}
              // Sort and filters describe how this workspace's notes are listed, so they live on
              // its row. Changing one lists the notes flat, under a header that carries them on.
              viewOptions={({ tabIndex }) => (
                <TreeViewOptions tabIndex={tabIndex} />
              )}
            />
            <ul
                id={workspaceChildrenGroupId}
                role="group"
                hidden={!rootSectionExpanded}
                // sidebar-pinned-rows: masked out under the pinned root row with translucency on (styles.css).
                className={cn('sidebar-pinned-rows relative m-0 mt-0.5 grid min-w-0 list-none gap-0.5 p-0', showWorkspaceFolders && TREE_CHILDREN_INDENT_CLASS)}
              >
                {showWorkspaceFolders ? (
                  workspaceFolderSections.map((section, index) => (
                    <WorkspaceFolderSection
                      key={section.id}
                      id={section.id}
                      label={section.label}
                      path={section.path}
                      active={section.active}
                      expanded={!collapsedWorkspaceFolderIds.has(section.id)}
                      dropPlacement={workspaceFolderDrop?.overId === buildWorkspaceFolderDragId(section.id)
                        ? workspaceFolderDrop.placement
                        : null}
                      canMoveUp={index > 0}
                      canMoveDown={index < workspaceFolderSections.length - 1}
                      onOpen={() => {
                        if (section.active) toggleWorkspaceFolder(section.id);
                        else actions.onOpenWorkspaceFolder?.(section.id, []);
                      }}
                      onToggle={() => toggleWorkspaceFolder(section.id)}
                      onCreateNote={() => section.active ? actions.onCreateNoteInside(null) : actions.onWorkspaceFolderAction?.(section.id, [], 'create-note')}
                      onCreateFolder={() => section.active ? actions.onCreateFolderInside(null) : actions.onWorkspaceFolderAction?.(section.id, [], 'create-folder')}
                      dragging={activeWorkspaceFolderId === section.id}
                      onMove={reorderWorkspaceFolders
                        ? (direction) => moveWorkspaceFolder(section.id, index + direction)
                        : undefined}
                    >
                      {section.active ? treeRows : (
                        <WorkspaceFolderPreview
                          expandCommand={expandCommand}
                          expandedStorageKey={section.vaultId
                            ? `${FOLDER_EXPANDED_PREFIX}${getScopeStorageKey({ type: 'local', label: section.label, vaultId: section.vaultId })}`
                            : null}
                          error={section.error}
                          folderLabel={section.label}
                          isLoading={section.isLoading}
                          onOpenFolder={(_folderId, folderIds) => actions.onOpenWorkspaceFolder?.(section.id, folderIds)}
                          onFolderAction={(folderIds, action, name) => actions.onWorkspaceFolderAction?.(section.id, folderIds, action, name)}
                          onOpenNote={(note) => actions.onOpenWorkspaceNote?.(section.id, note)}
                          tree={section.tree}
                          scroller={scroller}
                        />
                      )}
                    </WorkspaceFolderSection>
                  ))
                ) : treeRows}
              </ul>
            <TreeBlankArea
              onSelect={() => actions.onFolderSelect(UNFILED_FOLDER_ID)}
              onCreateFolder={() => actions.onCreateFolderInside(null)}
              onCreateNote={() => actions.onCreateNoteInside(null)}
            />
          </FolderTreeFocusContext.Provider>
        </div>
      </SortableContext>
      {/* The preview never takes the pointer, and disappears on drop instead of sliding back to
          where the drag started: the row is already in its new place. It renders on the body: the
          sidebar is a size container, which would clip it at its edge as a note is dragged onto the
          panes. */}
      {createPortal(
        <DragOverlay className="pointer-events-none" modifiers={PREVIEW_MODIFIERS} dropAnimation={null}>
          {activeNote ? (
            <NoteDragOverlay entry={activeNote} />
          ) : (
            <FolderDragOverlay node={activeFolderId ? tree.nodesById.get(activeFolderId) ?? null : null} />
          )}
          {draggedItems ? <DragCount count={countTreeItems(draggedItems)} /> : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

function moveNoteToSelectedFolder(
  entry: FolderTreeNote,
  selectedFolderForNoteMove: FolderTreeNode | null,
  onNoteMove: (operation: NoteDropOperation) => void,
) {
  if (!selectedFolderForNoteMove) {
    return;
  }

  const targetFolderId = selectedFolderForNoteMove.id === UNFILED_FOLDER_ID ? null : selectedFolderForNoteMove.id;
  onNoteMove({
    note: entry,
    targetFolderId,
    changed: getNoteCurrentFolderId(entry) !== targetFolderId,
  });
}
