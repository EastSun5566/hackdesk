import { useEffect, useState, type DragEvent } from 'react';

import type { FolderTree } from '@/lib/hackmd-folders';
import { getNoteCurrentFolderId, parseNoteDragId } from '@/lib/hackmd-note-dnd';

/** How long files are held over a closed folder before it opens. */
const OPEN_FOLDER_MS = 700;

/** Files that were dropped or pasted on the note tree. */
export type FilesToAdd = {
  notes: File[];
  folders: File[];
  /** How many files are neither. */
  others: number;
};

export function readFilesToAdd({ items }: DataTransfer): FilesToAdd {
  const dropped: FilesToAdd = { notes: [], folders: [], others: 0 };
  for (const item of Array.from(items)) {
    const file = item.kind === 'file' ? item.getAsFile() : null;
    if (!file) continue;
    if (item.webkitGetAsEntry()?.isDirectory) dropped.folders.push(file);
    else if (/\.(md|markdown|txt)$/i.test(file.name)) dropped.notes.push(file);
    else dropped.others += 1;
  }
  return dropped;
}

/** Until files are dropped, a page sees only their types. A folder has none, and Markdown has none on some systems. */
function canHoldNotes({ items }: DataTransfer) {
  return Array.from(items).some(({ kind, type }) => kind === 'file' && (type === '' || type.startsWith('text/')));
}

/**
 * The note or folder that `target` is on, with its row, or neither for the top level. A note comes with the folder it is in, which is
 * where files put on it go. Undefined is nowhere. `openSectionId` is set while several folders of a workspace show.
 */
export function getTreeTarget(target: Element, tree: FolderTree, openSectionId: string | null) {
  // Only the open folder of a workspace takes files, so nothing lands in one that is not under the pointer.
  if (openSectionId !== null && target.closest<HTMLElement>('[data-workspace-folder-id]')?.dataset.workspaceFolderId !== openSectionId) return undefined;
  const rowId = target.closest<HTMLElement>('[data-folder-tree-row-id]')?.dataset.folderTreeRowId ?? '';
  const noteId = parseNoteDragId(rowId);
  const note = noteId ? tree.allNotes.find((entry) => entry.note.id === noteId) : undefined;
  if (note) return { rowId, note: note.note, folderId: getNoteCurrentFolderId(note) };
  const folderId = rowId.startsWith('folder:') ? rowId.slice('folder:'.length) : '';
  return tree.nodesById.has(folderId) ? { rowId, folderId } : { rowId: null, folderId: null };
}

/**
 * Lets files be dragged onto the note tree from Finder, File Explorer and other apps. They come with the browser's
 * drag events. Moving rows inside the tree does not: dnd-kit follows the pointer for that.
 */
export function useFileDrop({ enabled, tree, openSectionId, collapsedFolderIds, onOpenFolder, onDrop }: {
  enabled: boolean;
  tree: FolderTree;
  openSectionId: string | null;
  collapsedFolderIds: Set<string>;
  onOpenFolder: (folderId: string) => void;
  onDrop: (files: FilesToAdd, folderId: string | null) => void;
}) {
  // What the files over the tree would go into; undefined without any.
  const [dropFolder, setDropFolder] = useState<string | null | undefined>(undefined);
  const isOverClosedFolder = Boolean(dropFolder && collapsedFolderIds.has(dropFolder));
  useEffect(() => {
    if (!dropFolder || !isOverClosedFolder) return undefined;
    const timer = window.setTimeout(() => onOpenFolder(dropFolder), OPEN_FOLDER_MS);
    return () => window.clearTimeout(timer);
  }, [dropFolder, isOverClosedFolder, onOpenFolder]);

  if (!enabled) return { dropFolder: undefined, dropHandlers: undefined };
  const getTarget = (event: DragEvent) => (
    event.target instanceof Element && canHoldNotes(event.dataTransfer) ? getTreeTarget(event.target, tree, openSectionId)?.folderId : undefined
  );
  return {
    dropFolder,
    dropHandlers: {
      onDragOver: (event: DragEvent) => {
        const folder = getTarget(event);
        setDropFolder(folder);
        // The system shows that files can't be dropped wherever this isn't called.
        if (folder === undefined) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      },
      onDragLeave: (event: DragEvent) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropFolder(undefined);
      },
      onDrop: (event: DragEvent) => {
        setDropFolder(undefined);
        const folder = getTarget(event);
        if (folder === undefined) return;
        event.preventDefault();
        onDrop(readFilesToAdd(event.dataTransfer), folder);
      },
    },
  };
}
