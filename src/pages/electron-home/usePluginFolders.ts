import { useEffect, useLayoutEffect, useMemo } from 'react';

import type { WorkspaceFolder } from '@/core/plugin-api';
import type { FolderTree, FolderTreeNode } from '@/lib/hackmd-folders';

import { providePluginFolders, tellPluginsFoldersChanged } from './plugins';

const toFolders = (nodes: FolderTreeNode[]): WorkspaceFolder[] => nodes.flatMap(({ id, name, parentId, children }) => (
  [{ id, title: name, parent: parentId }, ...toFolders(children)]
));

/** Gives plugins the folders of the window's workspace, as `hd.folders` (RFC 0001, API v1). */
export function usePluginFolders({ tree, selectedFolderId, revealFolder }: {
  tree: FolderTree;
  selectedFolderId: string | null;
  /** Shows a folder in the sidebar, given its id after those of the folders it is in. */
  revealFolder: (folderIds: string[]) => void;
}) {
  const list = useMemo(() => toFolders([tree.unfiled, ...tree.roots]), [tree]);
  // A folder that was just deleted, or is of another workspace, may still be selected.
  const active = list.some(({ id }) => id === selectedFolderId) ? selectedFolderId : null;

  async function show(folderId: string) {
    const folder = folderId === tree.unfiled.id ? tree.unfiled : tree.nodesById.get(folderId);
    if (!folder) throw new Error(`There is no folder ${folderId}.`);
    // Root has no path.
    revealFolder(folder.folderPath.length ? folder.folderPath.map(({ id }) => id) : [folder.id]);
  }

  // Every render, so a plugin always gets the folders as they are now.
  useLayoutEffect(() => providePluginFolders({ list: () => list, active: () => active, show }));
  useEffect(() => tellPluginsFoldersChanged(), [list, active]);
}
