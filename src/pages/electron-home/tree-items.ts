import type { ProviderFeature } from '@/core/providers/features';
import type { NoteSummary } from '@/lib/electron-api';
import type { FolderTree, FolderTreeNode } from '@/lib/hackmd-folders';

import { createFolderFocusId, createNoteFocusId } from './folder-tree-focus';

/** Notes and folders of the tree to do one thing with. A folder stands for all it holds. */
export type TreeItems = { notes: NoteSummary[]; folders: FolderTreeNode[] };

export function countTreeItems({ notes, folders }: { notes: unknown[]; folders: unknown[] }) {
  return notes.length + folders.length;
}

export function getTreeItemIds({ notes, folders }: TreeItems) {
  return { notes: notes.map(({ id }) => id), folders: folders.map(({ id }) => id) };
}

/** The notes and folders of these rows, without those that are in a folder of theirs. */
export function getTreeItems(tree: FolderTree, rowIds: ReadonlySet<string>): TreeItems {
  const isOutermost = ({ folderPath }: { folderPath: { id: string }[] }, id?: string) => (
    !folderPath.some((folder) => folder.id !== id && rowIds.has(createFolderFocusId(folder.id)))
  );
  return {
    notes: tree.allNotes.filter((entry) => rowIds.has(createNoteFocusId(entry.note.id)) && isOutermost(entry)).map(({ note }) => note),
    folders: [...tree.nodesById.values()].filter((node) => rowIds.has(createFolderFocusId(node.id)) && isOutermost(node, node.id)),
  };
}

/** Whether they can go in this folder, or the top level for null: a folder can't go in itself or in a folder of its own. */
export function canMoveTreeItems(tree: FolderTree, { folders }: TreeItems, folderId: string | null) {
  const target = folderId === null ? undefined : tree.nodesById.get(folderId);
  return !folders.some(({ id }) => id === folderId || target?.folderPath.some((folder) => folder.id === id));
}

/** Whether the workspace can do this with each of them. */
export function canDoWithTreeItems(features: readonly ProviderFeature[], { notes, folders }: TreeItems, what: 'move' | 'delete') {
  return (notes.length === 0 || features.includes(`${what}Notes`)) && (folders.length === 0 || features.includes(`${what}Folders`));
}

const count = (items: unknown[], name: string) => (items.length > 0 ? [`${items.length} ${name}${items.length === 1 ? '' : 's'}`] : []);

/** Such as “3 notes and 1 folder”. */
export function describeTreeItems({ notes, folders }: { notes: unknown[]; folders: unknown[] }) {
  return [...count(notes, 'note'), ...count(folders, 'folder')].join(' and ');
}
