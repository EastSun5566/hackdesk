import { Folder, History } from 'lucide-react';
import { useMemo } from 'react';

import {
  createQuickOpenFolderSearch,
  createQuickOpenNoteSearch,
  getQuickOpenRecentNoteResults,
  type QuickOpenFolderResult,
} from '@/lib/electron-quick-open';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { FolderTree as HackmdFolderTree, FolderTreeNote } from '@/lib/hackmd-folders';

import { LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import { NoteIcon } from './note-kind';
import { PickerDialog, type PickerItem } from './PickerDialog';
import { usePluginContributions } from './plugins';
import type { PickerState, WorkspaceScope } from './types';

type ItemWithAction = PickerItem & { onPick: () => void };

const PICKER_TEXT = {
  'quick-open': { title: 'Quick Open', label: 'Search notes and folders', empty: 'No notes or folders found.' },
  'move-note': { title: 'Move Note to Folder', label: 'Search folders', empty: 'No folders found.' },
  'move-folder': { title: 'Move Folder', label: 'Search folders', empty: 'No folders found.' },
  'choose-note-folder': { title: 'Choose Note Location', label: 'Search folders', empty: 'No folders found.' },
};

export type WorkbenchPickerProps = {
  state: PickerState | null;
  folderTree: HackmdFolderTree;
  recentNotes: ElectronRecentNote[];
  scope: WorkspaceScope;
  selectedNoteId: string | null;
  selectedFolderId: string | null;
  onStateChange: (state: PickerState | null) => void;
  onMoveNoteToFolder: (folder: QuickOpenFolderResult) => void;
  onSelectNote: (entry: FolderTreeNote) => void;
  onSelectRecentNote: (entry: ElectronRecentNote) => void;
  onSelectFolder: (folder: QuickOpenFolderResult) => void;
  /** Goes back to the command palette, where Quick Open was opened from. */
  onShowCommands: () => void;
  onClosed: () => void;
};

/**
 * The window's one list to pick from: Quick Open (⌘P), the folders to move something to, or what a
 * plugin asks with `hd.ui.pick`, such as the command palette. Opening one replaces another in place.
 */
export function WorkbenchPicker({
  state,
  folderTree,
  recentNotes,
  scope,
  selectedNoteId,
  selectedFolderId,
  onStateChange,
  onMoveNoteToFolder,
  onSelectNote,
  onSelectRecentNote,
  onSelectFolder,
  onShowCommands,
  onClosed,
}: WorkbenchPickerProps) {
  // Draws an open command palette again when a plugin starts or goes.
  usePluginContributions();
  const mode = state?.mode;
  const search = state?.search ?? '';
  const hasQuery = search.trim().length > 0;
  const isQuickOpen = mode === 'quick-open';
  const picksFolder = mode === 'move-note' || mode === 'move-folder' || mode === 'choose-note-folder';
  const noteSearch = useMemo(
    () => isQuickOpen ? createQuickOpenNoteSearch(folderTree, recentNotes) : null,
    [isQuickOpen, folderTree, recentNotes],
  );
  const searchesFolders = (isQuickOpen || picksFolder) && scope.type !== 'history';
  const folderSearch = useMemo(
    () => searchesFolders ? createQuickOpenFolderSearch(folderTree) : null,
    [searchesFolders, folderTree],
  );
  const noteResults = useMemo(() => noteSearch?.(search) ?? [], [noteSearch, search]);
  // Moving lists every folder; searching shows the best few.
  const folderResults = useMemo(
    () => folderSearch?.(search, picksFolder ? folderTree.nodesById.size + 1 : undefined) ?? [],
    [folderSearch, folderTree.nodesById.size, picksFolder, search],
  );

  const shared = {
    search,
    onSearchChange: (next: string) => { if (state) onStateChange({ ...state, search: next }); },
    onClose: () => onStateChange(null),
    onClosed,
  };

  if (state?.mode === 'plugin') {
    const { id, title, label, empty, items, pick } = state.request;
    return (
      <PickerDialog
        {...shared} open pickerKey={`plugin:${id}`}
        title={title} label={label} empty={empty} items={items(search)} onPick={pick}
      />
    );
  }

  const getRecentItem = (entry: ElectronRecentNote): ItemWithAction => ({
    id: `recent:${entry.teamPath ?? 'personal'}:${entry.noteId}`,
    group: 'Recent notes',
    icon: <History className="h-4 w-4" />,
    title: entry.title || 'Untitled',
    detail: entry.teamPath === LOCAL_VAULT_TEAM_PATH
      ? 'Local Vault'
      : entry.teamPath ? `Team: ${entry.teamPath}` : 'My Workspace',
    current: selectedNoteId === entry.noteId ? 'Current note' : undefined,
    onPick: () => onSelectRecentNote(entry),
  });

  const getNoteItem = (entry: FolderTreeNote): ItemWithAction => ({
    id: `note:${entry.note.id}:${entry.folderLabel}`,
    group: 'Notes',
    icon: <NoteIcon note={entry.note} className="h-4 w-4" />,
    title: entry.note.title || 'Untitled',
    detail: [
      scope.type === 'history' ? 'History' : scope.type === 'personal' ? 'My Workspace' : scope.label,
      scope.type === 'history' ? null : entry.folderLabel || 'Root',
      entry.note.tags.slice(0, 2).join(', '),
    ].filter(Boolean).join(' · '),
    highlightDetail: true,
    current: selectedNoteId === entry.note.id ? 'Current note' : undefined,
    onPick: () => onSelectNote(entry),
  });

  const getFolderItem = (folder: QuickOpenFolderResult): ItemWithAction => ({
    id: `folder:${folder.id}`,
    group: mode === 'choose-note-folder' ? 'Choose folder' : picksFolder ? 'Move to' : 'Folders',
    icon: <Folder className="h-4 w-4" />,
    title: folder.name,
    detail: `${folder.label}${folder.noteCount > 0 ? ` · ${folder.noteCount} ${folder.noteCount === 1 ? 'note' : 'notes'}` : ''}`,
    current: (isQuickOpen || mode === 'choose-note-folder') && selectedFolderId === folder.id ? 'Current folder' : undefined,
    onPick: () => (picksFolder ? onMoveNoteToFolder : onSelectFolder)(folder),
  });

  const items = isQuickOpen && !hasQuery
    ? getQuickOpenRecentNoteResults(recentNotes, search).map(getRecentItem)
    : [...noteResults.map(getNoteItem), ...folderResults.map(getFolderItem)];

  return (
    <PickerDialog
      {...shared}
      open={state !== null}
      pickerKey={state?.mode ?? 'closed'}
      {...PICKER_TEXT[state?.mode ?? 'quick-open']}
      items={items}
      initialItemId={mode === 'choose-note-folder' ? `folder:${selectedFolderId}` : undefined}
      onPick={(item) => {
        item.onPick();
        onStateChange(null);
      }}
      onBack={state?.mode === 'quick-open' && state.openedFrom === 'commands' ? onShowCommands : undefined}
    />
  );
}
