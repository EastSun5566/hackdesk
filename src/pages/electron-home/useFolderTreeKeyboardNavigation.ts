import { ActionShortcutContext } from './ActionShortcutContext';
import { matchesCharacterShortcut } from './workbench-keyboard-context';
import { useContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

import type { ProviderFeature } from '@/core/providers/features';
import type { NoteSummary } from '@/lib/electron-api';
import type { FolderTree } from '@/lib/hackmd-folders';
import { UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';
import type { TagGroup as FolderTreeTagGroup } from '@/lib/electron-tag-groups';

import { createFolderTreeFocusStore } from './FolderTreeFocusContext';
import { canDoWithTreeItems, type TreeItems } from './tree-items';
import { useSelectedRows } from './useSelectedRows';

import {
  buildFolderNavigatorFocusItems,
  createFolderFocusId,
  findTypeaheadMatch,
  getKeyboardFocusRowId,
  getParentFocusId,
  normalizeCreateNoteFolderId,
  shouldIgnoreFolderTreeKeydown,
  WORKSPACE_ROOT_FOCUS_ID,
} from './folder-tree-focus';

export type FolderTreeKeyboardActions = {
  onCreateNoteInside: (folderId: string | null) => void;
  onDeleteFolder: (folderId: string) => void;
  onDeleteItems: (items: TreeItems) => void;
  onDeleteNote: (note: NoteSummary) => void;
  onFolderSelect: (folderId: string | null) => void;
  onFolderToggle: (folderId: string) => void;
  onNoteSelect: (note: NoteSummary) => void;
  onOpenNote: (note: NoteSummary) => void;
  onRenameFolder: (folderId: string) => void;
};

/** What the tree's keyboard knows about first-tag grouping of its root notes. */
export type FolderTreeKeyboardTagGrouping = {
  collapsed: Set<string>;
  groups: FolderTreeTagGroup[];
  onToggle: (tag: string) => void;
} | null;

export type UseFolderTreeKeyboardNavigationOptions = {
  /** What the open workspace has: keys for anything else do nothing. */
  features: readonly ProviderFeature[];
  treeId: string;
  selectedRowId: string | null;
  /** The one row that shows as selected; null when that is the top level, or a note the selected folder doesn't have. */
  highlightedRowId: string | null;
  actions: FolderTreeKeyboardActions;
  collapsedFolderIds: Set<string>;
  tree: FolderTree;
  treeRef: RefObject<HTMLDivElement | null>;
  rootSectionExpanded: boolean;
  rootLabel: string;
  onRootSectionToggle?: () => void;
  /** Active when root notes group by first tag; absent keeps them flat. */
  tagGrouping?: FolderTreeKeyboardTagGrouping;
};

export function useFolderTreeKeyboardNavigation({
  features,
  treeId,
  selectedRowId,
  highlightedRowId,
  actions,
  collapsedFolderIds,
  tree,
  treeRef,
  rootSectionExpanded,
  rootLabel,
  onRootSectionToggle,
  tagGrouping = null,
}: UseFolderTreeKeyboardNavigationOptions) {
  const typeaheadBufferRef = useRef('');
  const typeaheadResetTimerRef = useRef<number | null>(null);
  // The caller's object is already stable across renders; keeping this derivation stable too lets
  // the focus-item memos below skip rebuilds while the sidebar resizes.
  const groupingOption = useMemo(
    () => tagGrouping ? { collapsed: tagGrouping.collapsed, groups: tagGrouping.groups } : null,
    [tagGrouping],
  );
  // The workspace row and every row in an open folder, which is what the tree draws. Collapsing the
  // workspace row hides the others; the keyboard then skips them.
  const treeItems = useMemo(
    () => buildFolderNavigatorFocusItems({ tree, collapsedFolderIds, rootLabel, grouping: groupingOption }),
    [collapsedFolderIds, groupingOption, rootLabel, tree],
  );
  const focusItems = useMemo(
    () => rootSectionExpanded ? treeItems : treeItems.slice(0, 1),
    [rootSectionExpanded, treeItems],
  );
  const selectedRows = useSelectedRows({ tree, items: focusItems, highlightedId: highlightedRowId });
  const [focusedId, setFocusedId] = useState(selectedRowId);
  // The tree's tab stop follows the selection: opening a note elsewhere (a tab, the palette) makes
  // its row the place Tab and Cmd+Shift+E land, not wherever focus last was in the tree.
  const [previousSelectedRowId, setPreviousSelectedRowId] = useState(selectedRowId);
  if (previousSelectedRowId !== selectedRowId) {
    setPreviousSelectedRowId(selectedRowId);
    if (selectedRowId) setFocusedId(selectedRowId);
  }
  const itemsById = useMemo(() => new Map(treeItems.map(item => [item.id, item])), [treeItems]);
  const reachableIds = useMemo(() => new Set(focusItems.map(item => item.id)), [focusItems]);
  const previousItemsRef = useRef(focusItems);
  const lastFocusedElementRef = useRef<HTMLElement | null>(null);
  const effectiveFocusedId = focusedId && reachableIds.has(focusedId)
    ? focusedId
    : selectedRowId && reachableIds.has(selectedRowId) ? selectedRowId : focusItems[0]?.id ?? null;

  useEffect(() => () => {
    if (typeaheadResetTimerRef.current !== null) {
      window.clearTimeout(typeaheadResetTimerRef.current);
    }
  }, []);

  // Read when a row is asked for, so focusTreeItem stays the same function as the tree changes.
  const latestRef = useRef({ reachableIds, tabStopId: effectiveFocusedId });
  useLayoutEffect(() => {
    latestRef.current = { reachableIds, tabStopId: effectiveFocusedId };
  }, [effectiveFocusedId, reachableIds]);
  const rowFrameRef = useRef(0);
  useEffect(() => () => window.cancelAnimationFrame(rowFrameRef.current), []);
  /**
   * Calls `withRow` with a row, now or within a few frames: a row out of view is built once it is the
   * tab stop or the selection, and one in a closed folder once the folder opens. A later call replaces a waiting one.
   */
  const withTreeRow = useCallback((itemId: string, withRow: (row: HTMLElement) => void) => {
    window.cancelAnimationFrame(rowFrameRef.current);
    let frames = 0;
    const find = () => {
      const row = Array.from(treeRef.current?.querySelectorAll<HTMLElement>('[data-folder-tree-row-id]') ?? [])
        .find((candidate) => candidate.dataset.folderTreeRowId === itemId);
      if (row) withRow(row);
      else if (++frames < 10) rowFrameRef.current = window.requestAnimationFrame(find);
    };
    find();
  }, [treeRef]);

  /** Focuses a row, wherever it is in the tree; the tab stop if a closed folder hides it. */
  const focusTreeItem = useCallback((itemId: string) => {
    const { reachableIds: ids, tabStopId } = latestRef.current;
    const targetId = ids.has(itemId) ? itemId : tabStopId ?? WORKSPACE_ROOT_FOCUS_ID;
    setFocusedId(targetId);
    withTreeRow(targetId, (row) => {
      const target = row.querySelector<HTMLElement>('[data-folder-tree-primary="true"]')
        ?? row.querySelector<HTMLElement>('button:not([disabled])');

      target?.focus();
      // The workspace row is pinned, so it is in view wherever the tree is scrolled: show the tree's top instead.
      if (targetId === WORKSPACE_ROOT_FOCUS_ID) treeRef.current?.scrollIntoView?.({ block: 'start' });
      else target?.scrollIntoView?.({ block: 'nearest' });
    });
  }, [treeRef, withTreeRow]);

  useLayoutEffect(() => {
    const previousItems = previousItemsRef.current;
    previousItemsRef.current = focusItems;
    if (!focusedId || reachableIds.has(focusedId)) return;

    const oldIndex = previousItems.findIndex(item => item.id === focusedId);
    const previousItemsById = new Map(previousItems.map(item => [item.id, item]));
    let parentId: string | null | undefined = previousItems[oldIndex]?.parentFolderId;
    let nextId: string | undefined;
    while (parentId) {
      const parent = getParentFocusId(parentId);
      if (reachableIds.has(parent)) {
        nextId = parent;
        break;
      }
      parentId = previousItemsById.get(parent)?.parentFolderId;
    }
    nextId ??= focusItems[Math.max(0, Math.min(oldIndex, focusItems.length - 1))]?.id;
    setFocusedId(nextId ?? null);
    // Recover only a removed or hidden tree control's focus (a collapsed root keeps its rows mounted
    // but hidden), never steal it from a dialog or editor.
    const lastElement = lastFocusedElementRef.current;
    const lastGone = lastElement && (!lastElement.isConnected || Boolean(lastElement.closest('[hidden]')));
    if (nextId && lastGone && (document.activeElement === document.body || document.activeElement === lastElement)) {
      focusTreeItem(nextId);
    }
  }, [focusItems, focusedId, focusTreeItem, reachableIds]);

  const onFocus = useCallback((id: string) => {
    setFocusedId(id);
    lastFocusedElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);
  // Rows read focus through a store (see FolderTreeFocusContext), so the context value stays the
  // same and only rows whose slice changed re-render.
  const [focusStore] = useState(() => createFolderTreeFocusStore({ focusedId: effectiveFocusedId, items: itemsById }));
  focusStore.setState({ focusedId: effectiveFocusedId, items: itemsById });
  useLayoutEffect(() => focusStore.notify());
  const focusContext = useMemo(() => ({ treeId, store: focusStore, onFocus }), [treeId, focusStore, onFocus]);

  const focusItemAtIndex = useCallback((index: number) => {
    const item = focusItems[Math.max(0, Math.min(index, focusItems.length - 1))];
    if (item) {
      focusTreeItem(item.id);
    }
  }, [focusItems, focusTreeItem]);

  const resetTypeaheadTimer = useCallback(() => {
    if (typeaheadResetTimerRef.current !== null) {
      window.clearTimeout(typeaheadResetTimerRef.current);
    }

    typeaheadResetTimerRef.current = window.setTimeout(() => {
      typeaheadBufferRef.current = '';
      typeaheadResetTimerRef.current = null;
    }, 700);
  }, []);

  const runTypeahead = useCallback((key: string, currentIndex: number) => {
    const nextBuffer = `${typeaheadBufferRef.current}${key}`.toLocaleLowerCase();
    const singleKeyBuffer = key.toLocaleLowerCase();
    const match = findTypeaheadMatch(focusItems, nextBuffer, currentIndex)
      ?? (nextBuffer === singleKeyBuffer ? null : findTypeaheadMatch(focusItems, singleKeyBuffer, currentIndex));

    if (!match) {
      typeaheadBufferRef.current = singleKeyBuffer;
      resetTypeaheadTimer();
      return;
    }

    typeaheadBufferRef.current = match.label.toLocaleLowerCase().startsWith(nextBuffer)
      ? nextBuffer
      : singleKeyBuffer;
    resetTypeaheadTimer();
    focusTreeItem(match.id);
  }, [focusItems, focusTreeItem, resetTypeaheadTimer]);

  const shortcutContext = useContext(ActionShortcutContext);
  const handleTreeKeyDown = useCallback((event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>) => {
    const isComposing = 'nativeEvent' in event ? event.nativeEvent.isComposing : event.isComposing;
    if (event.defaultPrevented || isComposing || shouldIgnoreFolderTreeKeydown(event.target) || focusItems.length === 0) {
      return;
    }

    const nativeEvent = 'nativeEvent' in event ? event.nativeEvent : event;
    if (matchesCharacterShortcut(nativeEvent, shortcutContext.shortcuts, shortcutContext.platform, shortcutContext.characterShortcutsEnabled)) return;

    const isPlainKey = !event.metaKey && !event.altKey && !event.shiftKey;
    const isPrimaryModifier = event.metaKey || event.ctrlKey;
    const isCtrlNext = event.ctrlKey && isPlainKey && event.key.toLowerCase() === 'n';
    const isCtrlPrevious = event.ctrlKey && isPlainKey && event.key.toLowerCase() === 'p';
    const currentRowId = getKeyboardFocusRowId(event.target);
    const currentIndex = currentRowId ? focusItems.findIndex((item) => item.id === currentRowId) : -1;
    const currentItem = currentIndex >= 0 ? focusItems[currentIndex] : null;

    if (event.shiftKey && !isPrimaryModifier && !event.altKey) {
      const extendedTo = selectedRows.extend(event.key, currentRowId);
      if (extendedTo !== undefined) {
        event.preventDefault();
        if (extendedTo) focusTreeItem(extendedTo);
        return;
      }
    }

    if (isPrimaryModifier && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectedRows.selectAll();
      return;
    }

    if (event.key === 'Escape' && selectedRows.rowIds.size > 0) {
      event.preventDefault();
      selectedRows.clear();
      return;
    }

    // Moving on without Shift goes back to one row.
    if (isCtrlNext || isCtrlPrevious || (isPlainKey && !event.ctrlKey && (event.key.length === 1 || /^(Arrow|Home|End|Enter)/.test(event.key)))) {
      selectedRows.clear();
    }

    if (isPrimaryModifier && event.shiftKey && event.key.toLowerCase() === 'n' && currentItem) {
      event.preventDefault();
      if (!features.includes('newNotes')) return;
      if (currentItem.kind === 'folder') {
        actions.onCreateNoteInside(normalizeCreateNoteFolderId(currentItem.folderId ?? null));
        return;
      }

      if (currentItem.kind === 'note') {
        actions.onCreateNoteInside(normalizeCreateNoteFolderId(currentItem.parentFolderId));
      }
      return;
    }

    if (isPrimaryModifier && event.key === 'Enter' && currentItem?.kind === 'note' && currentItem.note) {
      event.preventDefault();
      actions.onOpenNote(currentItem.note.note);
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key === 'F2' && currentItem?.kind === 'folder') {
      event.preventDefault();
      if (currentItem.folderId && currentItem.folderId !== UNFILED_FOLDER_ID && features.includes('renameFolders')) {
        actions.onRenameFolder(currentItem.folderId);
      }
      return;
    }

    if (isPrimaryModifier && event.key === 'Backspace' && currentItem) {
      event.preventDefault();
      const selectedItems = selectedRows.getItems();
      if (selectedItems) {
        if (canDoWithTreeItems(features, selectedItems, 'delete')) actions.onDeleteItems(selectedItems);
        return;
      }

      if (currentItem.kind === 'folder' && currentItem.folderId && currentItem.folderId !== UNFILED_FOLDER_ID) {
        if (features.includes('deleteFolders')) actions.onDeleteFolder(currentItem.folderId);
        return;
      }

      if (currentItem.kind === 'note' && currentItem.note && features.includes('deleteNotes')) {
        actions.onDeleteNote(currentItem.note.note);
      }
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && (event.key === 'Backspace' || event.key === 'Delete')) {
      event.preventDefault();
      return;
    }

    if (
      !event.ctrlKey
      && !event.metaKey
      && !event.altKey
      && event.key.length === 1
      && /^[\p{L}\p{N}]$/u.test(event.key)
      && currentItem
    ) {
      event.preventDefault();
      runTypeahead(event.key, currentIndex);
      return;
    }

    if ((!event.ctrlKey && isPlainKey && event.key === 'ArrowDown') || isCtrlNext) {
      event.preventDefault();
      focusItemAtIndex(currentIndex >= 0 ? currentIndex + 1 : 0);
      return;
    }

    if ((!event.ctrlKey && isPlainKey && event.key === 'ArrowUp') || isCtrlPrevious) {
      event.preventDefault();
      focusItemAtIndex(currentIndex >= 0 ? currentIndex - 1 : focusItems.length - 1);
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'Home') {
      event.preventDefault();
      focusItemAtIndex(0);
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'End') {
      event.preventDefault();
      focusItemAtIndex(focusItems.length - 1);
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'ArrowRight' && currentItem?.kind === 'root') {
      event.preventDefault();
      if (!rootSectionExpanded) {
        onRootSectionToggle?.();
        return;
      }

      const nextItem = focusItems.find((item) => item.id !== WORKSPACE_ROOT_FOCUS_ID);
      if (nextItem) {
        focusTreeItem(nextItem.id);
      }
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'ArrowRight' && currentItem?.kind === 'tag-group') {
      event.preventDefault();
      if (tagGrouping && currentItem.group && currentItem.hasChildren && tagGrouping.collapsed.has(currentItem.group.tag)) {
        tagGrouping.onToggle(currentItem.group.tag);
        return;
      }

      const nextItem = focusItems.find((item) => item.parentFolderId === currentItem.id);
      if (nextItem) {
        focusTreeItem(nextItem.id);
      }
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'ArrowRight' && currentItem?.kind === 'folder') {
      event.preventDefault();
      if (currentItem.folderId && currentItem.folderId !== UNFILED_FOLDER_ID && currentItem.hasChildren && collapsedFolderIds.has(currentItem.folderId)) {
        actions.onFolderToggle(currentItem.folderId);
        return;
      }

      const nextItem = focusItems.find(item => item.parentFolderId === currentItem.folderId);
      if (nextItem) {
        focusTreeItem(nextItem.id);
      }
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'ArrowLeft' && currentItem?.kind === 'root') {
      event.preventDefault();
      if (rootSectionExpanded) {
        onRootSectionToggle?.();
      }
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'ArrowLeft' && currentItem?.kind === 'tag-group') {
      event.preventDefault();
      if (tagGrouping && currentItem.group && !tagGrouping.collapsed.has(currentItem.group.tag)) {
        tagGrouping.onToggle(currentItem.group.tag);
        return;
      }

      if (currentItem.depth === 1) {
        focusTreeItem(WORKSPACE_ROOT_FOCUS_ID);
      }
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'ArrowLeft' && currentItem) {
      event.preventDefault();
      if (currentItem.kind === 'folder' && currentItem.folderId && currentItem.folderId !== UNFILED_FOLDER_ID && currentItem.hasChildren && !collapsedFolderIds.has(currentItem.folderId)) {
        actions.onFolderToggle(currentItem.folderId);
        return;
      }

      if (currentItem.parentFolderId) {
        focusTreeItem(getParentFocusId(currentItem.parentFolderId));
        return;
      }

      if (currentItem.depth === 1) {
        focusTreeItem(WORKSPACE_ROOT_FOCUS_ID);
      }
      return;
    }

    if (!event.ctrlKey && isPlainKey && event.key === 'Enter' && currentItem) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const primaryAction = target?.dataset.folderTreePrimary === 'true'
        || currentItem.id === createFolderFocusId(UNFILED_FOLDER_ID);

      if (!primaryAction) {
        return;
      }

      event.preventDefault();
      if (currentItem.kind === 'root') {
        actions.onFolderSelect(UNFILED_FOLDER_ID);
        return;
      }

      if (currentItem.kind === 'folder' && currentItem.folderId) {
        actions.onFolderSelect(currentItem.folderId);
        return;
      }

      // A tag group can't be selected; Enter toggles it, like pressing the chevron.
      if (currentItem.kind === 'tag-group' && currentItem.group && tagGrouping) {
        tagGrouping.onToggle(currentItem.group.tag);
        return;
      }

      if (currentItem.kind === 'note' && currentItem.note) {
        actions.onNoteSelect(currentItem.note.note);
        return;
      }

    }
  }, [
    features,
    shortcutContext,
    actions,
    collapsedFolderIds,
    focusItemAtIndex,
    focusItems,
    focusTreeItem,
    onRootSectionToggle,
    rootSectionExpanded,
    runTypeahead,
    selectedRows,
    tagGrouping,
  ]);

  useEffect(() => {
    const treeElement = treeRef.current;
    if (!treeElement) {
      return undefined;
    }

    const handleNativeKeyDown = (event: KeyboardEvent) => {
      handleTreeKeyDown(event);
    };

    treeElement.addEventListener('keydown', handleNativeKeyDown);
    const handleFocusIn = (event: FocusEvent) => {
      const id = getKeyboardFocusRowId(event.target);
      if (id) onFocus(id);
    };
    treeElement.addEventListener('focusin', handleFocusIn);

    return () => {
      treeElement.removeEventListener('keydown', handleNativeKeyDown);
      treeElement.removeEventListener('focusin', handleFocusIn);
    };
  }, [handleTreeKeyDown, onFocus, treeRef]);

  return { focusContext, treeItems, tabStopId: effectiveFocusedId, focusTreeItem, withTreeRow, selectedRows };
}
