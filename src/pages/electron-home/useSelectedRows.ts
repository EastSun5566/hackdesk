import { useCallback, useMemo, useState } from 'react';

import type { FolderTree } from '@/lib/hackmd-folders';

import type { TreeFocusItem } from './folder-tree-focus';
import { countTreeItems, getTreeItems, type TreeItems } from './tree-items';

type Selection = {
  rowIds: ReadonlySet<string>;
  /** Where Shift selects from. */
  anchorId: string | null;
  /** What was open when these were selected. */
  highlightedId: string | null;
};

const NONE: Selection = { rowIds: new Set(), anchorId: null, highlightedId: null };

/** Which way Shift with a key takes the end of the selection, and whether all the way. */
const SHIFT_KEYS: Record<string, { back: boolean; far: boolean }> = {
  ArrowUp: { back: true, far: false },
  ArrowDown: { back: false, far: false },
  Home: { back: true, far: true },
  End: { back: false, far: true },
};

const isSelectable = ({ kind }: TreeFocusItem) => kind === 'note' || kind === 'folder';

/**
 * The rows selected with Shift, Cmd or Ctrl, to do one thing with all of them. Empty while there are none: the tree then
 * highlights the open note or folder, `highlightedId`, and that is where selecting more starts.
 */
export function useSelectedRows({ tree, items, highlightedId }: {
  tree: FolderTree;
  /** The rows in open folders, in order. */
  items: TreeFocusItem[];
  highlightedId: string | null;
}) {
  const [selection, setSelection] = useState(NONE);
  const { rowIds } = selection;
  const selectable = useMemo(() => items.filter(isSelectable).map(({ id }) => id), [items]);
  // The selection ends when a note or folder is opened, from here or elsewhere, and when one of its rows is gone or in
  // a closed folder: what is done with it is never for a row that can't be seen, or for only some of what was selected.
  const showsAll = useMemo(() => {
    if (rowIds.size === 0) return true;
    const visible = new Set(selectable);
    return [...rowIds].every((id) => visible.has(id));
  }, [rowIds, selectable]);
  if (rowIds.size > 0 && (selection.highlightedId !== highlightedId || !showsAll)) setSelection(NONE);

  const clear = useCallback(() => setSelection(NONE), []);

  const toggle = (rowId: string) => {
    const next = new Set(rowIds.size > 0 ? rowIds : selectable.filter((id) => id === highlightedId));
    if (!next.delete(rowId)) next.add(rowId);
    setSelection({ rowIds: next, anchorId: rowId, highlightedId });
  };

  /** Selects the rows from where the selection started to this one. It starts at `startId` when nothing is selected. */
  const selectTo = (rowId: string, startId: string | null) => {
    const anchorId = [rowIds.size > 0 ? selection.anchorId : null, startId].find((id) => id !== null && selectable.includes(id)) ?? rowId;
    const [from, to] = [selectable.indexOf(anchorId), selectable.indexOf(rowId)].sort((left, right) => left - right);
    setSelection({ rowIds: new Set(selectable.slice(from, to + 1)), anchorId, highlightedId });
  };

  /** Extends the selection from the focused row, if Shift with this key does that. Returns the row to focus next. */
  const extend = (key: string, focusedId: string | null) => {
    const way = SHIFT_KEYS[key];
    if (!way) return undefined;
    const at = items.findIndex(({ id }) => id === focusedId);
    const ahead = (way.back ? items.slice(0, Math.max(at, 0)).reverse() : items.slice(at + 1)).filter(isSelectable);
    const rowId = ahead.at(way.far ? -1 : 0)?.id;
    if (rowId) selectTo(rowId, focusedId);
    return rowId ?? focusedId;
  };

  const selectAll = () => setSelection({ rowIds: new Set(selectable), anchorId: selection.anchorId, highlightedId });

  const getItems = (): TreeItems | null => (rowIds.size > 0 ? getTreeItems(tree, rowIds) : null);

  /** All that is selected, when this row is one of several; null when it is on its own. */
  const getItemsWith = (rowId: string | null) => {
    const selected = rowId !== null && rowIds.has(rowId) ? getItems() : null;
    return selected && countTreeItems(selected) > 1 ? selected : null;
  };

  return { rowIds, clear, toggle, selectTo, extend, selectAll, getItems, getItemsWith };
}
