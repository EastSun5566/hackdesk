import type { FolderMove } from '@/core/providers/note-provider';

import type { FolderTree, FolderTreeNode } from './hackmd-folders';

/** The workspace row: dropping a folder or note on it moves it to the top level. */
export const ROOT_FOLDER_DROP_ID = '__hackdesk_root_folder_drop__';
/** A folder's notes area: dropping a note anywhere beside its rows moves it into that folder. */
const FOLDER_CONTENT_DROP_PREFIX = '__hackdesk_folder_content_drop__:';

export function buildFolderContentDropId(folderId: string) {
  return `${FOLDER_CONTENT_DROP_PREFIX}${folderId}`;
}

export function parseFolderContentDropId(value: string) {
  return value.startsWith(FOLDER_CONTENT_DROP_PREFIX) ? value.slice(FOLDER_CONTENT_DROP_PREFIX.length) : null;
}

export function isRootFolderDropTarget(overId: string) {
  return overId === ROOT_FOLDER_DROP_ID;
}
const FOLDER_DND_INDENT_WIDTH = 20;

export type FlattenedFolderItem = {
  id: string;
  name: string;
  parentId: string | null;
  depth: number;
  ancestorIds: string[];
};

export type FolderDropProjection = {
  parentId: string | null;
  depth: number;
};

export type FolderDropOperation = FolderMove & { folderId: string };

function walkFolder(
  node: FolderTreeNode,
  depth: number,
  ancestorIds: string[],
  collapsedFolderIds: Set<string>,
  includeCollapsedChildren: boolean,
  items: FlattenedFolderItem[],
) {
  items.push({
    id: node.id,
    name: node.name,
    parentId: node.parentId,
    depth,
    ancestorIds,
  });

  if (!includeCollapsedChildren && collapsedFolderIds.has(node.id)) {
    return;
  }

  node.children.forEach((child) => {
    walkFolder(child, depth + 1, [...ancestorIds, node.id], collapsedFolderIds, includeCollapsedChildren, items);
  });
}

export function flattenFolderTree(
  tree: FolderTree,
  collapsedFolderIds = new Set<string>(),
  includeCollapsedChildren = false,
) {
  const items: FlattenedFolderItem[] = [];

  tree.roots.forEach((node) => {
    walkFolder(node, 0, [], collapsedFolderIds, includeCollapsedChildren, items);
  });

  return items;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function getParentIdForDepth(items: FlattenedFolderItem[], insertIndex: number, depth: number) {
  if (depth === 0) {
    return null;
  }

  for (let index = insertIndex - 1; index >= 0; index -= 1) {
    const item = items[index];

    if (item.depth === depth - 1) {
      return item.id;
    }
  }

  return null;
}

export function getProjectedFolderDrop({
  items,
  activeId,
  overId,
  dragOffsetX,
  indentationWidth = FOLDER_DND_INDENT_WIDTH,
}: {
  items: FlattenedFolderItem[];
  activeId: string;
  overId: string;
  dragOffsetX: number;
  indentationWidth?: number;
}): FolderDropProjection | null {
  const activeItem = items.find((item) => item.id === activeId);
  if (!activeItem) {
    return null;
  }

  if (isRootFolderDropTarget(overId)) {
    return { parentId: null, depth: 0 };
  }

  const activeIndex = items.findIndex((item) => item.id === activeId);
  const filteredItems = items.filter((item) => item.id !== activeId && !item.ancestorIds.includes(activeId));
  const overIndex = filteredItems.findIndex((item) => item.id === overId);

  if (activeIndex < 0 || overIndex < 0) {
    return null;
  }

  const previousItem = filteredItems[overIndex - 1] ?? null;
  const nextItem = filteredItems[overIndex] ?? null;
  const projectedDepth = activeItem.depth + Math.round(dragOffsetX / indentationWidth);
  const maxDepth = previousItem ? previousItem.depth + 1 : 0;
  const minDepth = nextItem ? nextItem.depth : 0;
  const depth = clamp(projectedDepth, minDepth, maxDepth);

  return {
    depth,
    parentId: getParentIdForDepth(filteredItems, overIndex, depth),
  };
}

/** Where a folder dragged with the pointer lands on another folder's row. */
export type FolderDropPlacement = 'before' | 'after' | 'inside';

/**
 * The row's top quarter places the folder before it, the bottom quarter after it, and the middle
 * moves it inside. An open folder with contents shows them right below its row, so its bottom
 * edge means inside too.
 */
export function getFolderDropPlacement({ pointerY, top, height, showsChildrenBelow }: {
  pointerY: number;
  top: number;
  height: number;
  showsChildrenBelow: boolean;
}): FolderDropPlacement {
  const ratio = height > 0 ? (pointerY - top) / height : 0.5;
  if (ratio < 0.25) return 'before';
  if (ratio > 0.75 && !showsChildrenBelow) return 'after';
  return 'inside';
}

/**
 * The projection for a pointer drop of `activeId` on `overId`'s row, or null when the folder
 * can't go there (onto itself or into its own subfolders).
 */
export function getPlacedFolderDrop({ items, activeId, overId, placement }: {
  items: FlattenedFolderItem[];
  activeId: string;
  overId: string;
  placement: FolderDropPlacement;
}): FolderDropProjection | null {
  const overItem = items.find((item) => item.id === overId);
  if (!overItem || overId === activeId || overItem.ancestorIds.includes(activeId)) {
    return null;
  }

  return placement === 'inside'
    ? { parentId: overItem.id, depth: overItem.depth + 1 }
    : { parentId: overItem.parentId, depth: overItem.depth };
}

/** Where a drop puts a folder, or null when that changes nothing. */
export function buildFolderDropOperation({
  tree,
  visibleItems,
  activeId,
  overId,
  projection,
  placement,
}: {
  tree: FolderTree;
  visibleItems: FlattenedFolderItem[];
  activeId: string;
  overId: string;
  projection: FolderDropProjection;
  /** A pointer drop says which side of the target it lands on; otherwise it follows the drag direction. */
  placement?: FolderDropPlacement;
}): FolderDropOperation | null {
  const activeNode = tree.nodesById.get(activeId);
  if (!activeNode || projection.parentId === activeId) {
    return null;
  }

  const descendants = new Set<string>();
  const descendantStack = [...activeNode.children];
  while (descendantStack.length > 0) {
    const descendant = descendantStack.pop();
    if (!descendant) {
      continue;
    }

    descendants.add(descendant.id);
    descendantStack.push(...descendant.children);
  }
  if (projection.parentId && descendants.has(projection.parentId)) {
    return null;
  }

  const from = activeNode.parentId;
  const to = projection.parentId;
  const current = (to === null ? tree.roots : tree.nodesById.get(to)?.children ?? []).map((node) => node.id);
  const siblings = current.filter((id) => id !== activeId);
  const activeIndex = visibleItems.findIndex((item) => item.id === activeId);
  const overIndex = visibleItems.findIndex((item) => item.id === overId);
  const afterAnchor = placement
    ? placement === 'after'
    : activeIndex >= 0 && overIndex >= 0 && activeIndex < overIndex;
  const anchorIndex = siblings.indexOf(overId);
  siblings.splice(anchorIndex < 0 ? siblings.length : anchorIndex + (afterAnchor ? 1 : 0), 0, activeId);

  if (from === to && siblings.every((id, index) => id === current[index])) return null;
  return { folderId: activeId, from, to, siblings };
}
