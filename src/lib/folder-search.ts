import { createFuzzySearch } from './fuzzy-search';
import type { FolderTree, FolderTreeNode } from './hackmd-folders';
import { UNFILED_FOLDER_ID } from './hackmd-folders';

export type FolderSearchResult = {
  id: string;
  name: string;
  /** The folder and the ones it is in: "Projects / Archive". */
  label: string;
  /** With the notes in its subfolders. */
  noteCount: number;
};

function folderNoteCount(node: FolderTreeNode): number {
  return node.notes.length + node.children.reduce((total, child) => total + folderNoteCount(child), 0);
}

function flattenFolders(nodes: FolderTreeNode[]): FolderSearchResult[] {
  return nodes.flatMap((node) => [
    {
      id: node.id,
      name: node.name,
      label: node.folderPath.map((folder) => folder.name).join(' / ') || node.name,
      noteCount: folderNoteCount(node),
    },
    ...flattenFolders(node.children),
  ]);
}

/** Searches the folders of a workspace, Root first, for what to move something to. */
export function createFolderSearch(tree: FolderTree) {
  const root: FolderSearchResult = {
    id: UNFILED_FOLDER_ID,
    name: 'Root',
    label: 'Root',
    noteCount: tree.unfiled.notes.length,
  };
  return createFuzzySearch([root, ...flattenFolders(tree.roots)], {
    primary: (folder) => [folder.name, folder.label],
  });
}
