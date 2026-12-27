import type { FolderTree, FolderTreeNode, FolderTreeNote } from '@/lib/hackmd-folders';
import { UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';

import { createTagGroupFocusId, isTagGroupFocusId, type TagGroup } from '@/lib/electron-tag-groups';

export const WORKSPACE_ROOT_FOCUS_ID = 'workspace:root';

/** A row of the tree. The list of them, in order, is what the sidebar draws and the keyboard moves through. */
export type TreeFocusItem = {
  depth: number;
  folderId?: string;
  /** The folder of a folder row. */
  node?: FolderTreeNode;
  /** The tag group of a tag-group row. */
  group?: TagGroup;
  hasChildren?: boolean;
  id: string;
  kind: 'folder' | 'note' | 'root' | 'tag-group';
  label: string;
  note?: FolderTreeNote;
  parentFolderId: string | null;
  /** The row's place among its siblings, from 1, and how many there are: closed or out of view, they still count. */
  position: number;
  siblingCount: number;
};

/** Grouping active in the focus model: the tag groups of the tree's root notes, and which are shut. */
export type FolderTreeGrouping = {
  collapsed: Set<string>;
  groups: TagGroup[];
} | null;

export function createFolderFocusId(folderId: string) {
  return `folder:${folderId}`;
}

export function createNoteFocusId(noteId: string) {
  return `note:${noteId}`;
}

export function getFolderTreeFocusItems(
  tree: FolderTree,
  collapsedFolderIds: Set<string>,
  depthOffset = 0,
  grouping: FolderTreeGrouping = null,
): TreeFocusItem[] {
  const items: TreeFocusItem[] = [];

  const appendNote = (note: FolderTreeNote, parentFolderId: string | null, depth: number, position: number, siblingCount: number) => {
    items.push({
      depth,
      id: createNoteFocusId(note.note.id),
      kind: 'note',
      label: note.note.title || 'Untitled',
      note,
      parentFolderId,
      position,
      siblingCount,
    });
  };

  const appendFolder = (node: FolderTreeNode, parentFolderId: string | null, depth: number, position: number, siblingCount: number) => {
    const collapsed = collapsedFolderIds.has(node.id);
    items.push({
      depth,
      folderId: node.id,
      hasChildren: node.children.length > 0 || node.notes.length > 0,
      id: createFolderFocusId(node.id),
      kind: 'folder',
      label: node.name,
      node,
      parentFolderId,
      position,
      siblingCount,
    });

    if (collapsed) {
      return;
    }

    const childCount = node.children.length + node.notes.length;
    node.children.forEach((child, index) => appendFolder(child, node.id, depth + 1, index + 1, childCount));
    node.notes.forEach((note, index) => appendNote(note, node.id, depth + 1, node.children.length + index + 1, childCount));
  };

  const folderCount = tree.roots.length;
  const topLevelCount = folderCount + (grouping ? grouping.groups.length : tree.unfiled.notes.length);
  tree.roots.forEach((node, index) => appendFolder(node, null, depthOffset, index + 1, topLevelCount));

  if (grouping) {
    // When root notes group by first tag, the tag group takes the place of the flat root notes.
    grouping.groups.forEach((group, groupIndex) => {
      const groupId = createTagGroupFocusId(group.tag);
      const expanded = !grouping.collapsed.has(group.tag);
      items.push({
        depth: depthOffset,
        folderId: groupId,
        group,
        hasChildren: group.entries.length > 0,
        id: groupId,
        kind: 'tag-group',
        label: group.label,
        parentFolderId: null,
        position: folderCount + groupIndex + 1,
        siblingCount: topLevelCount,
      });
      if (!expanded) return;
      group.entries.forEach((note, index) => appendNote(note, groupId, depthOffset + 1, index + 1, group.entries.length));
    });
    return items;
  }

  tree.unfiled.notes.forEach((note, index) => appendNote(note, null, depthOffset, folderCount + index + 1, topLevelCount));

  return items;
}

export function buildFolderNavigatorFocusItems({
  tree,
  collapsedFolderIds,
  rootLabel,
  grouping = null,
}: {
  tree: FolderTree;
  collapsedFolderIds: Set<string>;
  rootLabel: string;
  grouping?: FolderTreeGrouping;
}): TreeFocusItem[] {
  return [
    {
      depth: 0,
      hasChildren: true,
      id: WORKSPACE_ROOT_FOCUS_ID,
      kind: 'root',
      label: rootLabel,
      parentFolderId: null,
      position: 1,
      siblingCount: 1,
    },
    ...getFolderTreeFocusItems(tree, collapsedFolderIds, 1, grouping),
  ];
}

export function getKeyboardFocusRowId(target: EventTarget | null) {
  if (!(target instanceof Element)) {
    return null;
  }

  return target.closest<HTMLElement>('[data-folder-tree-row-id]')?.dataset.folderTreeRowId ?? null;
}

export function shouldIgnoreFolderTreeKeydown(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return true;
  }

  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [data-folder-tree-ignore-keyboard]'));
}

/** The folder a new note goes in from a row's parent: a tag group holds root notes, so it is the root. */
export function normalizeCreateNoteFolderId(folderId: string | null) {
  return folderId === UNFILED_FOLDER_ID || isTagGroupFocusId(folderId) ? null : folderId;
}

/** A row's parent row: a tag group is named by its focus id already, a folder by its folder id. */
export function getParentFocusId(parentFolderId: string) {
  return isTagGroupFocusId(parentFolderId) ? parentFolderId : createFolderFocusId(parentFolderId);
}

export function findTypeaheadMatch(items: TreeFocusItem[], query: string, currentIndex: number) {
  if (!query) {
    return null;
  }

  const normalizedQuery = query.toLocaleLowerCase();
  const startIndex = currentIndex >= 0 ? currentIndex + 1 : 0;

  for (let offset = 0; offset < items.length; offset += 1) {
    const index = (startIndex + offset) % items.length;
    const item = items[index];
    if (item.label.toLocaleLowerCase().startsWith(normalizedQuery)) {
      return item;
    }
  }

  return null;
}
