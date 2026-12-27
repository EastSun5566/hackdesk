import { Folder } from 'lucide-react';
import { useMemo } from 'react';

import type { PickItem } from '@/core/plugin-api';
import { createFolderSearch, type FolderSearchResult } from '@/lib/folder-search';
import type { FolderTree as HackmdFolderTree } from '@/lib/hackmd-folders';

import { PickerDialog } from './PickerDialog';
import { usePluginContributions, usePluginSources } from './plugins';
import type { PickerState } from './types';

type FolderItem = PickItem & { folder: FolderSearchResult };

const FOLDER_PICKERS = {
  'move-note': { title: 'Move Note to Folder', group: 'Move to' },
  'move-folder': { title: 'Move Folder', group: 'Move to' },
  'move-items': { title: 'Move to Folder', group: 'Move to' },
  'choose-note-folder': { title: 'Choose Note Location', group: 'Choose folder' },
};

export type WorkbenchPickerProps = {
  state: PickerState | null;
  folderTree: HackmdFolderTree;
  selectedFolderId: string | null;
  onStateChange: (state: PickerState | null) => void;
  onPickFolder: (folder: FolderSearchResult) => void;
  onClosed: () => void;
};

/**
 * The window's one list to pick from: the folders to move something to, or what a plugin asks with
 * `hd.ui.pick`, such as the command palette and Quick Open. Opening one replaces another in place.
 */
export function WorkbenchPicker({ state, folderTree, selectedFolderId, onStateChange, onPickFolder, onClosed }: WorkbenchPickerProps) {
  const isPlugin = state?.mode === 'plugin';
  // Draws a plugin's list again when a plugin starts or goes, or what the window shows changes.
  usePluginContributions();
  usePluginSources(isPlugin);
  const search = state?.search ?? '';
  const picksFolder = state !== null && !isPlugin;
  const folderSearch = useMemo(() => picksFolder ? createFolderSearch(folderTree) : null, [picksFolder, folderTree]);

  const shared = {
    search,
    onSearchChange: (next: string) => { if (state) onStateChange({ ...state, search: next }); },
    onClose: () => onStateChange(null),
    onClosed,
  };

  if (state?.mode === 'plugin') {
    const { id, title, label, empty, items, pick, back } = state.request;
    return (
      <PickerDialog
        {...shared} open pickerKey={`plugin:${id}`}
        title={title} label={label} empty={empty} items={items(search)} onPick={pick} back={back}
      />
    );
  }

  const mode = state?.mode ?? 'move-note';
  const { title, group } = FOLDER_PICKERS[mode];
  const items = (folderSearch?.(search) ?? []).map((folder): FolderItem => ({
    id: `folder:${folder.id}`,
    folder,
    group,
    icon: <Folder className="h-4 w-4" />,
    title: folder.name,
    detail: `${folder.label}${folder.noteCount > 0 ? ` · ${folder.noteCount} ${folder.noteCount === 1 ? 'note' : 'notes'}` : ''}`,
    current: mode === 'choose-note-folder' && selectedFolderId === folder.id ? 'Current folder' : undefined,
  }));

  return (
    <PickerDialog
      {...shared}
      open={state !== null}
      pickerKey={state?.mode ?? 'closed'}
      title={title}
      label="Search folders"
      empty="No folders found."
      items={items}
      initialItemId={mode === 'choose-note-folder' ? `folder:${selectedFolderId}` : undefined}
      onPick={({ folder }) => {
        onPickFolder(folder);
        onStateChange(null);
      }}
    />
  );
}
