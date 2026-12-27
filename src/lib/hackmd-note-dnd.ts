import { isRootFolderDropTarget } from './hackmd-folder-dnd';
import { UNFILED_FOLDER_ID, type FolderTree, type FolderTreeNote } from './hackmd-folders';

const NOTE_DRAG_ID_PREFIX = 'note:';

export type NoteDropOperation = {
  note: FolderTreeNote;
  targetFolderId: string | null;
  changed: boolean;
};

export function buildNoteDragId(noteId: string) {
  return `${NOTE_DRAG_ID_PREFIX}${noteId}`;
}

export function parseNoteDragId(value: string) {
  return value.startsWith(NOTE_DRAG_ID_PREFIX)
    ? value.slice(NOTE_DRAG_ID_PREFIX.length)
    : null;
}

export function getNoteCurrentFolderId(note: FolderTreeNote) {
  return note.folderPath.at(-1)?.id ?? null;
}

/** The folder that a drop goes to: on a folder, on a note (into that note's folder) or on the workspace row, which is null. */
export function getDropFolderId(tree: FolderTree, overId: string) {
  if (overId === UNFILED_FOLDER_ID) return undefined;
  if (isRootFolderDropTarget(overId)) return null;
  const overNoteId = parseNoteDragId(overId);
  const overNote = overNoteId ? tree.allNotes.find((entry) => entry.note.id === overNoteId) : undefined;
  return tree.nodesById.get((overNote && getNoteCurrentFolderId(overNote)) ?? overId)?.id;
}

/** Where a dropped note goes. */
export function buildNoteDropOperation({
  tree,
  activeId,
  overId,
}: {
  tree: FolderTree;
  activeId: string;
  overId: string | null;
}): NoteDropOperation | null {
  const noteId = parseNoteDragId(activeId);
  const note = noteId ? tree.allNotes.find((entry) => entry.note.id === noteId) : undefined;
  const targetFolderId = overId ? getDropFolderId(tree, overId) : undefined;
  if (!note || targetFolderId === undefined) {
    return null;
  }

  return { note, targetFolderId, changed: getNoteCurrentFolderId(note) !== targetFolderId };
}
