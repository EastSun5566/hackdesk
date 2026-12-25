import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FolderSummary, NoteSummary } from '@/lib/electron-api';
import * as folders from '@/lib/folder-search';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import { plugins, tellPluginsDocumentChanged, tellPluginsFoldersChanged, tellPluginsNotesChanged } from './plugins';
import { WorkbenchPicker, type WorkbenchPickerProps } from './WorkbenchPicker';

const folder: FolderSummary = {
  clientId: null,
  color: null,
  createdAtMillis: 1,
  description: null,
  icon: null,
  id: 'folder-alpha',
  name: 'Alpha Folder',
  parentId: null,
  updatedAtMillis: 1,
};

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id' | 'title'>): NoteSummary {
  return {
    content: null,
    createdAtMillis: null,
    description: input.description ?? '',
    folderPaths: input.folderPaths ?? [],
    lastChangeUser: null,
    permalink: null,
    publishLink: '',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: input.shortId ?? input.id,
    tags: input.tags ?? [],
    tagsUpdatedAtMillis: null,
    provider: input.provider ?? 'hackmd',
    workspace: input.workspace ?? null,
    titleUpdatedAtMillis: null,
    updatedAtMillis: input.updatedAtMillis ?? null,
    userPath: null,
    writePermission: 'owner',
    ...input,
  };
}

const notes = [
  note({ id: 'loose', title: 'Loose' }),
  note({ id: 'filed', title: 'Filed', folderPaths: [folder] }),
];

function renderPicker(overrides: Partial<WorkbenchPickerProps> = {}) {
  const props = {
    folderTree: buildHackmdFolderTree(notes, [folder]),
    onClosed: vi.fn(),
    onPickFolder: vi.fn(),
    onStateChange: vi.fn(),
    selectedFolderId: 'folder-alpha',
    state: { mode: 'move-note', search: '' } as WorkbenchPickerProps['state'],
    ...overrides,
  };
  const view = render(<WorkbenchPicker {...props} />);
  let currentProps = props;
  return {
    ...props,
    rerender: (update: Partial<WorkbenchPickerProps>) => {
      currentProps = { ...currentProps, ...update };
      view.rerender(<WorkbenchPicker {...currentProps} />);
    },
  };
}

describe('WorkbenchPicker', () => {
  afterEach(() => vi.restoreAllMocks());

  it('searches folders only while it shows them, once for each list of folders', () => {
    const folderSearch = vi.spyOn(folders, 'createFolderSearch');
    const props = renderPicker({ state: null });
    const updated = buildHackmdFolderTree([], [{ ...folder, id: 'fresh', name: 'Fresh Folder' }]);
    props.rerender({ folderTree: updated });
    expect(folderSearch).not.toHaveBeenCalled();

    props.rerender({ state: { mode: 'move-note', search: 'fresh' } });
    expect(screen.getByRole('option', { name: /Fresh Folder/ })).toBeVisible();
    props.rerender({ state: { mode: 'move-note', search: 'folder' } });
    expect(folderSearch).toHaveBeenCalledOnce();
    props.rerender({ folderTree: buildHackmdFolderTree(notes, [folder]) });
    expect(screen.getByRole('option', { name: /Alpha Folder/ })).toBeVisible();
    expect(folderSearch).toHaveBeenCalledTimes(2);
  });

  it('wraps the keyboard selection around both ends of the list', () => {
    renderPicker();
    const input = screen.getByRole('combobox');
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('closes on Escape', () => {
    const { onStateChange } = renderPicker();
    expect(screen.getByRole('dialog', { name: 'Move Note to Folder' })).not.toHaveAccessibleDescription();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(onStateChange).toHaveBeenLastCalledWith(null);
  });

  it('highlights Chinese matches, and nothing without a query', () => {
    const picker = renderPicker({
      folderTree: buildHackmdFolderTree([], [{ ...folder, name: '產品週會紀錄' }]),
      state: { mode: 'move-note', search: '週會' },
    });
    expect(screen.getByRole('option', { name: /產品週會紀錄/ }).querySelector('mark')?.textContent).toBe('週會');

    picker.rerender({ state: { mode: 'move-note', search: '' } });
    expect(screen.getByRole('dialog').querySelector('mark')).toBeNull();
  });

  it('lists every folder, including Root, to move the selected note to', () => {
    const view = renderPicker();

    const group = screen.getByRole('group', { name: 'Move to' });
    expect(within(group).getAllByRole('option').map(option => option.textContent)).toEqual([
      'RootRoot · 1 note',
      'Alpha FolderAlpha Folder · 1 note',
    ]);

    view.rerender({ state: { mode: 'move-note', search: 'alpha' } });
    fireEvent.click(screen.getByRole('option', { name: /Alpha Folder/ }));

    expect(view.onPickFolder).toHaveBeenCalledWith(expect.objectContaining({ id: 'folder-alpha' }));
    expect(view.onStateChange).toHaveBeenLastCalledWith(null);
  });

  it('preselects the clicked folder when choosing a new note location', async () => {
    renderPicker({ selectedFolderId: 'folder-alpha', state: { mode: 'choose-note-folder', search: '' } });
    await waitFor(() => expect(screen.getByRole('option', { name: /Alpha Folder/ })).toHaveAttribute('aria-selected', 'true'));
  });

  it('shows the commands of a plugin that starts while the command palette is open', () => {
    const items = () => plugins.manifests().flatMap(({ contributes }) => contributes.commands).filter(({ id }) => id.startsWith('acme.'));
    renderPicker({
      state: { mode: 'plugin', search: '', request: { id: 1, title: 'Command Palette', label: 'Search commands', empty: 'None', picked: false, items, pick: vi.fn() } },
    });
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    const manifest = { id: 'acme.a', version: '1.0.0', api: '1', title: 'A', contributes: { commands: [{ id: 'acme.a.run', title: 'Run A' }] } };
    act(() => plugins.add([{ folder: 'acme.a', builtIn: false, manifest }]));
    expect(screen.getByRole('option', { name: 'Run A' })).toBeInTheDocument();
    act(() => plugins.remove('acme.a'));
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('shows a plugin\'s list again when what the window shows changes', () => {
    let title = 'Before';
    const request = { id: 2, title: 'Notes', label: 'Search', empty: 'None', picked: false, items: () => [{ id: 'a', title }], pick: vi.fn() };
    renderPicker({ state: { mode: 'plugin', search: '', request } });
    for (const [next, tell] of [['A note', tellPluginsNotesChanged], ['A folder', tellPluginsFoldersChanged], ['Another note open', tellPluginsDocumentChanged]] as const) {
      title = next;
      act(tell);
      expect(screen.getByRole('option', { name: next })).toBeInTheDocument();
    }
  });
});
