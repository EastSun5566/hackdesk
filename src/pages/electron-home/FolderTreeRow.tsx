import { useDndContext, useDroppable } from '@dnd-kit/core';
import { useContext, type CSSProperties, type ReactNode } from 'react';

import type { FolderTreeNode, FolderTreeNote } from '@/lib/hackmd-folders';
import { UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';
import { parseNoteDragId } from '@/lib/hackmd-note-dnd';
import { cn } from '@/lib/utils';

import type { FolderNavigatorActions, FolderNavigatorSelection, FolderNavigatorStatus, FolderTagGrouping } from './FolderNavigator';
import { FolderButton, NoteRow, RowOperationsContext, TagGroupRow } from './FolderNavigatorRows';
import { normalizeCreateNoteFolderId, type TreeFocusItem } from './folder-tree-focus';
import { TREE_ROW_GAP_PX, TREE_ROW_PITCH_PX } from './VirtualTreeRows';

/** Each level sits this far in, and its guide runs under the icon of the row it belongs to. */
const TREE_INDENT_PX = 20;
const TREE_GUIDE_OFFSET_PX = 14;

const DROP_HIGHLIGHT_CLASS = 'pointer-events-none absolute rounded-md bg-background-primary-subtler/60';

/** One row of the open workspace's tree: a folder, a note or a tag group, with a guide for each level above it. */
export function FolderTreeRow({
  item,
  actions,
  selection,
  status,
  collapsedFolderIds,
  tagGrouping,
  activeFolderId,
  activeNoteId,
  selectedFolderForNoteMove,
  onNoteMoveToSelectedFolder,
}: {
  item: TreeFocusItem;
  actions: FolderNavigatorActions;
  selection: FolderNavigatorSelection;
  status: FolderNavigatorStatus;
  collapsedFolderIds: Set<string>;
  tagGrouping: FolderTagGrouping | null;
  /** The folder and the note being dragged. */
  activeFolderId: string | null;
  activeNoteId: string | null;
  selectedFolderForNoteMove: FolderTreeNode | null;
  onNoteMoveToSelectedFolder: (entry: FolderTreeNote) => void;
}) {
  const { selectedFolderId, selectedNoteId } = selection;
  const movesNotes = status.features.includes('moveNotes');
  let row: ReactNode = null;
  if (item.node) {
    const { node } = item;
    row = (
      <FolderButton
        node={node}
        // The open note's folder is the selected folder too; only the note row shows it, so one
        // selection never lights up two rows.
        selected={selectedFolderId === node.id && !(selectedNoteId && node.notes.some((entry) => entry.note.id === selectedNoteId))}
        focusTarget={selectedFolderId === node.id && !selectedNoteId}
        collapsed={collapsedFolderIds.has(node.id)}
        active={activeFolderId === node.id}
        noteDropTarget={Boolean(activeNoteId) && movesNotes}
        disabledDrag={status.isMovingFolder || !status.features.includes('moveFolders')}
        onSelect={actions.onFolderSelect}
        onToggle={actions.onFolderToggle}
        onCreateFolderInside={actions.onCreateFolderInside}
        onCreateNoteInside={actions.onCreateNoteInside}
        onRenameFolder={actions.onRenameFolder}
        onDeleteFolder={actions.onDeleteFolder}
        onRevealInFinder={actions.onFolderRevealInFinder}
      />
    );
  } else if (item.note) {
    const { note: entry } = item;
    const { note } = entry;
    const folderId = normalizeCreateNoteFolderId(item.parentFolderId);
    row = (
      <NoteDropRow id={item.id} disabled={!folderId || !activeNoteId}>
        <NoteRow
          entry={entry}
          // The open note shows as selected only while its folder is the selection; clicking another
          // folder moves the one highlight there.
          selected={note.id === selectedNoteId && (!selectedFolderId || selectedFolderId === (folderId ?? UNFILED_FOLDER_ID))}
          focusTarget={note.id === selectedNoteId}
          onSelect={actions.onNoteSelect}
          onOpen={actions.onOpenNote}
          onCopyLink={actions.onCopyNoteLink}
          onCopyMarkdownLink={actions.onCopyNoteMarkdownLink}
          onDuplicate={actions.onDuplicateNote}
          onExportMarkdown={actions.onExportNoteMarkdown}
          onDelete={actions.onDeleteNote}
          onRevealFolder={actions.onRevealNoteFolder}
          onRevealInFinder={actions.onNoteRevealInFinder}
          onMoveToSelectedFolder={onNoteMoveToSelectedFolder}
          selectedFolder={selectedFolderForNoteMove}
          draggable={movesNotes}
          disabledDrag={status.isMovingNote}
          active={activeNoteId === note.id}
          compact
        />
      </NoteDropRow>
    );
  } else if (item.group && tagGrouping) {
    const { tag, label, entries } = item.group;
    row = (
      // A group row opens and closes like a folder, but has no selection, drops or actions.
      <TagGroupRow
        tag={tag}
        label={label}
        expanded={!tagGrouping.collapsed.has(tag)}
        count={entries.length}
        onToggle={() => tagGrouping.onToggle(tag)}
      />
    );
  }

  return (
    <div className="pl-(--tree-indent)" style={{ '--tree-indent': `${item.depth * TREE_INDENT_PX}px` } as CSSProperties}>
      {/* A guide fills its row's height and the gap below, so it meets the next row's. */}
      {Array.from({ length: item.depth }, (_, level) => (
        <span
          key={level}
          aria-hidden="true"
          data-tree-guide=""
          className="pointer-events-none absolute inset-y-0 left-(--tree-guide-left) w-px bg-border-subtle"
          style={{ '--tree-guide-left': `${level * TREE_INDENT_PX + TREE_GUIDE_OFFSET_PX}px` } as CSSProperties}
        />
      ))}
      {row}
    </div>
  );
}

/**
 * A note in a folder takes dropped notes for that folder (see buildNoteDropOperation), so anywhere
 * among a folder's notes is a drop into it. At the top level a drop goes to the workspace instead.
 */
function NoteDropRow({ id, disabled, children }: { id: string; disabled: boolean; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id, disabled });
  return <div ref={setNodeRef}>{children}</div>;
}

