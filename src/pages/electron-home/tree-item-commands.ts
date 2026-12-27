import { confirmDialog } from '@/components/ConfirmDialogHost';
import { toast } from '@/components/ui/toast';
import { getProviderName, getWorkspaceProvider, workspaceHas } from '@/core/providers/features';
import type { NoteSummary } from '@/lib/electron-api';
import type { FolderTree } from '@/lib/hackmd-folders';

import type { PendingMove } from './pending-moves';
import { canMoveTreeItems, countTreeItems, describeTreeItems, type TreeItems } from './tree-items';
import type { WorkspaceScope } from './types';
import type { OverlayControls } from './workbench-overlays';

/** What a delete of several items is asked with. Deleted personal HackMD notes can come back; folders can't. */
function getDeleteQuestion(scope: WorkspaceScope, items: TreeItems) {
  const what = describeTreeItems(items);
  if (workspaceHas(scope, 'files')) {
    return { message: `Move ${what} to Trash?`, detail: 'Moves the files, and folders with everything inside, to the system trash.', confirmLabel: 'Move to Trash' };
  }
  const canUndo = scope.type === 'personal' && items.folders.length === 0;
  return {
    message: `Delete ${what}?`,
    detail: canUndo
      ? 'Moves the notes to HackMD trash. You can undo this right after deleting. Local files stay unchanged.'
      : `Deletes them from ${getProviderName(getWorkspaceProvider(scope))}. You cannot undo this in HackDesk.`,
    confirmLabel: 'Delete',
  };
}

/** Moves and deletes notes and folders of the tree: one, or several that are selected together. */
export function createTreeItemCommands({ tree, scope, overlayControls, runMoves, deleteItems, requestDeleteNote, requestDeleteFolder }: {
  tree: FolderTree;
  scope: WorkspaceScope;
  overlayControls: OverlayControls;
  /** Makes these moves as one action. */
  runMoves: (moves: PendingMove[]) => void;
  deleteItems: (items: TreeItems) => Promise<void>;
  requestDeleteNote: (note: NoteSummary) => void;
  requestDeleteFolder: (folderId: string) => void;
}) {
  return {
    moveItems: (items: TreeItems, folderId: string | null) => {
      if (!canMoveTreeItems(tree, items, folderId)) {
        toast.error('Choose a folder outside the folder being moved.');
        return;
      }
      const moves: PendingMove[] = [
        ...items.folders.filter(({ parentId }) => parentId !== folderId)
          .map(({ id, parentId }) => ({ name: 'move-folder' as const, variables: { folderId: id, from: parentId, to: folderId } })),
        ...items.notes.filter((note) => (note.folderPaths?.at(-1)?.id ?? null) !== folderId)
          .map((note) => ({ name: 'move-note' as const, variables: { note, targetFolderId: folderId } })),
      ];
      if (moves.length > 0) runMoves(moves);
    },
    moveItemsRequest: (items: TreeItems) => overlayControls.set('picker', { mode: 'move-items', search: '', target: { type: 'items', items } }),
    deleteItemsRequest: async (items: TreeItems) => {
      const { notes: [note], folders: [folder] } = items;
      if (countTreeItems(items) > 1) {
        const { confirmed } = await confirmDialog({ ...getDeleteQuestion(scope, items), destructive: true });
        if (confirmed) await deleteItems(items);
      } else if (note) requestDeleteNote(note);
      else if (folder) requestDeleteFolder(folder.id);
    },
  };
}
