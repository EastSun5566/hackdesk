import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FolderSummary, NoteSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';
import * as quickOpen from '@/lib/electron-quick-open';
import * as noteFinder from '@/lib/electron-note-finder';

import { plugins } from './plugins';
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
  note({ id: 'metadata', title: 'Other', tags: ['alpha'], updatedAtMillis: 100 }),
  note({ id: 'contains-recent', title: 'Planning Alpha Ideas', updatedAtMillis: 10 }),
  note({ id: 'contains-newer', title: 'Team Alpha Notes', updatedAtMillis: 30 }),
  note({ id: 'prefix', title: 'Alpha Plan', updatedAtMillis: 20 }),
  note({ id: 'exact', title: 'Alpha', shortId: 'exact-short', folderPaths: [folder], updatedAtMillis: 1 }),
];

function renderPicker(overrides: Partial<WorkbenchPickerProps> = {}) {
  const props: WorkbenchPickerProps = {
    folderTree: buildHackmdFolderTree(notes, [folder]),
    onClosed: vi.fn(),
    onMoveNoteToFolder: vi.fn(),
    onSelectFolder: vi.fn(),
    onSelectNote: vi.fn(),
    onSelectRecentNote: vi.fn(),
    onShowCommands: vi.fn(),
    onStateChange: vi.fn(),
    recentNotes: [
      {
        lastOpenedAtMillis: 500,
        noteId: 'exact',
        shortId: 'exact-short',
        provider: 'hackmd',
        workspace: null,
        title: 'Alpha',
      },
      {
        lastOpenedAtMillis: 400,
        noteId: 'contains-recent',
        shortId: 'contains-recent',
        provider: 'hackmd',
        workspace: null,
        title: 'Planning Alpha Ideas',
      },
    ],
    scope: { label: 'My Workspace', type: 'personal' },
    selectedFolderId: 'folder-alpha',
    selectedNoteId: 'exact',
    state: { mode: 'quick-open', search: '' },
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

  it('skips closed searches and opens with data that changed while hidden', () => {
    const sort = vi.spyOn(noteFinder, 'sortNoteFinderEntries');
    const noteSearch = vi.spyOn(quickOpen, 'createQuickOpenNoteSearch');
    const folderSearch = vi.spyOn(quickOpen, 'createQuickOpenFolderSearch');
    const props = renderPicker({ state: null });
    const updated = buildHackmdFolderTree([note({ id: 'fresh', title: 'Fresh note', updatedAtMillis: 500 })]);
    props.rerender({ folderTree: updated, state: null });
    expect(sort).not.toHaveBeenCalled();
    expect(noteSearch).not.toHaveBeenCalled();
    expect(folderSearch).not.toHaveBeenCalled();

    props.rerender({ folderTree: updated, state: { mode: 'quick-open', search: 'fresh' } });
    const option = screen.getByRole('option', { name: /Fresh note/ });
    fireEvent.click(option);
    expect(props.onSelectNote).toHaveBeenCalledWith(updated.allNotes[0]);
  });

  it('reuses note and folder searches across queries and refreshes changed input', () => {
    const noteSearch = vi.spyOn(quickOpen, 'createQuickOpenNoteSearch');
    const folderSearch = vi.spyOn(quickOpen, 'createQuickOpenFolderSearch');
    const props = renderPicker({ state: { mode: 'quick-open', search: 'alpha' } });
    props.rerender({ state: { mode: 'quick-open', search: 'plan' } });
    props.rerender({ selectedNoteId: 'prefix' });
    expect(noteSearch).toHaveBeenCalledTimes(1);
    expect(folderSearch).toHaveBeenCalledTimes(1);

    props.rerender({ folderTree: buildHackmdFolderTree([note({ id: 'new', title: 'New title' })]), state: { mode: 'quick-open', search: 'new' } });
    expect(screen.getByRole('option', { name: /New title/ })).toBeVisible();
    expect(noteSearch).toHaveBeenCalledTimes(2);
    expect(folderSearch).toHaveBeenCalledTimes(2);
    props.rerender({ recentNotes: [] });
    expect(noteSearch).toHaveBeenCalledTimes(3);
    expect(folderSearch).toHaveBeenCalledTimes(2);
  });

  it('labels local recent and search results as Local Vault', () => {
    const localNote = note({ id: 'local-1', title: 'Local plan', provider: 'vault', workspace: null });
    const recent = { lastOpenedAtMillis: 500, noteId: localNote.id, shortId: localNote.shortId, provider: 'vault', workspace: null, vaultId: 'vault-1', title: localNote.title };
    const props = renderPicker({
      scope: { type: 'local', label: 'Local Vault' },
      recentNotes: [recent],
      folderTree: buildHackmdFolderTree([localNote]),
      state: { mode: 'quick-open', search: '' },
    });
    const result = () => screen.getByRole('option', { name: /^Local plan/ });
    expect(result()).toHaveTextContent('Local Vault');
    expect(result()).not.toHaveTextContent('My Workspace');
    fireEvent.click(result());
    expect(props.onSelectRecentNote).toHaveBeenCalledWith(recent);

    props.rerender({ state: { mode: 'quick-open', search: 'Local plan' } });
    expect(result()).toHaveTextContent('Local Vault');
    expect(result()).not.toHaveTextContent('My Workspace');
    fireEvent.click(result());
    expect(props.onSelectNote).toHaveBeenCalledWith(expect.objectContaining({ note: localNote }));
  });

  it('shows only notes and folders in Quick Open mode', () => {
    renderPicker({ state: { mode: 'quick-open', search: '' } });

    expect(screen.getByRole('combobox', { name: 'Search notes and folders' })).toHaveAttribute(
      'placeholder',
      'Search notes and folders…',
    );
    // Workspaces have their own switcher (Switch Workspace… among the commands).
    expect(Array.from(document.querySelectorAll('[cmdk-group-heading]')).map((heading) => heading.textContent)).toEqual([
      'Recent notes',
    ]);
    expect(screen.queryByText('Appearance')).not.toBeInTheDocument();
    expect(screen.queryByText('Account')).not.toBeInTheDocument();
    expect(screen.queryByText('Local')).not.toBeInTheDocument();
    expect(screen.getAllByText('Alpha')).toHaveLength(1);
    expect(screen.getByText('Current note')).toBeInTheDocument();
    expect(screen.queryByText('exact-short')).not.toBeInTheDocument();
  });

  it('keeps Quick Open search limited to note-navigation results', () => {
    renderPicker({ state: { mode: 'quick-open', search: 'alpha' } });

    expect(Array.from(document.querySelectorAll('[cmdk-group-heading]')).map((heading) => heading.textContent)).toEqual([
      'Notes',
      'Folders',
    ]);
    expect(screen.queryByText('Actions')).not.toBeInTheDocument();
    expect(screen.queryByText('Finder')).not.toBeInTheDocument();
  });

  it('wraps the keyboard selection around both ends of the list', () => {
    renderPicker({ state: { mode: 'quick-open', search: 'alpha' } });
    const input = screen.getByRole('combobox');
    const options = screen.getAllByRole('option').filter((option) => option.getAttribute('aria-disabled') !== 'true');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('closes Quick Open on Escape when it was opened directly', () => {
    const onStateChange = vi.fn();
    renderPicker({ onStateChange, state: { mode: 'quick-open', search: 'alpha' } });
    expect(screen.getByRole('dialog', { name: 'Quick Open' })).not.toHaveAccessibleDescription();
    expect(screen.getByText('Close')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(onStateChange).toHaveBeenLastCalledWith(null);
  });

  it('goes back to the commands on Escape when Quick Open was opened from them', () => {
    const props = renderPicker({ state: { mode: 'quick-open', search: 'alpha', openedFrom: 'commands' } });
    expect(screen.getByRole('dialog', { name: 'Quick Open' })).toHaveAccessibleDescription('Press Esc for commands.');
    expect(screen.getByText('Commands')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(props.onShowCommands).toHaveBeenCalledOnce();
    expect(props.onStateChange).not.toHaveBeenCalled();
  });

  it('preserves helper ranking and group order for searched results', () => {
    renderPicker({ state: { mode: 'quick-open', search: 'alpha' } });

    expect(screen.queryByText('Recent notes')).not.toBeInTheDocument();
    const headings = Array.from(document.querySelectorAll('[cmdk-group-heading]'))
      .map((heading) => heading.textContent);
    expect(headings).toEqual(['Notes', 'Folders']);

    const noteGroup = screen.getByText('Notes').closest('[cmdk-group]');
    expect(noteGroup).not.toBeNull();
    const noteOptions = within(noteGroup as HTMLElement).getAllByRole('option');
    expect(noteOptions).toHaveLength(5);
    expect(noteOptions[0]).toHaveTextContent('Alpha');
    expect(noteOptions[1]).toHaveTextContent('Alpha Plan');
    expect(noteOptions[2]).toHaveTextContent('Planning Alpha Ideas');
    expect(noteOptions[3]).toHaveTextContent('Team Alpha Notes');
    expect(noteOptions[4]).toHaveTextContent('Other');
    expect(screen.getByText('Current folder')).toBeInTheDocument();
    expect(screen.queryByText('exact-short')).not.toBeInTheDocument();
  });

  it('keeps hidden short IDs searchable', () => {
    renderPicker({ state: { mode: 'quick-open', search: 'exact-short' } });

    expect(screen.getByText('Alpha')).toBeVisible();
    expect(screen.queryByText('exact-short')).not.toBeInTheDocument();
  });

  it('highlights Chinese matches, and nothing without a query', () => {
    const picker = renderPicker({
      folderTree: buildHackmdFolderTree([note({ id: 'weekly', title: '產品週會紀錄' })], []),
      state: { mode: 'quick-open', search: '週會' },
    });
    expect(screen.getByRole('option', { name: /產品週會紀錄/ }).querySelector('mark')?.textContent).toBe('週會');

    picker.rerender({ state: { mode: 'quick-open', search: '' } });
    expect(screen.getByRole('dialog').querySelector('mark')).toBeNull();
  });

  it('lists every folder, including Root, to move the selected note to', () => {
    const onMoveNoteToFolder = vi.fn();
    const onSelectFolder = vi.fn();
    const view = renderPicker({ onMoveNoteToFolder, onSelectFolder, state: { mode: 'move-note', search: '' } });

    const group = screen.getByRole('group', { name: 'Move to' });
    expect(within(group).getAllByRole('option').map(option => option.textContent)).toEqual([
      expect.stringContaining('Root'),
      expect.stringContaining('Alpha Folder'),
    ]);
    expect(screen.queryByRole('group', { name: 'Actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Workspaces' })).not.toBeInTheDocument();

    view.rerender({ state: { mode: 'move-note', search: 'alpha' } });
    fireEvent.click(screen.getByRole('option', { name: /Alpha Folder/ }));

    expect(onMoveNoteToFolder).toHaveBeenCalledWith(expect.objectContaining({ id: 'folder-alpha' }));
    expect(onSelectFolder).not.toHaveBeenCalled();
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

  it('opens the picked note and closes', () => {
    const onSelectNote = vi.fn();
    const onStateChange = vi.fn();
    renderPicker({
      onSelectNote,
      onStateChange,
      state: { mode: 'quick-open', search: 'Alpha Plan' },
    });

    fireEvent.click(screen.getByRole('option', { name: /Alpha Plan/ }));

    expect(onSelectNote).toHaveBeenCalledOnce();
    expect(onStateChange).toHaveBeenCalledWith(null);
  });
});