/** Lights up the folder a dragged note would drop into. */
export function NoteDropFolderHighlight({ rows }: { rows: TreeFocusItem[] }) {
  const { active, over } = useDndContext();
  const { features } = useContext(RowOperationsContext);
  if (!active || !over || !features.includes('moveNotes') || parseNoteDragId(String(active.id)) === null) return null;
  const overId = String(over.id);
  const overRow = rows.find((row) => row.id === overId);
  return <FolderDropHighlight rows={rows} folderId={overRow ? overRow.parentFolderId : overId} testId="note-drop-folder-highlight" />;
}

/**
 * A folder's row and everything in it, lit up as the drop target, so a drop beside its rows reads as a drop into it.
 * Without a folder, all rows are.
 */
export function FolderDropHighlight({ rows, folderId, testId }: { rows: TreeFocusItem[]; folderId: string | null; testId: string }) {
  if (folderId === null) return <span aria-hidden="true" data-testid={testId} className={cn('inset-0', DROP_HIGHLIGHT_CLASS)} />;
  const first = rows.findIndex((row) => row.node && row.folderId === folderId);
  if (first < 0) return null;
  let last = first;
  while (rows[last + 1]?.depth > rows[first].depth) last += 1;
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      className={cn('top-(--drop-top) right-0 left-(--drop-left) h-(--drop-height)', DROP_HIGHLIGHT_CLASS)}
      style={{
        '--drop-top': `${first * TREE_ROW_PITCH_PX}px`,
        '--drop-left': `${rows[first].depth * TREE_INDENT_PX}px`,
        '--drop-height': `${(last - first + 1) * TREE_ROW_PITCH_PX - TREE_ROW_GAP_PX}px`,
      } as CSSProperties}
    />
  );
}
