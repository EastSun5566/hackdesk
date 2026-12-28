import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

import { getFeatures } from '@/core/providers/features';
import { FILE_MANAGER } from '@/lib/file-manager';
import { DEFAULT_NOTE_FINDER_STATE } from '@/lib/electron-note-finder';
import type { FolderPathSummary, NoteSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree, UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  expectMenuReturnsFocus,
} from '@/test/accessibility-contracts';
import { callFakeHackmd } from '@/test/fake-hackmd';

import { FolderNavigator, type FolderNavigatorProps } from './FolderNavigator';
import { NoteSummaryCard } from './FolderNavigatorRows';
import { createOverlayWrapper } from './test-overlays';
import { WorkspaceNavigationProvider, type WorkspaceNavigation } from './WorkspaceNavigationContext';
import type { WorkbenchOverlays } from './workbench-overlays';

const { treeRender } = vi.hoisted(() => ({ treeRender: vi.fn() }));
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...core,
    DndContext: (props: ComponentProps<typeof core.DndContext>) => {
      treeRender();
      return <core.DndContext {...props} />;
    },
  };
});

function folder(input: Partial<FolderPathSummary> & Pick<FolderPathSummary, 'id' | 'name'>): FolderPathSummary {
  return {
    clientId: input.clientId ?? null,
    color: input.color ?? null,
    icon: input.icon ?? null,
    id: input.id,
    name: input.name,
    parentId: input.parentId ?? null,
  };
}

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id' | 'title'>): NoteSummary {
  return {
    content: input.content ?? null,
    createdAtMillis: input.createdAtMillis ?? null,
    description: input.description ?? '',
    folderPaths: input.folderPaths ?? [],
    id: input.id,
    lastChangeUser: input.lastChangeUser ?? null,
    permalink: input.permalink ?? null,
    publishLink: input.publishLink ?? `https://hackmd.io/${input.id}`,
    publishedAtMillis: input.publishedAtMillis ?? null,
    publishType: input.publishType ?? 'edit',
    readPermission: input.readPermission ?? 'owner',
    shortId: input.shortId ?? input.id,
    tags: input.tags ?? [],
    tagsUpdatedAtMillis: input.tagsUpdatedAtMillis ?? null,
    provider: input.provider ?? 'hackmd',
    workspace: input.workspace ?? null,
    title: input.title,
    titleUpdatedAtMillis: input.titleUpdatedAtMillis ?? null,
    updatedAtMillis: input.updatedAtMillis ?? null,
    userPath: input.userPath ?? null,
    writePermission: input.writePermission ?? 'owner',
  };
}

type FolderNavigatorPropsOverrides = Partial<Omit<FolderNavigatorProps, 'actions' | 'emptyState' | 'layout' | 'selection' | 'status'>> & {
  actions?: Partial<FolderNavigatorProps['actions']>;
  emptyState?: Partial<FolderNavigatorProps['emptyState']>;
  layout?: Partial<FolderNavigatorProps['layout']>;
  selection?: Partial<FolderNavigatorProps['selection']>;
  status?: Partial<FolderNavigatorProps['status']>;
  /** The workspace switcher and account row, read from the workspace navigation context. */
  navigation?: Partial<WorkspaceNavigation>;
  /** The workbench overlays the navigator starts with, such as Trash being open. */
  overlays?: Partial<WorkbenchOverlays>;
};

function renderFolderNavigator(overrides: FolderNavigatorPropsOverrides = {}) {
  const projectFolder = folder({
    color: '#ff5500',
    icon: '1F525',
    id: 'projects',
    name: 'Projects',
  });
  const notes = [
    note({
      folderPaths: [projectFolder],
      id: 'nested-note',
      tags: ['work'],
      title: 'Nested note',
      updatedAtMillis: 1_700_000_000_000,
    }),
    note({ id: 'loose-note', title: 'Loose note' }),
  ].map((listed) => (overrides.scope?.type === 'plugin' ? { ...listed, provider: overrides.scope.provider } : listed));
  const tree = buildHackmdFolderTree(notes, [projectFolder]);
  const props: FolderNavigatorProps = {
    entries: tree.allNotes,
    emptyState: {
      description: 'No notes yet',
      title: 'No notes',
    },
    finderState: DEFAULT_NOTE_FINDER_STATE,
    id: 'navigator-test',
    layout: {
      collapsed: false,
      collapsedFolderIds: new Set(),
      width: 320,
    },
    actions: {
      onCopyNoteLink: vi.fn(),
      onCopyNoteMarkdownLink: vi.fn(),
      onCreate: vi.fn(),
      onCreateFolder: vi.fn(),
      onCreateFolderInside: vi.fn(),
      onCreateNoteInside: vi.fn(),
      onChooseLocalVault: vi.fn(),
      onDeleteFolder: vi.fn(),
      onDeleteNote: vi.fn(),
      onDuplicateNote: vi.fn(),
      onExportNoteMarkdown: vi.fn(),
      onFinderStateChange: vi.fn(),
      onFolderDrop: vi.fn(),
      onFolderSelect: vi.fn(),
      onFolderToggle: vi.fn(),
      onFolderRevealInFinder: vi.fn(),
      onImportMarkdown: vi.fn(),
      onRowsDrag: vi.fn(() => null),
      onStepMoves: vi.fn(),
      onFilesAdd: vi.fn(),
      onCopyItems: vi.fn(),
      onDeleteItems: vi.fn(),
      onMoveItems: vi.fn(),
      onNoteMove: vi.fn(),
      onNoteSelect: vi.fn(),
      onNoteRevealInFinder: vi.fn(),
      onOpenNote: vi.fn(),
      onOpenPalette: vi.fn(),
      onOpenSettings: vi.fn(),
      onRefresh: vi.fn(),
      onRevealNoteFolder: vi.fn(),
      onRenameFolder: vi.fn(),
    },
    scope: { label: 'Personal', type: 'personal' },
    selection: {
      selectedFolderId: UNFILED_FOLDER_ID,
      selectedNoteId: null,
    },
    status: {
      activeError: null,
      canCreate: true,
      features: getFeatures((overrides.scope?.type === 'local') ? 'vault' : 'hackmd'),
      hasLocalVault: true,
      hasToken: true,
      isCreating: false,
      isFetching: false,
      isLoading: false,
      isMovingFolder: false,
      isMovingNote: false,
      showingCachedFallback: false,
    },
    tree,
  };
  const { navigation: navigationOverrides, overlays: initialOverlays, ...propOverrides } = overrides;
  const mergedProps: FolderNavigatorProps = {
    ...props,
    ...propOverrides,
    actions: { ...props.actions, ...overrides.actions },
    emptyState: { ...props.emptyState, ...overrides.emptyState },
    layout: { ...props.layout, ...overrides.layout },
    selection: { ...props.selection, ...overrides.selection },
    status: { ...props.status, ...overrides.status },
  };
  // Read on each render of the wrapper, so a test can change it before rerender().
  const navigation: { current: WorkspaceNavigation } = {
    current: {
      platform: 'darwin',
      pinnedTeamIds: null,
      onPinnedTeamIdsChange: vi.fn(),
      scope: { type: 'personal', label: 'My Workspace' },
      teams: [],
      localVaults: [],
      onChooseLocalVault: vi.fn(),
      onSwitchLocalVault: vi.fn(),
      onScopeChange: vi.fn(),
      onOpenSettings: vi.fn(),
      ...navigationOverrides,
    },
  };

  // As a wrapper, the query client survives rerender() calls that pass only the navigator.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const overlays = createOverlayWrapper(initialOverlays);
  const view = render(
    <TooltipProvider>
      <FolderNavigator {...mergedProps} />
    </TooltipProvider>,
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <overlays.wrapper>
            <WorkspaceNavigationProvider value={navigation.current}>{children}</WorkspaceNavigationProvider>
          </overlays.wrapper>
        </QueryClientProvider>
      ),
    },
  );
  return { ...view, props: mergedProps, navigation, overlayStore: overlays.store };
}

function getFocusedTreeRowId() {
  return document.activeElement
    ?.closest('[data-folder-tree-row-id]')
    ?.getAttribute('data-folder-tree-row-id') ?? null;
}

function focusTreeRow(container: HTMLElement, rowId: string) {
  const row = container.querySelector<HTMLElement>(`[data-folder-tree-row-id="${rowId}"]`);
  const target = row?.querySelector<HTMLElement>('[data-folder-tree-primary="true"]')
    ?? row?.querySelector<HTMLElement>('button');

  expect(target).toBeTruthy();
  act(() => target?.focus());
  return target as HTMLElement;
}

describe('FolderNavigator', () => {
  // A test that turns tag grouping off doesn't leave it off for the next one.
  afterEach(() => window.localStorage.removeItem('hackdesk_tag_grouping'));

  it('keeps the mounted tree out of search keystroke renders', () => {
    const { props, rerender } = renderFolderNavigator();
    const renderCount = treeRender.mock.calls.length;
    expect(renderCount).toBeGreaterThan(0);
    for (const query of ['n', 'ne', 'nested']) {
      rerender(
        <TooltipProvider><FolderNavigator {...props} finderState={{ ...props.finderState, query }} /></TooltipProvider>,
      );
    }
    expect(treeRender).toHaveBeenCalledTimes(renderCount);
  });

  it('moves the highlighted search result from the search box and opens it with Enter', () => {
    const { props } = renderFolderNavigator({ finderState: { ...DEFAULT_NOTE_FINDER_STATE, query: 'note' } });
    const search = screen.getByPlaceholderText('Search notes');
    const results = within(screen.getByRole('list', { name: 'Search results' })).getAllByRole('listitem');
    const highlighted = () => results.findIndex(result => result.querySelector('[data-folder-tree-kind="note"]')!.id !== '');
    const status = screen.getByRole('status');
    search.focus();

    expect(highlighted()).toBe(0);
    expect(status).toHaveTextContent('Nested note, 1 of 2. Enter opens it.');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(highlighted()).toBe(1);
    expect(status).toHaveTextContent('Loose note, 2 of 2.');
    fireEvent.keyDown(search, { key: 'n', ctrlKey: true });
    expect(highlighted()).toBe(0);
    fireEvent.keyDown(search, { key: 'p', ctrlKey: true });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(search).toHaveFocus();
    expect(props.actions.onNoteSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'loose-note' }));
  });

  it('moves from an empty search box into the tree with Down', async () => {
    renderFolderNavigator();
    const search = screen.getByPlaceholderText('Search notes');
    search.focus();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'treeitem'));
  });

  it('shows every folder in the working set as its own root with its own tree', () => {
    const onOpenWorkspaceFolder = vi.fn();
    const onOpenWorkspaceNote = vi.fn();
    const bNote = note({ id: 'b-note', title: 'B note' });
    const bTree = buildHackmdFolderTree([bNote]);
    renderFolderNavigator({
      scope: { type: 'local', label: 'Work', vaultId: 'vault-a' },
      localWorkspaceName: 'Work',
      vaultFolderName: 'A',
      workspaceFolders: [
        { id: 'vault-a', label: 'A', path: '/tmp/A', active: true, vaultId: 'A', tree: buildHackmdFolderTree([]), isLoading: false, error: null },
        { id: 'vault-b', label: 'B', path: '/tmp/B', active: false, vaultId: 'B', tree: bTree, isLoading: false, error: null },
      ],
      actions: { onOpenWorkspaceFolder, onOpenWorkspaceNote },
      navigation: { activeLocalVaultId: 'vault-a' },
    });

    expect(screen.getByRole('button', { name: 'Collapse Files' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open B' })).toBeVisible();
    // B's notes are already listed; selecting one opens it through the workspace action.
    fireEvent.click(screen.getByRole('button', { name: 'B note' }));
    expect(onOpenWorkspaceNote).toHaveBeenCalledWith('vault-b', expect.objectContaining({ id: 'b-note' }));

    fireEvent.click(screen.getByRole('button', { name: 'Open B' }));
    expect(onOpenWorkspaceFolder).toHaveBeenCalledWith('vault-b', []);
  });


  it('shows another folder with its sub-folders closed unless that folder left them open', async () => {
    const onWorkspaceFolderAction = vi.fn();
    const plans = folder({ id: 'local-folder:Plans', name: 'Plans' });
    const drafts = folder({ id: 'local-folder:Drafts', name: 'Drafts' });
    const bTree = buildHackmdFolderTree([
      note({ id: 'plan', title: 'Plan', folderPaths: [plans] }),
      note({ id: 'draft', title: 'Draft', folderPaths: [drafts] }),
    ], [plans, drafts]);
    // B was open earlier with Drafts expanded; its live tree saved that under its scope.
    localStorage.setItem('hackdesk_folder_expanded:local:B', JSON.stringify(['local-folder:Drafts']));
    renderFolderNavigator({
      scope: { type: 'local', label: 'Work', vaultId: 'A' },
      localWorkspaceName: 'Work',
      vaultFolderName: 'A',
      workspaceFolders: [
        { id: 'vault-a', label: 'A', path: '/tmp/A', active: true, vaultId: 'A', tree: buildHackmdFolderTree([]), isLoading: false, error: null },
        { id: 'vault-b', label: 'B', path: '/tmp/B', active: false, vaultId: 'B', tree: bTree, isLoading: false, error: null },
      ],
      navigation: { activeLocalVaultId: 'vault-a' },
      actions: { onWorkspaceFolderAction },
    });

    expect(screen.getByRole('button', { name: 'Expand Plans' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse Drafts' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Draft' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'New note in Plans' }));
    expect(onWorkspaceFolderAction).toHaveBeenCalledWith('vault-b', ['local-folder:Plans'], 'create-note', undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Folder actions for Plans' }));
    fireEvent.click(await screen.findByText('Move to…'));
    await waitFor(() => expect(onWorkspaceFolderAction).toHaveBeenCalledWith('vault-b', ['local-folder:Plans'], 'move', undefined));

    fireEvent.click(screen.getByRole('button', { name: 'Expand Plans' }));
    expect(screen.getByRole('button', { name: 'Plan' })).toBeVisible();
    // Opening B later shows the same folders open.
    expect(JSON.parse(localStorage.getItem('hackdesk_folder_expanded:local:B') ?? '[]'))
      .toEqual(['local-folder:Drafts', 'local-folder:Plans']);
    localStorage.clear();
  });

  it('leaves the local folders out of a HackMD workspace while a local set stays open', () => {
    renderFolderNavigator({
      scope: { type: 'personal', label: 'My Workspace' },
      localWorkspaceName: 'Work',
      vaultFolderName: 'A',
      workspaceFolders: [
        { id: 'vault-a', label: 'A', path: '/tmp/A', active: true, vaultId: 'A', tree: buildHackmdFolderTree([]), isLoading: false, error: null },
        { id: 'vault-b', label: 'B', path: '/tmp/B', active: false, vaultId: 'B', tree: buildHackmdFolderTree([note({ id: 'b-note', title: 'B note' })]), isLoading: false, error: null },
      ],
      navigation: { activeLocalVaultId: 'vault-a' },
    });

    expect(document.querySelectorAll('[data-workspace-folder-id]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Open B' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'B note' })).not.toBeInTheDocument();
    // The HackMD notes show as usual under My Notes, with no local folder named beside it.
    expect(screen.getByRole('treeitem', { name: /Loose note/ })).toBeInTheDocument();
    expect(screen.queryByText('A', { exact: true })).not.toBeInTheDocument();
  });

  it('keeps the working set in its stored order whichever folder is open', () => {
    const folders = (activeId: string) => ['vault-a', 'vault-b', 'vault-c'].map((id) => ({
      id,
      label: id.slice(-1).toUpperCase(),
      path: `/tmp/${id}`,
      active: id === activeId,
      vaultId: null,
      tree: buildHackmdFolderTree([]),
      isLoading: false,
      error: null,
    }));
    const sectionOrder = () => Array.from(document.querySelectorAll<HTMLElement>('[data-workspace-folder-id]'))
      .map((section) => section.dataset.workspaceFolderId);
    const { props, navigation, rerender } = renderFolderNavigator({
      scope: { type: 'local', label: 'Work', vaultId: 'vault-a' },
      localWorkspaceName: 'Work',
      vaultFolderName: 'A',
      workspaceFolders: folders('vault-a'),
      navigation: { activeLocalVaultId: 'vault-a' },
    });
    expect(sectionOrder()).toEqual(['vault-a', 'vault-b', 'vault-c']);

    navigation.current = { ...navigation.current, activeLocalVaultId: 'vault-c' };
    rerender(
      <TooltipProvider>
        <FolderNavigator
          {...props}
          scope={{ type: 'local', label: 'Work', vaultId: 'vault-c' }}
          vaultFolderName="C"
          workspaceFolders={folders('vault-c')}
        />
      </TooltipProvider>,
    );
    expect(sectionOrder()).toEqual(['vault-a', 'vault-b', 'vault-c']);
  });

  it('moves a folder of the working set with Alt+Arrow keys', () => {
    const onReorderWorkspaceFolders = vi.fn();
    renderFolderNavigator({
      scope: { type: 'local', label: 'Work', vaultId: 'vault-a' },
      localWorkspaceName: 'Work',
      vaultFolderName: 'A',
      workspaceFolders: ['vault-a', 'vault-b', 'vault-c'].map((id) => ({
        id,
        label: id.slice(-1).toUpperCase(),
        path: `/tmp/${id}`,
        active: id === 'vault-a',
        vaultId: null,
        tree: buildHackmdFolderTree([]),
        isLoading: false,
        error: null,
      })),
      actions: { onReorderWorkspaceFolders },
      navigation: { activeLocalVaultId: 'vault-a' },
    });

    fireEvent.keyDown(screen.getByRole('button', { name: 'Open C' }), { key: 'ArrowUp', altKey: true });
    expect(onReorderWorkspaceFolders).toHaveBeenLastCalledWith(['vault-a', 'vault-c', 'vault-b']);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Hide A notes' }), { key: 'ArrowDown', altKey: true });
    expect(onReorderWorkspaceFolders).toHaveBeenLastCalledWith(['vault-b', 'vault-a', 'vault-c']);
    // The first folder has nowhere to go up to.
    onReorderWorkspaceFolders.mockClear();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Hide A notes' }), { key: 'ArrowUp', altKey: true });
    expect(onReorderWorkspaceFolders).not.toHaveBeenCalled();
  });

  it('renders loading skeleton while notes load', () => {
    renderFolderNavigator({ status: { isLoading: true } });

    expect(screen.getByRole('status', { name: 'Loading notes' })).toHaveAttribute('aria-busy', 'true');
  });

  it('leaves the header without a bare note count', () => {
    renderFolderNavigator();
    // The tree shows the notes; the header names a count only for search results.
    expect(screen.queryByText('2 notes')).not.toBeInTheDocument();
  });

  it('shows token setup actions when HackMD token is missing', () => {
    const tree = buildHackmdFolderTree([]);
    const onOpenSettings = vi.fn();
    renderFolderNavigator({
      entries: [],
      emptyState: {
        description: 'Add an API token to load your notes and teams.',
        title: 'Connect HackMD',
      },
      actions: { onOpenSettings },
      status: { hasToken: false },
      tree,
    });

    expect(screen.getByRole('heading', { name: 'Connect HackMD' })).toBeInTheDocument();
    expect(screen.getByText('Add an API token to load your notes and teams.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Configure HackMD API Token' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Configure Token' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Configure Token' }));

    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it('shows the local folder empty state when Local Vault is not configured', () => {
    const tree = buildHackmdFolderTree([]);
    const onChooseLocalVault = vi.fn();
    renderFolderNavigator({
      entries: [],
      emptyState: {
        description: 'Choose a folder to store plain Markdown notes on this device.',
        title: 'Open a local folder',
      },
      actions: { onChooseLocalVault },
      scope: { label: 'Local Vault', type: 'local' },
      status: { hasLocalVault: false },
      tree,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open Local Vault' }));

    expect(screen.getByRole('heading', { name: 'Open a local folder' })).toBeInTheDocument();
    expect(screen.queryByText('Create your local vault')).not.toBeInTheDocument();
    expect(screen.getByText('Choose a folder to store plain Markdown notes on this device.')).toBeInTheDocument();
    expect(onChooseLocalVault).toHaveBeenCalledOnce();
  });

  it('lists Local Vault files that were not loaded, and why', () => {
    const skippedFiles = [
      { relativePath: 'Archive/Huge.md', reason: 'Larger than 10 MiB' },
      { relativePath: 'Big.md', reason: 'Larger than 10 MiB' },
    ];
    const { rerender, props } = renderFolderNavigator({
      scope: { label: 'Local Vault', type: 'local' },
      status: { skippedFiles },
    });

    expect(screen.getByText('2 files were not loaded.').closest('[role="status"]')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Files not loaded' });
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Archive/Huge.md — Larger than 10 MiB',
      'Big.md — Larger than 10 MiB',
    ]);

    rerender(
      <TooltipProvider>
        <FolderNavigator {...props} status={{ ...props.status, skippedFiles: [] }} />
      </TooltipProvider>,
    );
    expect(screen.queryByRole('list', { name: 'Files not loaded' })).not.toBeInTheDocument();
  });

  it('forwards finder query changes through the navigator shell', () => {
    const onFinderStateChange = vi.fn();
    renderFolderNavigator({ actions: { onFinderStateChange } });

    fireEvent.change(screen.getByPlaceholderText('Search notes'), {
      target: { value: 'nested' },
    });

    expect(onFinderStateChange).toHaveBeenCalledWith({
      ...DEFAULT_NOTE_FINDER_STATE,
      query: 'nested',
    });
  });

  it("shows where a note's text matched, and how much of HackMD the search covered", () => {
    renderFolderNavigator({
      finderState: { ...DEFAULT_NOTE_FINDER_STATE, query: 'budget' },
      textSearch: { matches: new Map([['loose-note', '…the \u0001budget\u0002 for Q3…']]), indexedCount: 4, source: 'hackmd' },
    });
    const highlight = screen.getByText('budget', { selector: 'mark' });
    expect(highlight.closest('[data-note-id]')).toHaveAttribute('data-note-id', 'loose-note');
    expect(screen.getByText("Searched the text of 4 notes you've opened.")).toBeInTheDocument();
  });

  it('clears search and filters with Escape before returning focus to the tree', async () => {
    const onFinderStateChange = vi.fn();
    const queryView = renderFolderNavigator({
      actions: { onFinderStateChange },
      finderState: {
        ...DEFAULT_NOTE_FINDER_STATE,
        query: 'nested',
      },
    });

    const queryInput = screen.getByPlaceholderText('Search notes');
    queryInput.focus();
    fireEvent.keyDown(queryInput, { key: 'Escape' });

    expect(onFinderStateChange).toHaveBeenCalledWith(DEFAULT_NOTE_FINDER_STATE);

    queryView.unmount();
    onFinderStateChange.mockClear();
    const filterView = renderFolderNavigator({
      actions: { onFinderStateChange },
      finderState: {
        ...DEFAULT_NOTE_FINDER_STATE,
        tagFilters: ['work'],
      },
    });

    const filterInput = screen.getByPlaceholderText('Search notes');
    filterInput.focus();
    fireEvent.keyDown(filterInput, { key: 'Escape' });

    expect(onFinderStateChange).toHaveBeenCalledWith(DEFAULT_NOTE_FINDER_STATE);

    filterView.unmount();
    const treeView = renderFolderNavigator();
    const emptyInput = screen.getByPlaceholderText('Search notes');
    emptyInput.focus();
    fireEvent.keyDown(emptyInput, { key: 'Escape' });

    await waitFor(() => {
      expect(getFocusedTreeRowId()).toBe('workspace:root');
    });

    treeView.unmount();
  });

  it('keeps tree notes to one line; the hover card carries the full title, folder and tags', () => {
    renderFolderNavigator();

    const nested = screen.getByRole('treeitem', { name: 'Nested note' });
    expect(nested).not.toHaveTextContent('work');
    expect(nested).not.toHaveTextContent('Projects');
    expect(screen.getByRole('treeitem', { name: 'Loose note' })).not.toHaveTextContent('loose-note');

    const { container } = render(<NoteSummaryCard entry={{
      note: note({ id: 'card-note', title: 'A long nested note title', tags: ['work'], updatedAtMillis: Date.UTC(2026, 9, 15) }),
      folderLabel: 'Projects',
      folderPath: [],
    }} />);
    const card = within(container);
    expect(card.getByText('A long nested note title')).toBeInTheDocument();
    expect(card.getByText('Projects')).toBeInTheDocument();
    expect(card.getByText('work')).toBeInTheDocument();
    expect(card.getByText(/^Edited /)).toBeInTheDocument();
  });

  it('keeps the header to the workspace switcher, with no action buttons', () => {
    renderFolderNavigator();

    // Folder actions are in context menus and the palette is a keyboard path, so nothing else here.
    expect(screen.queryByRole('toolbar', { name: 'Note navigator actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Navigator actions' })).not.toBeInTheDocument();
  });

  it('creates from the workspace row: New Note at the top level, and the other ways in its context menu', async () => {
    window.localStorage.clear();
    const onCreateNoteInside = vi.fn();
    const onImportMarkdown = vi.fn();
    renderFolderNavigator({ actions: { onCreateNoteInside, onImportMarkdown } });

    const root = screen.getByRole('treeitem', { name: 'My Notes' }).closest('[data-folder-tree-kind="root"]') as HTMLElement;
    fireEvent.click(within(root).getByRole('button', { name: 'New Note' }));
    expect(onCreateNoteInside).toHaveBeenCalledWith(null);

    fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'My Notes' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Import Markdown Note/ }));
    await vi.waitFor(() => expect(onImportMarkdown).toHaveBeenCalledTimes(1));
  });

  it('hides New Note where the workspace cannot take notes', () => {
    window.localStorage.clear();
    renderFolderNavigator({ status: { canCreate: false } });
    const root = screen.getByRole('treeitem', { name: 'My Notes' }).closest('[data-folder-tree-kind="root"]') as HTMLElement;
    expect(within(root).queryByRole('button', { name: 'New Note' })).not.toBeInTheDocument();
  });

  it('pins Trash above the account row, outside the tree', () => {
    window.hackdeskAPI = {
      providers: { call: callFakeHackmd({ listTrash: async () => [] }) },
    } as unknown as NonNullable<typeof window.hackdeskAPI>;
    const { overlayStore } = renderFolderNavigator({
      trash: { onOpenNote: vi.fn(), scope: { type: 'personal', label: 'My Workspace' } },
    });

    const tree = screen.getByTestId('folder-navigator-tree');
    const trashRow = screen.getByTestId('sidebar-trash-row');
    expect(tree).not.toContainElement(trashRow);
    fireEvent.click(within(trashRow).getByRole('button', { name: 'My Trash' }));
    expect(overlayStore.getState().trash).toBe(true);
    delete window.hackdeskAPI;
  });

  it('places History beside Trash and opens the history view', () => {
    const { overlayStore } = renderFolderNavigator({ trash: { onOpenNote: vi.fn(), scope: { type: 'personal', label: 'My Workspace' } } });
    const history = screen.getByRole('button', { name: 'History' });
    expect(screen.getByTestId('sidebar-destinations')).toContainElement(history);
    expect(screen.getByTestId('sidebar-destinations')).toContainElement(screen.getByTestId('sidebar-trash-row'));
    fireEvent.click(history);
    expect(overlayStore.getState().history).toBe(true);
  });

  it('shows History and Trash only where a workspace has them', () => {
    const scope = { type: 'local', label: 'Notes' } as const;
    const { unmount } = renderFolderNavigator({ scope });
    expect(screen.queryByTestId('sidebar-destinations')).not.toBeInTheDocument();
    unmount();
    renderFolderNavigator({ scope, trash: { onOpenNote: vi.fn(), scope } });
    expect(screen.getByTestId('sidebar-trash-row')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'History' })).not.toBeInTheDocument();
  });

  it('shows History as a sidebar view with Back while keeping the workspace', async () => {
    window.hackdeskAPI = { providers: { call: callFakeHackmd({ listHistory: async () => ({ source: 'remote', data: [note({ id: 'recent', title: 'Recent note' }), note({ id: 'alpha', title: 'Alpha' })] }) }) } } as unknown as NonNullable<typeof window.hackdeskAPI>;
    const { navigation, overlayStore } = renderFolderNavigator({ overlays: { history: true } });
    expect(screen.getByRole('button', { name: 'Switch workspace, current: My Workspace' })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Recent note' })).toBeVisible();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'View options' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Title A-Z' }));
    expect(within(screen.getByRole('list', { name: 'Recently opened notes' })).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Alpha', 'Recent note']);
    fireEvent.click(screen.getByRole('button', { name: 'Back to notes' }));
    expect(overlayStore.getState().history).toBe(false);
    expect(navigation.current.onScopeChange).not.toHaveBeenCalled();
    delete window.hackdeskAPI;
  });

  it('shows Trash in place of the tree, with a way back', async () => {
    const { overlayStore } = renderFolderNavigator({
      trash: { onOpenNote: vi.fn(), scope: { type: 'personal', label: 'My Workspace' } },
      overlays: { trash: true },
    });

    expect(screen.getByText('Trash')).toBeInTheDocument();
    expect(screen.queryByRole('tree')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to notes' }));
    expect(overlayStore.getState().trash).toBe(false);
  });

  it('keeps search as a header icon that opens across the row, and View options on the workspace row', () => {
    renderFolderNavigator();

    const search = screen.getByPlaceholderText('Search notes');
    const field = search.closest('label')!;
    expect(field).not.toHaveAttribute('data-search-open');
    fireEvent.focus(search);
    expect(field).toHaveAttribute('data-search-open', 'true');
    fireEvent.blur(search);
    expect(field).not.toHaveAttribute('data-search-open');

    // With nothing changed, the one View options button sits on the workspace root row.
    const root = screen.getByRole('treeitem', { name: 'My Notes' }).closest('[data-folder-tree-kind="root"]')!;
    expect(within(root as HTMLElement).getByRole('button', { name: 'View options' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'View options' })).toHaveLength(1);
  });

  it('uses one root control to expand or collapse all folders', () => {
    const onExpandAllFolders = vi.fn();
    const onCollapseAllFolders = vi.fn();
    const { props, rerender } = renderFolderNavigator({
      actions: { onExpandAllFolders, onCollapseAllFolders },
      layout: { collapsedFolderIds: new Set(['projects']) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Expand all folders' }));
    expect(onExpandAllFolders).toHaveBeenCalledOnce();
    rerender(<TooltipProvider><FolderNavigator {...props} layout={{ ...props.layout, collapsedFolderIds: new Set() }} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all folders' }));
    expect(onCollapseAllFolders).toHaveBeenCalledOnce();
  });

  it('offers hidden files in local View options', async () => {
    window.localStorage.removeItem('hackdesk_show_hidden_files');
    renderFolderNavigator({ scope: { type: 'local', label: 'Vault' } });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'View options' }));
    const item = await screen.findByRole('menuitemcheckbox', { name: 'Show hidden files and folders' });
    expect(item).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(item);
    expect(window.localStorage.getItem('hackdesk_show_hidden_files')).toBe('true');
    window.localStorage.removeItem('hackdesk_show_hidden_files');
  });

  it('keeps the folders when only the sort or the search scope changes', () => {
    renderFolderNavigator({ finderState: { ...DEFAULT_NOTE_FINDER_STATE, sortMode: 'title-asc', searchScope: 'current-folder' } });

    expect(screen.getByRole('treeitem', { name: 'My Notes' })).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: 'Projects' })).toBeInTheDocument();
    // Its badge still counts what differs from the default (the tooltip says so too).
    expect(screen.getByRole('button', { name: 'View options' })).toHaveTextContent('2');
    expect(screen.queryByText(/^\d+ results?$/)).not.toBeInTheDocument();
  });

  it('moves View options and the result count to the list header when a filter applies', () => {
    renderFolderNavigator({ finderState: { ...DEFAULT_NOTE_FINDER_STATE, tagFilters: ['work'] } });

    expect(screen.queryByRole('treeitem', { name: 'My Notes' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View options' })).toHaveTextContent('1');
    expect(screen.getByText(/^\d+ results?$/)).toBeInTheDocument();
  });

  it('offers no permission filters in a local folder', async () => {
    renderFolderNavigator({ scope: { type: 'local', label: 'Notes' } });
    fireEvent.pointerDown(screen.getAllByRole('button', { name: 'View options' })[0]);
    const menu = await screen.findByRole('menu');
    expect(menu).toHaveTextContent('Sort');
    expect(menu).not.toHaveTextContent('Read Permission');
    expect(menu).not.toHaveTextContent('Write Permission');
    expect(menu).not.toHaveTextContent('Group by Tag');
    expect(menu).toHaveTextContent('Show hidden files and folders');
  });

  it('holds scope, sort, permissions and tags in View options, and counts what differs from the default', async () => {
    const onFinderStateChange = vi.fn();
    renderFolderNavigator({
      actions: { onFinderStateChange },
      finderState: { ...DEFAULT_NOTE_FINDER_STATE, sortMode: 'title-asc', tagFilters: ['existing'] },
    });
    const trigger = screen.getByRole('button', { name: 'View options' });
    expect(trigger).toHaveTextContent('2');

    fireEvent.pointerDown(trigger);
    const menu = await screen.findByRole('menu');
    for (const section of ['Search In', 'Sort', 'Read Permission', 'Write Permission', 'Tags']) expect(menu).toHaveTextContent(section);
    expect(menu).not.toHaveTextContent('Show hidden files and folders');
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /^work/ }));

    expect(onFinderStateChange).toHaveBeenCalledWith({
      ...DEFAULT_NOTE_FINDER_STATE,
      sortMode: 'title-asc',
      searchScope: 'workspace',
      tagFilters: ['existing', 'work'],
    });
  });

  it('returns focus to the View options button when its menu closes', async () => {
    renderFolderNavigator();

    const trigger = screen.getByRole('button', { name: 'View options' });
    await expectMenuReturnsFocus(trigger, (menu) => {
      fireEvent.keyDown(menu, { key: 'Escape' });
    });
  });

  it('collapses to zero width, keeping its contents mounted but out of reach so the width can animate', () => {
    const { container } = renderFolderNavigator({
      layout: { collapsed: true },
    });

    expect(container.firstElementChild).toHaveStyle({ '--panel-width': '0px' });
    expect(container.firstElementChild).toHaveAttribute('inert');
    expect(screen.queryByRole('button', { name: 'Expand note navigator' })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search notes').closest('[inert]')).toBe(container.firstElementChild);
  });

  it('keeps folder toggle and note select callbacks wired', () => {
    const onFolderToggle = vi.fn();
    const onNoteSelect = vi.fn();
    renderFolderNavigator({ actions: { onFolderToggle, onNoteSelect } });

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Projects' }));
    fireEvent.click(screen.getByRole('treeitem', { name: 'Nested note' }));

    expect(onFolderToggle).toHaveBeenCalledWith('projects');
    expect(onNoteSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'nested-note' }));
  });

  it('tells which rows of a workspace of files the pointer drags, until the drag ends', async () => {
    const stop = vi.fn();
    const onRowsDrag = vi.fn(() => stop);
    const drag = (name: string) => {
      fireEvent.pointerDown(screen.getByRole('treeitem', { name }), { button: 0, isPrimary: true, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(document, { clientX: 30, clientY: 10 });
    };
    renderFolderNavigator({ scope: { type: 'local', label: 'Work', vaultId: 'vault-a' }, actions: { onRowsDrag } });
    drag('Loose note');
    expect(onRowsDrag).toHaveBeenCalledExactlyOnceWith({ notes: [expect.objectContaining({ id: 'loose-note' })], folders: [] });
    expect(stop).not.toHaveBeenCalled();
    fireEvent.pointerUp(document);
    expect(stop).toHaveBeenCalledOnce();

    drag('Projects');
    expect(onRowsDrag).toHaveBeenLastCalledWith({ notes: [], folders: [expect.objectContaining({ id: 'projects' })] });
    fireEvent.pointerCancel(document);
    expect(stop).toHaveBeenCalledTimes(2);

    // HackMD notes are no files.
    cleanup();
    onRowsDrag.mockClear();
    renderFolderNavigator({ actions: { onRowsDrag } });
    drag('Loose note');
    expect(onRowsDrag).not.toHaveBeenCalled();
    fireEvent.pointerCancel(document);
    // dnd-kit takes the click after a drag for 50 ms, which would be one of the next test.
    await new Promise((resolve) => { setTimeout(resolve, 60); });
  });

  it('keeps busy folder drag handles focusable but non-draggable', () => {
    const onFolderSelect = vi.fn();
    renderFolderNavigator({
      actions: { onFolderSelect },
      status: { isMovingFolder: true },
    });

    const dragHandle = screen.getByRole('button', { name: 'Drag Projects' });
    dragHandle.focus();

    expect(document.activeElement).toBe(dragHandle);
    expect(dragHandle).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(screen.getByRole('treeitem', { name: 'Projects' }));

    expect(onFolderSelect).toHaveBeenCalledWith('projects');
  });

  it('keeps folder and note icons in one column, with the arrow in the folder icon slot and no hover grip', () => {
    renderFolderNavigator();

    // The folder's icon slot is its expand/collapse control: the glyph, turning into the arrow on hover.
    const toggle = screen.getByRole('button', { name: 'Collapse Projects' });
    expect(toggle.querySelector('[data-folder-glyph]')).toBeInTheDocument();
    expect(toggle.querySelector('.lucide-chevron-right')).toBeInTheDocument();
    // Rows drag from anywhere, so hovering shows no grip. The folder's drag button floats beside
    // its icon for the keyboard and shows only while it has keyboard focus.
    const folderHandle = screen.getByRole('button', { name: 'Drag Projects' });
    expect(folderHandle.className).toContain('absolute');
    expect(folderHandle.className).toContain('focus-visible:opacity-100');
    expect(folderHandle.className).not.toContain('group-hover/entity-row:opacity-100');
    const noteHandle = screen.getByRole('button', { name: 'Drag Nested note' });
    expect(noteHandle.querySelector('.lucide-file-text')).toBeInTheDocument();
    expect(noteHandle.querySelector('.lucide-grip-vertical')).not.toBeInTheDocument();
  });

  it('shows a compact note date with the full value in its tooltip', () => {
    const { container } = renderFolderNavigator();
    const date = container.querySelector('[data-note-id="nested-note"] time');

    expect(date).toHaveAttribute('datetime', new Date(1_700_000_000_000).toISOString());
    expect(date).toHaveAttribute('title');
    expect(date?.parentElement).toHaveClass('note-row-date');
    expect(date?.textContent).not.toContain(':');
  });

  it('marks the selected tree row without changing selection on focus', () => {
    renderFolderNavigator({
      selection: {
        selectedFolderId: 'projects',
        selectedNoteId: 'nested-note',
      },
    });

    const selectedNote = screen.getByRole('treeitem', { name: 'Nested note' });

    expect(selectedNote).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('treeitem', { name: 'Projects' })).toHaveAttribute('aria-selected', 'false');
    expect(selectedNote).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(selectedNote, { key: 'ArrowDown' });
    expect(selectedNote).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('treeitem', { name: 'Loose note' })).toHaveAttribute('aria-selected', 'false');
  });

  it.each([
    ['the open note', { selectedFolderId: 'projects', selectedNoteId: 'nested-note' }, 'Nested note'],
    ['the open note while no folder is selected', { selectedFolderId: null, selectedNoteId: 'nested-note' }, 'Nested note'],
    ['a folder without the open note', { selectedFolderId: 'projects', selectedNoteId: 'loose-note' }, 'Projects'],
    ['a folder while no note is open', { selectedFolderId: 'projects', selectedNoteId: null }, 'Projects'],
    ['nothing while the top level is selected and the open note is in a folder', { selectedFolderId: UNFILED_FOLDER_ID, selectedNoteId: 'nested-note' }, undefined],
  ])('highlights %s, and no other row', (_, selection, highlighted) => {
    const { container } = renderFolderNavigator({ selection });
    const rows = Array.from(container.querySelectorAll('[data-folder-tree-row-id] .bg-background-selected-solid'));
    expect(rows.map((row) => row.querySelector('[role="treeitem"]')?.getAttribute('aria-label'))).toEqual(highlighted ? [highlighted] : []);
  });

  it('uses tree semantics for folders while finder results remain a list', () => {
    renderFolderNavigator();

    expect(screen.getByRole('tree', { name: 'Folders and notes' })).toBeInTheDocument();

    renderFolderNavigator({
      finderState: {
        ...DEFAULT_NOTE_FINDER_STATE,
        query: 'note',
      },
    });

    expect(screen.getByRole('list', { name: 'Search results' })).toBeInTheDocument();
  });

  it('announces hierarchy, place among siblings and expanded state', () => {
    // The flat root notes, so the levels below are the folder tree's alone.
    window.localStorage.setItem('hackdesk_tag_grouping', 'false');
    renderFolderNavigator();
    const tree = screen.getByRole('tree', { name: 'Folders and notes' });
    const items = within(tree).getAllByRole('treeitem');
    expect(items.filter(item => item.tabIndex === 0)).toHaveLength(1);
    const workspaceRoot = within(tree).getByRole('treeitem', { name: 'My Notes' });
    expect(workspaceRoot).toHaveAttribute('aria-level', '1');
    expect(workspaceRoot).toHaveAttribute('aria-expanded', 'true');
    const projects = within(tree).getByRole('treeitem', { name: 'Projects' });
    expect(projects).toHaveAttribute('aria-level', '2');
    expect(projects).toHaveAttribute('aria-expanded', 'true');
    const owned = projects.getAttribute('aria-owns')!.split(' ').map(id => document.getElementById(id)!);
    expect(owned[0]).toHaveAccessibleName('Collapse Projects');
    expect(owned[1]).toHaveAccessibleName('Drag Projects');
    // The rows are a flat list, so each says its own level and place.
    expect(projects).toHaveAttribute('aria-posinset', '1');
    expect(projects).toHaveAttribute('aria-setsize', '2');
    const nested = within(tree).getByRole('treeitem', { name: 'Nested note' });
    expect(nested).toHaveAttribute('aria-level', '3');
    expect(nested).toHaveAttribute('aria-posinset', '1');
    expect(nested).toHaveAttribute('aria-setsize', '1');
    expect(nested).not.toHaveAttribute('aria-expanded');
    const loose = within(tree).getByRole('treeitem', { name: 'Loose note' });
    expect(loose).toHaveAttribute('aria-level', '2');
    expect(loose).toHaveAttribute('aria-posinset', '2');
  });

  it('returns a hidden child focus to its collapsed parent', () => {
    const { container, props, rerender } = renderFolderNavigator();
    focusTreeRow(container, 'note:nested-note');
    rerender(<TooltipProvider><FolderNavigator {...props} layout={{ ...props.layout, collapsedFolderIds: new Set(['projects']) }} /></TooltipProvider>);
    const parent = screen.getByRole('treeitem', { name: 'Projects' });
    expect(parent).toHaveFocus();
    expect(parent).toHaveAttribute('tabindex', '0');
    expect(parent).toHaveAttribute('aria-expanded', 'false');
    expect(props.actions.onNoteSelect).not.toHaveBeenCalled();
  });

  it('returns from the search box to the closed folder that hides the open note', () => {
    const { container, props, rerender } = renderFolderNavigator({ selection: { selectedFolderId: 'projects', selectedNoteId: 'nested-note' } });
    focusTreeRow(container, 'note:nested-note');
    rerender(<TooltipProvider><FolderNavigator {...props} layout={{ ...props.layout, collapsedFolderIds: new Set(['projects']) }} /></TooltipProvider>);
    const search = container.querySelector<HTMLInputElement>('input[name="noteSearch"]')!;
    act(() => search.focus());
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(getFocusedTreeRowId()).toBe('folder:projects');
  });

  it('places the roving tree node before its keyboard-accessible row controls', () => {
    const { container } = renderFolderNavigator();
    for (const [rowId, name] of [['folder:projects', 'Projects'], ['note:nested-note', 'Nested note']]) {
      const node = focusTreeRow(container, rowId);
      const row = node.closest('[data-folder-tree-row-id]')!;
      const stops = Array.from(row.querySelectorAll<HTMLElement>('[tabindex="0"]'));
      expect(stops[0]).toBe(node);
      expect(stops.some((stop) => stop.getAttribute('aria-label') === `Drag ${name}`)).toBe(true);
    }
  });

  it('moves left from a note to its parent', () => {
    const { container } = renderFolderNavigator();
    const note = focusTreeRow(container, 'note:nested-note');
    fireEvent.keyDown(note, { key: 'ArrowLeft' });
    expect(getFocusedTreeRowId()).toBe('folder:projects');
  });

  it('leaves drag-handle arrows and IME input to their existing handlers', () => {
    renderFolderNavigator();
    const handle = screen.getByRole('button', { name: 'Drag Projects' });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(handle).toHaveFocus();
    const projects = screen.getByRole('treeitem', { name: 'Projects' });
    act(() => projects.focus());
    fireEvent.keyDown(projects, { key: 'n', isComposing: true });
    expect(projects).toHaveFocus();
  });

  it('moves focus through visible tree rows with arrow keys and Ctrl+N/P', () => {
    window.localStorage.setItem('hackdesk_tag_grouping', 'false');
    const { container } = renderFolderNavigator();
    const root = focusTreeRow(container, 'workspace:root');

    fireEvent.keyDown(root, { key: 'ArrowDown' });
    expect(getFocusedTreeRowId()).toBe('folder:projects');

    const projects = focusTreeRow(container, 'folder:projects');
    fireEvent.keyDown(projects, { key: 'ArrowDown' });
    expect(getFocusedTreeRowId()).toBe('note:nested-note');

    fireEvent.keyDown(document.activeElement ?? projects, { ctrlKey: true, key: 'n' });
    expect(getFocusedTreeRowId()).toBe('note:loose-note');

    fireEvent.keyDown(document.activeElement ?? projects, { ctrlKey: true, key: 'p' });
    expect(getFocusedTreeRowId()).toBe('note:nested-note');

    fireEvent.keyDown(document.activeElement ?? projects, { key: 'ArrowUp' });
    expect(getFocusedTreeRowId()).toBe('folder:projects');
  });

  it('moves focus to first and last visible tree rows with Home and End', () => {
    const { container } = renderFolderNavigator({
      trash: { onOpenNote: vi.fn(), scope: { type: 'personal', label: 'My Workspace' } },
    });
    const projects = focusTreeRow(container, 'folder:projects');

    fireEvent.keyDown(projects, { key: 'End' });
    expect(getFocusedTreeRowId()).toBe('note:loose-note');

    fireEvent.keyDown(document.activeElement ?? projects, { key: 'Home' });
    expect(getFocusedTreeRowId()).toBe('workspace:root');
  });

  it('expands and collapses folders with right and left arrows', () => {
    const onFolderToggle = vi.fn();
    const { container } = renderFolderNavigator({
      actions: { onFolderToggle },
      layout: { collapsedFolderIds: new Set(['projects']) },
    });
    const projects = focusTreeRow(container, 'folder:projects');

    fireEvent.keyDown(projects, { key: 'ArrowRight' });
    expect(onFolderToggle).toHaveBeenCalledWith('projects');

    const expanded = renderFolderNavigator({ actions: { onFolderToggle } });
    const expandedProjects = focusTreeRow(expanded.container, 'folder:projects');

    fireEvent.keyDown(expandedProjects, { key: 'ArrowRight' });
    expect(getFocusedTreeRowId()).toBe('note:nested-note');

    expandedProjects.focus();
    fireEvent.keyDown(expandedProjects, { key: 'ArrowLeft' });
    expect(onFolderToggle).toHaveBeenCalledWith('projects');
  });

  it('activates the focused folder or note with Enter', () => {
    const onFolderSelect = vi.fn();
    const onNoteSelect = vi.fn();
    const { container } = renderFolderNavigator({ actions: { onFolderSelect, onNoteSelect } });
    const projects = focusTreeRow(container, 'folder:projects');

    fireEvent.keyDown(projects, { key: 'Enter' });
    expect(onFolderSelect).toHaveBeenCalledWith('projects');

    const nestedNote = focusTreeRow(container, 'note:nested-note');
    fireEvent.keyDown(nestedNote, { key: 'Enter' });

    expect(onNoteSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'nested-note' }));
  });

  it('moves focus with typeahead without selecting or opening rows', () => {
    const onFolderSelect = vi.fn();
    const onNoteSelect = vi.fn();
    const { container } = renderFolderNavigator({ actions: { onFolderSelect, onNoteSelect } });
    const root = focusTreeRow(container, 'note:loose-note');

    fireEvent.keyDown(root, { key: 'p' });
    expect(getFocusedTreeRowId()).toBe('folder:projects');

    fireEvent.keyDown(document.activeElement ?? root, { key: 'r' });
    expect(getFocusedTreeRowId()).toBe('folder:projects');
    expect(onFolderSelect).not.toHaveBeenCalled();
    expect(onNoteSelect).not.toHaveBeenCalled();
  });

  it('resets the typeahead buffer after the timeout', () => {
    vi.useFakeTimers();
    try {
      const { container } = renderFolderNavigator();
      const root = focusTreeRow(container, 'note:loose-note');

      fireEvent.keyDown(root, { key: 'p' });
      expect(getFocusedTreeRowId()).toBe('folder:projects');

      act(() => {
        vi.advanceTimersByTime(701);
      });

      fireEvent.keyDown(document.activeElement ?? root, { key: 'l' });
      expect(getFocusedTreeRowId()).toBe('note:loose-note');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps typeahead limited to visible rows', () => {
    const { container } = renderFolderNavigator({
      layout: { collapsedFolderIds: new Set(['projects']) },
    });
    const root = focusTreeRow(container, 'note:loose-note');

    fireEvent.keyDown(root, { key: 'n' });

    expect(getFocusedTreeRowId()).toBe('note:loose-note');
    expect(container.querySelector('[data-folder-tree-row-id="note:nested-note"]')).not.toBeInTheDocument();
    expect(screen.queryByText('Nested note')).not.toBeInTheDocument();
  });

  it('does not intercept typing in navigator inputs', () => {
    const { container } = renderFolderNavigator();
    const searchInput = screen.getByPlaceholderText('Search notes');

    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: 'p' });

    expect(container.querySelector('[data-folder-tree-row-id="folder:projects"]')).toBeInTheDocument();
    expect(document.activeElement).toBe(searchInput);
  });

  it('runs focused row keyboard commands through existing actions', () => {
    const onCreateNoteInside = vi.fn();
    const onDeleteFolder = vi.fn();
    const onDeleteNote = vi.fn();
    const onOpenNote = vi.fn();
    const onRenameFolder = vi.fn();
    const { container } = renderFolderNavigator({
      actions: {
        onCreateNoteInside,
        onDeleteFolder,
        onDeleteNote,
        onOpenNote,
        onRenameFolder,
      },
    });
    const projects = focusTreeRow(container, 'folder:projects');

    fireEvent.keyDown(projects, { key: 'N', metaKey: true, shiftKey: true });
    expect(onCreateNoteInside).toHaveBeenCalledWith('projects');

    fireEvent.keyDown(projects, { key: 'F2' });
    expect(onRenameFolder).toHaveBeenCalledWith('projects');

    fireEvent.keyDown(projects, { key: 'Backspace', metaKey: true });
    expect(onDeleteFolder).toHaveBeenCalledWith('projects');

    const nestedNote = focusTreeRow(container, 'note:nested-note');
    fireEvent.keyDown(nestedNote, { key: 'Enter', metaKey: true });
    expect(onOpenNote).toHaveBeenCalledWith(expect.objectContaining({ id: 'nested-note' }));

    fireEvent.keyDown(nestedNote, { key: 'N', ctrlKey: true, shiftKey: true });
    expect(onCreateNoteInside).toHaveBeenCalledWith('projects');

    fireEvent.keyDown(nestedNote, { key: 'Backspace', ctrlKey: true });
    expect(onDeleteNote).toHaveBeenCalledWith(expect.objectContaining({ id: 'nested-note' }));
  });

  describe('of a plugin', () => {
    const scope = { type: 'plugin', label: 'Box', provider: 'box' } as const;
    const menuItems = async (row: HTMLElement) => {
      fireEvent.contextMenu(row);
      const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      return items;
    };
    const changes = () => ({
      onCreate: vi.fn(), onCreateFolder: vi.fn(), onCreateNoteInside: vi.fn(), onCreateFolderInside: vi.fn(), onDeleteFolder: vi.fn(), onDeleteNote: vi.fn(),
      onRenameFolder: vi.fn(), onRenameFolderInline: vi.fn(), onFolderDrop: vi.fn(), onNoteMove: vi.fn(), onMoveFolderRequest: vi.fn(), onMoveNoteRequest: vi.fn(), onDuplicateNote: vi.fn(),
    });
    const pressAll = (row: HTMLElement) => {
      for (const key of [
        { key: 'N', metaKey: true, shiftKey: true }, { key: 'F2' }, { key: 'Backspace', metaKey: true }, { key: 'ArrowUp', altKey: true }, { key: 'ArrowDown', altKey: true },
      ]) fireEvent.keyDown(row, key);
    };

    it('offers only what the plugin can do', async () => {
      const actions = changes();
      const { container } = renderFolderNavigator({ scope, actions, status: { features: [] } });
      expect(screen.getByRole('treeitem', { name: 'Box' })).toBeVisible();
      expect(screen.queryByText('No date')).toBeNull();
      for (const name of [/^New Note/, /^New Folder/, /^Drag /]) expect(screen.queryByRole('button', { name })).toBeNull();
      const items = await menuItems(screen.getByRole('treeitem', { name: /^Nested note/ }));
      expect(items.join()).not.toMatch(/Move|Delete|Duplicate|Trash|Copy Link|Finder/);
      fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Projects' }));
      expect(screen.queryByRole('menu')).toBeNull();
      pressAll(focusTreeRow(container, 'folder:projects'));
      const note = focusTreeRow(container, 'note:nested-note');
      for (const key of [{ key: 'N', metaKey: true, shiftKey: true }, { key: 'Backspace', metaKey: true }]) fireEvent.keyDown(note, key);
      for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
    });

    it('offers each thing it can do', async () => {
      const actions = changes();
      const { container } = renderFolderNavigator({ scope, actions, status: { features: ['newNotes', 'deleteNotes', 'renameFolders', 'deleteFolders'] } });
      expect(screen.getAllByRole('button', { name: /^New Note/ })).not.toHaveLength(0);
      expect(screen.queryByRole('button', { name: /^New Folder/ })).toBeNull();
      const items = (await menuItems(screen.getByRole('treeitem', { name: 'Projects' }))).join();
      expect(items).toMatch(/New Note Inside.*Rename.*Delete/);
      expect(items).not.toMatch(/New Folder|Move|Edit/);
      pressAll(focusTreeRow(container, 'folder:projects'));
      expect(actions.onCreateNoteInside).toHaveBeenCalledWith('projects');
      expect(actions.onRenameFolder).toHaveBeenCalledWith('projects');
      expect(actions.onDeleteFolder).toHaveBeenCalledWith('projects');
      expect(actions.onFolderDrop).not.toHaveBeenCalled();
    });

    it('offers to read the notes again when that failed, and no new one', () => {
      const onRefresh = vi.fn();
      renderFolderNavigator({ scope, tree: buildHackmdFolderTree([]), entries: [], actions: { onRefresh }, status: { features: ['newNotes'], canCreate: true, couldNotLoad: true } });
      expect(screen.queryByRole('button', { name: 'Create Note' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(onRefresh).toHaveBeenCalledOnce();
    });

    it('opens Settings while the plugin is off', () => {
      const onOpenSettings = vi.fn();
      renderFolderNavigator({ scope, tree: buildHackmdFolderTree([]), entries: [], actions: { onOpenSettings }, status: { features: [], isTurnedOff: true } });
      expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
      expect(onOpenSettings).toHaveBeenCalledOnce();
    });
  });

  it('does not delete with bare Delete or Backspace', () => {
    const onDeleteFolder = vi.fn();
    const onDeleteNote = vi.fn();
    const { container } = renderFolderNavigator({ actions: { onDeleteFolder, onDeleteNote } });
    const projects = focusTreeRow(container, 'folder:projects');

    fireEvent.keyDown(projects, { key: 'Delete' });

    const nestedNote = focusTreeRow(container, 'note:nested-note');
    fireEvent.keyDown(nestedNote, { key: 'Backspace' });
    fireEvent.keyDown(nestedNote, { key: 'Delete' });

    expect(onDeleteFolder).not.toHaveBeenCalled();
    expect(onDeleteNote).not.toHaveBeenCalled();
  });

  it('adds create note actions to folder context menus', async () => {
    const onCreateNoteInside = vi.fn();
    renderFolderNavigator({ actions: { onCreateNoteInside } });

    fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Projects' }));
    fireEvent.click(await screen.findByText('New Note Inside'));

    await waitFor(() => {
      expect(onCreateNoteInside).toHaveBeenCalledWith('projects');
      expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: 'Projects' }));
    });

    // The space under the tree stands for the top level.
    fireEvent.contextMenu(screen.getByTestId('tree-top-level'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^New Note/ }));

    await waitFor(() => {
      expect(onCreateNoteInside).toHaveBeenCalledWith(null);
    });
  });

  it('renames a folder inline and opens its move picker from the row menu', async () => {
    const onRenameFolderInline = vi.fn();
    const onMoveFolderRequest = vi.fn();
    renderFolderNavigator({ actions: { onRenameFolderInline, onMoveFolderRequest } });
    fireEvent.click(screen.getByRole('button', { name: 'Folder actions for Projects' }));
    fireEvent.click(await screen.findByText('Rename'));
    const input = await screen.findByRole('textbox', { name: 'Rename folder' });
    fireEvent.change(input, { target: { value: 'Renamed' } });
    fireEvent.submit(input.closest('form')!);
    expect(onRenameFolderInline).toHaveBeenCalledWith('projects', 'Renamed');
    fireEvent.click(screen.getByRole('button', { name: 'Folder actions for Projects' }));
    fireEvent.click(await screen.findByText('Move to…'));
    await waitFor(() => expect(onMoveFolderRequest).toHaveBeenCalledWith('projects'));
  });

  it('keeps an inline rename open when Escape only cancels an input method composition', async () => {
    renderFolderNavigator({ actions: { onRenameFolderInline: vi.fn() } });
    fireEvent.click(screen.getByRole('button', { name: 'Folder actions for Projects' }));
    fireEvent.click(await screen.findByText('Rename'));
    const input = await screen.findByRole('textbox', { name: 'Rename folder' });
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(screen.getByRole('textbox', { name: 'Rename folder' })).toBe(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Rename folder' })).toBeNull();
  });

  it('renames and moves a note from its row menu', async () => {
    const onRenameNoteInline = vi.fn();
    const onMoveNoteRequest = vi.fn();
    renderFolderNavigator({ actions: { onRenameNoteInline, onMoveNoteRequest } });
    fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Loose note' }));
    fireEvent.click(await screen.findByText('Rename'));
    const input = await screen.findByRole('textbox', { name: 'Rename note' });
    fireEvent.change(input, { target: { value: 'Updated note' } });
    fireEvent.submit(input.closest('form')!);
    expect(onRenameNoteInline).toHaveBeenCalledWith(expect.objectContaining({ id: 'loose-note' }), 'Updated note');
    fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Loose note' }));
    fireEvent.click(await screen.findByText('Move to…'));
    await waitFor(() => expect(onMoveNoteRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'loose-note' })));
  });

  it.each([['HackMD', 'hackmd', true], ['Local Vault', 'vault', false]])('offers in its row menu what a %s note has', async (_, provider, onHackmd) => {
    const tree = buildHackmdFolderTree([note({ id: 'loose-note', title: 'Loose note', provider })], []);
    renderFolderNavigator({ tree, entries: tree.allNotes });
    fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Loose note' }));
    const menu = await screen.findByRole('menu');
    for (const label of ['Open in HackMD', 'Copy HackMD Link', 'Copy Markdown Link']) expect(within(menu).queryAllByText(label)).toHaveLength(onHackmd ? 1 : 0);
    expect(within(menu).queryAllByText(`Reveal in ${FILE_MANAGER}`)).toHaveLength(onHackmd ? 0 : 1);
  });

  it('does not show folder reveal actions for notes already rendered in the folder tree', async () => {
    renderFolderNavigator();

    fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Nested note' }));

    expect(await screen.findByText('Duplicate Note')).toBeVisible();
    expect(screen.queryByText('Reveal Folder')).not.toBeInTheDocument();
    expect(screen.queryByText('Show in Folder')).not.toBeInTheDocument();
  });

  it('adds show in folder to finder result note context menus', async () => {
    const onRevealNoteFolder = vi.fn();
    renderFolderNavigator({
      actions: { onRevealNoteFolder },
      finderState: {
        ...DEFAULT_NOTE_FINDER_STATE,
        query: 'nested',
      },
    });

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Nested note' }));
    fireEvent.click(await screen.findByText('Show in Folder'));

    await waitFor(() => {
      expect(onRevealNoteFolder).toHaveBeenCalledWith(expect.objectContaining({
        note: expect.objectContaining({ id: 'nested-note' }),
      }));
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Nested note' }));
    });
  });

  it('renders the workspace root with the personal label', () => {
    renderFolderNavigator({ scope: { type: 'personal', label: 'Ignored' } });
    expect(within(screen.getByTestId('folder-navigator-tree')).getByRole('treeitem', { name: 'My Notes' })).toBeInTheDocument();
  });

  it('selects the top level when the workspace root row is clicked', () => {
    const onFolderSelect = vi.fn();
    renderFolderNavigator({ actions: { onFolderSelect } });
    fireEvent.click(screen.getByRole('treeitem', { name: 'My Notes' }));
    expect(onFolderSelect).toHaveBeenCalledWith(UNFILED_FOLDER_ID);
  });

  it('collapses the tree, persisting per scope', () => {
    window.localStorage.clear();
    const { props, rerender } = renderFolderNavigator({
      trash: { onOpenNote: vi.fn(), scope: { type: 'personal', label: 'My Workspace' } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Collapse My Notes' }));
    expect(screen.queryByRole('treeitem', { name: 'Projects' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'My Trash' })).toBeInTheDocument();

    rerender(<TooltipProvider><FolderNavigator {...props} /></TooltipProvider>);
    expect(screen.queryByRole('treeitem', { name: 'Projects' })).not.toBeInTheDocument();
  });

  it('builds a folder\'s rows only while it is open', () => {
    window.localStorage.clear();
    const { container, props, rerender } = renderFolderNavigator({ layout: { collapsedFolderIds: new Set(['projects']) } });
    const nestedRow = () => container.querySelector('[data-folder-tree-row-id="note:nested-note"]');
    expect(nestedRow()).toBeNull();

    const view = (collapsed: boolean) => (
      <TooltipProvider><FolderNavigator {...props} layout={{ ...props.layout, collapsedFolderIds: new Set(collapsed ? ['projects'] : []) }} /></TooltipProvider>
    );
    rerender(view(false));
    expect(screen.getByRole('treeitem', { name: 'Nested note' })).toBeVisible();

    rerender(view(true));
    expect(nestedRow()).toBeNull();
  });

  it('keeps the rows mounted while the root is collapsed, so opening it is cheap', () => {
    window.localStorage.clear();
    const { container } = renderFolderNavigator();
    const row = container.querySelector('[data-folder-tree-row-id="folder:projects"]');
    expect(row).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse My Notes' }));
    // Hidden, not unmounted: the same element, out of the accessibility tree and keyboard path.
    expect(container.querySelector('[data-folder-tree-row-id="folder:projects"]')).toBe(row);
    expect(row!.closest('[hidden]')).not.toBeNull();
    expect(screen.queryByRole('treeitem', { name: 'Projects' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand My Notes' }));
    expect(container.querySelector('[data-folder-tree-row-id="folder:projects"]')).toBe(row);
    expect(screen.getByRole('treeitem', { name: 'Projects' })).toBeVisible();
  });

  it('creates a top-level folder from the root hover action and context menu', async () => {
    const onCreateFolderInside = vi.fn();
    renderFolderNavigator({ actions: { onCreateFolderInside } });
    fireEvent.click(screen.getByRole('button', { name: 'New Folder' }));
    expect(onCreateFolderInside).toHaveBeenCalledWith(null);

    fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'My Notes' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^New Folder/ }));
    expect(onCreateFolderInside).toHaveBeenCalledTimes(2);
  });

  it('expands and collapses the root section with arrow keys', () => {
    const { container } = renderFolderNavigator();
    const root = focusTreeRow(container, 'workspace:root');
    fireEvent.keyDown(root, { key: 'ArrowLeft' });
    expect(screen.queryByRole('treeitem', { name: 'Projects' })).not.toBeInTheDocument();
    // The rows it hides are out of the keyboard's way too.
    fireEvent.keyDown(root, { key: 'End' });
    expect(root).toHaveFocus();
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    expect(screen.getByRole('treeitem', { name: 'Projects' })).toBeInTheDocument();
  });
});

describe('FolderNavigator: several rows', () => {
  beforeEach(() => window.localStorage.setItem('hackdesk_tag_grouping', 'false'));
  afterEach(() => window.localStorage.clear());

  const work = folder({ id: 'work', name: 'Work' });
  const inside = folder({ id: 'inside', name: 'Inside', parentId: 'work' });
  const trip = folder({ id: 'trip', name: 'Trip' });
  const tree = buildHackmdFolderTree([
    note({ id: 'deep', title: 'Deep', folderPaths: [work, inside] }),
    note({ id: 'plan', title: 'Plan', folderPaths: [work] }),
    note({ id: 'one', title: 'One' }),
    note({ id: 'two', title: 'Two' }),
  ], [work, inside, trip]);

  function setup(overrides: FolderNavigatorPropsOverrides = {}) {
    const actions = {
      onNoteSelect: vi.fn(), onNoteKeep: vi.fn(), onFolderSelect: vi.fn(), onFolderToggle: vi.fn(), onDeleteNote: vi.fn(),
      onCopyItems: vi.fn(), onDeleteItems: vi.fn(), onMoveItemsRequest: vi.fn(),
    };
    const view = renderFolderNavigator({ tree, entries: tree.allNotes, selection: { selectedFolderId: null, selectedNoteId: 'one' }, ...overrides, actions });
    return { ...view, actions };
  }
  const row = (name: string) => screen.getByRole('treeitem', { name });
  const getSelected = () => screen.getAllByRole('treeitem', { selected: true }).map((item) => item.getAttribute('aria-label'));
  const names = ({ notes, folders }: { notes: { title: string }[]; folders: { name: string }[] }) => [...notes.map(({ title }) => title), ...folders.map(({ name }) => name)];
  const key = (name: string, options: object = {}) => fireEvent.keyDown(document.activeElement!, { key: name, ...options });

  it('adds and removes rows with Cmd-click, starting from the open note, and opens none', () => {
    const { actions } = setup();
    expect(screen.getByRole('tree')).toHaveAttribute('aria-multiselectable', 'true');
    fireEvent.click(row('Two'), { metaKey: true });
    fireEvent.click(row('Work'), { metaKey: true });
    expect(getSelected()).toEqual(['Work', 'One', 'Two']);
    expect(row('Work')).toHaveFocus();
    fireEvent.click(row('Two'), { metaKey: true });
    fireEvent.doubleClick(row('Two'), { metaKey: true });
    expect(getSelected()).toEqual(['Work', 'One']);
    for (const action of [actions.onNoteSelect, actions.onNoteKeep, actions.onFolderSelect, actions.onFolderToggle]) expect(action).not.toHaveBeenCalled();
  });

  it('leaves Ctrl-click, a right click on macOS, alone there', () => {
    const { actions } = setup();
    fireEvent.click(row('Two'), { ctrlKey: true });
    expect(getSelected()).toEqual(['One']);
    expect(actions.onNoteSelect).toHaveBeenCalledOnce();
  });

  it('selects the rows between with Shift-click, always from where the selection started', () => {
    setup();
    fireEvent.click(row('Inside'), { metaKey: true });
    fireEvent.click(row('Plan'), { shiftKey: true });
    expect(getSelected()).toEqual(['Inside', 'Deep', 'Plan']);
    fireEvent.click(row('Work'), { shiftKey: true });
    expect(getSelected()).toEqual(['Work', 'Inside']);
  });

  it.each([
    ['a click', () => fireEvent.click(row('Two')), 'Two'],
    ['an arrow key', () => { key('ArrowUp'); }, null],
    ['Escape', () => { key('Escape'); }, null],
  ])('goes back to one row with %s', (_, act, opened) => {
    const { actions } = setup();
    fireEvent.click(row('Work'), { metaKey: true });
    act();
    expect(getSelected()).toEqual(['One']);
    if (opened) expect(actions.onNoteSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: opened }));
    else expect(actions.onNoteSelect).not.toHaveBeenCalled();
  });

  it('goes back to one row when another note is opened elsewhere', () => {
    const { props, rerender } = setup();
    fireEvent.click(row('Work'), { metaKey: true });
    rerender(<TooltipProvider><FolderNavigator {...props} selection={{ selectedFolderId: null, selectedNoteId: 'two' }} /></TooltipProvider>);
    expect(getSelected()).toEqual(['Two']);
  });

  it('extends and shrinks the selection with Shift and the arrow keys', () => {
    const { container } = setup();
    focusTreeRow(container, 'note:plan');
    key('ArrowDown', { shiftKey: true });
    expect(getFocusedTreeRowId()).toBe('folder:trip');
    expect(getSelected()).toEqual(['Plan', 'Trip']);
    key('ArrowUp', { shiftKey: true });
    key('ArrowUp', { shiftKey: true });
    expect(getSelected()).toEqual(['Deep', 'Plan']);
    key('End', { shiftKey: true });
    expect(getSelected()).toEqual(['Plan', 'Trip', 'One', 'Two']);
    key('Home', { shiftKey: true });
    expect(getSelected()).toEqual(['Work', 'Inside', 'Deep', 'Plan']);
  });

  it('selects every row with Cmd+A, and leaves out what a selected folder holds', () => {
    const { container, actions } = setup();
    focusTreeRow(container, 'note:one');
    key('a', { metaKey: true });
    expect(getSelected()).toEqual(['Work', 'Inside', 'Deep', 'Plan', 'Trip', 'One', 'Two']);
    key('Backspace', { metaKey: true });
    expect(names(actions.onDeleteItems.mock.calls[0][0])).toEqual(['One', 'Two', 'Work', 'Trip']);
    expect(actions.onDeleteNote).not.toHaveBeenCalled();
  });

  it('goes back to one row when a closed folder hides one that is selected', () => {
    const { props, rerender } = setup();
    fireEvent.click(row('Plan'), { metaKey: true });
    fireEvent.click(row('Two'), { metaKey: true });
    rerender(<TooltipProvider><FolderNavigator {...props} layout={{ ...props.layout, collapsedFolderIds: new Set(['work']) }} /></TooltipProvider>);
    expect(getSelected()).toEqual(['One']);
    rerender(<TooltipProvider><FolderNavigator {...props} /></TooltipProvider>);
    expect(getSelected()).toEqual(['One']);
  });

  it('gives a selected row one menu for all of them', async () => {
    const { actions } = setup({ scope: { type: 'local', label: 'Notes' } });
    fireEvent.click(row('Work'), { metaKey: true });
    fireEvent.contextMenu(row('Work'));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Copy 2 Items⌘C', 'Move 2 Items to…', 'Move 2 Items to Trash']);
    fireEvent.click(screen.getByRole('menuitem', { name: /^Copy/ }));
    await waitFor(() => expect(actions.onCopyItems).toHaveBeenCalledOnce());
    fireEvent.copy(row('Work'));
    expect(actions.onCopyItems.mock.calls.map(([items]) => names(items))).toEqual([['One', 'Work'], ['One', 'Work']]);
    fireEvent.contextMenu(row('One'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move 2 Items to…' }));
    await waitFor(() => expect(names(actions.onMoveItemsRequest.mock.calls[0][0])).toEqual(['One', 'Work']));
  });

  it('offers nothing the workspace can not do with each of them', async () => {
    const features = getFeatures('hackmd').filter((feature) => feature !== 'moveFolders' && feature !== 'deleteNotes');
    const { actions } = setup({ status: { features } });
    fireEvent.click(row('Work'), { metaKey: true });
    key('Backspace', { metaKey: true });
    fireEvent.contextMenu(row('Work'));
    for (const name of ['Move 2 Items to…', 'Delete 2 Items']) expect(await screen.findByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true');
    expect(actions.onDeleteItems).not.toHaveBeenCalled();
  });

  it('gives a row that is not selected its own menu, and ends the selection', async () => {
    const { actions } = setup();
    fireEvent.click(row('Work'), { metaKey: true });
    fireEvent.contextMenu(row('Two'));
    expect(getSelected()).toEqual(['One']);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await waitFor(() => expect(actions.onDeleteNote).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Two' })));
  });

  it("leaves a row's own buttons alone", () => {
    const { actions } = setup();
    fireEvent.click(row('Two'), { metaKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Work' }), { shiftKey: true });
    expect(actions.onFolderToggle).toHaveBeenCalledExactlyOnceWith('work');
    expect(getSelected()).toEqual(['One', 'Two']);
  });
});

describe('FolderNavigator tag groups', () => {
  const TAG_GROUPING_KEYS = ['hackdesk_tag_grouping', 'hackdesk_tag_grouping_order', 'hackdesk_tag_grouping_collapsed'];

  beforeEach(() => {
    for (const key of TAG_GROUPING_KEYS) window.localStorage.removeItem(key);
  });

  afterAll(() => {
    for (const key of TAG_GROUPING_KEYS) window.localStorage.removeItem(key);
  });

  function renderTagGroupedNavigator(orderKey: 'a-z' | 'updated-desc' | 'updated-asc' = 'a-z') {
    // Root notes only: every note is folder-less, how the pre-folder view shows them.
    const notes = [
      note({ id: 'work-oldest', tags: ['work'], title: 'Work Oldest', updatedAtMillis: 1_700_000_000_000 }),
      note({ id: 'work-newest', tags: ['work'], title: 'Work Newest', updatedAtMillis: 1_700_000_900_000 }),
      note({ id: 'daily', tags: [], title: 'Daily Log' }),
      note({ id: 'personal', tags: ['personal'], title: 'Personal Note', updatedAtMillis: 1_700_000_500_000 }),
    ];
    const tree = buildHackmdFolderTree(notes, []);
    window.localStorage.setItem('hackdesk_tag_grouping', 'true');
    window.localStorage.setItem('hackdesk_tag_grouping_order', orderKey);
    const view = renderFolderNavigator({ tree, entries: tree.allNotes });
    return { ...view, tree };
  }

  it('never groups a local folder by tag, and offers no grouping options there', async () => {
    window.localStorage.setItem('hackdesk_tag_grouping', 'true');
    renderFolderNavigator({ scope: { type: 'local', label: 'Notes' } });
    expect(screen.queryByRole('treeitem', { name: 'Untagged group' })).not.toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: 'Loose note' })).toBeVisible();

    fireEvent.pointerDown(screen.getAllByRole('button', { name: 'View options' })[0]);
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Show hidden files and folders' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Group notes by first tag' })).not.toBeInTheDocument();
  });

  it('gives a tag group one icon slot, like a folder, so their labels line up', () => {
    const { container } = renderTagGroupedNavigator();
    const row = container.querySelector('[data-folder-tree-row-id="tag:work"]') as HTMLElement;
    const toggle = within(row).getByRole('button', { name: 'Collapse work' });
    // The tag icon and the arrow share the toggle's slot; nothing else sits before the label.
    expect(toggle.querySelectorAll('svg')).toHaveLength(2);
    expect(row.querySelectorAll('svg')).toHaveLength(2);
  });

  it('groups root notes by default and keeps them flat once the view option is off', () => {
    const view = renderFolderNavigator();
    expect(screen.getByRole('treeitem', { name: 'Untagged group' })).toBeInTheDocument();

    view.unmount();
    window.localStorage.setItem('hackdesk_tag_grouping', 'false');
    renderFolderNavigator();
    expect(screen.queryByRole('treeitem', { name: 'Untagged group' })).not.toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: 'Loose note' })).toBeVisible();
  });

  it('creates a note at the root from a grouped note, never in the group as a folder', () => {
    const onCreateNoteInside = vi.fn();
    const notes = [note({ id: 'work-note', tags: ['work'], title: 'Work Note' })];
    const tree = buildHackmdFolderTree(notes, []);
    window.localStorage.setItem('hackdesk_tag_grouping', 'true');
    const { container } = renderFolderNavigator({ tree, entries: tree.allNotes, actions: { onCreateNoteInside } });

    const grouped = focusTreeRow(container, 'note:work-note');
    fireEvent.keyDown(grouped, { key: 'N', metaKey: true, shiftKey: true });

    // A tag group is not a folder: its id must never reach note or folder creation.
    expect(onCreateNoteInside).toHaveBeenCalledWith(null);
  });

  it('groups root notes under first tags, all expanded by default', () => {
    const { container } = renderTagGroupedNavigator();

    const groupRows = [...container.querySelectorAll('[data-folder-tree-kind="tag-group"]')];
    expect(groupRows.map((row) => row.getAttribute('data-folder-tree-row-id'))).toEqual([
      'tag:personal',
      'tag:__untagged__',
      'tag:work',
    ]);
    // Default expanded: the notes sit visible under each group.
    expect(screen.getByRole('treeitem', { name: 'Personal Note' })).toBeVisible();
    expect(screen.getByRole('treeitem', { name: 'Work Newest' })).toBeVisible();
    expect(screen.getByRole('treeitem', { name: 'Daily Log' })).toBeVisible();
    const untagged = screen.getByRole('treeitem', { name: 'Untagged group' }).closest('[data-folder-tree-row-id]') as HTMLElement;
    expect(within(untagged).getByText('1')).toBeInTheDocument();
  });

  it('orders the groups by their newest note with the updated-time order', () => {
    const { container } = renderTagGroupedNavigator('updated-desc');

    const groupRows = [...container.querySelectorAll('[data-folder-tree-kind="tag-group"]')];
    expect(groupRows.map((row) => row.getAttribute('data-folder-tree-row-id'))).toEqual([
      'tag:work',
      'tag:personal',
      'tag:__untagged__',
    ]);
  });

  it('collapses one group without touching its siblings, and remembers it across views', () => {
    const view = renderTagGroupedNavigator();
    fireEvent.click(screen.getByRole('treeitem', { name: 'work group' }));

    expect(screen.queryByRole('treeitem', { name: 'Work Newest' })).not.toBeInTheDocument();
    expect(screen.queryByRole('treeitem', { name: 'Work Oldest' })).not.toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: 'Personal Note' })).toBeVisible();
    expect(screen.getByRole('treeitem', { name: 'work group' })).toHaveAttribute('aria-expanded', 'false');
    expect(window.localStorage.getItem('hackdesk_tag_grouping_collapsed')).toContain('work');

    // A fresh view opens in the same state: the collapsed group stays shut, others stay expanded.
    view.unmount();
    renderTagGroupedNavigator();
    expect(screen.queryByRole('treeitem', { name: 'Work Newest' })).not.toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: 'Personal Note' })).toBeVisible();
  });

  it('toggles grouping from the tree View options and offers the tag order there', async () => {
    renderFolderNavigator();
    // On by default, so grouping alone isn't a changed view.
    const trigger = screen.getByRole('button', { name: 'View options' });
    expect(trigger).toHaveTextContent('');
    // Only folder-less notes group; the loose untagged note lands in the Untagged group.
    expect(screen.getByRole('treeitem', { name: 'Untagged group' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.pointerDown(trigger);
    const menu = await screen.findByRole('menu');
    expect(menu).toHaveTextContent('Group by Tag');

    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Group notes by first tag' }));
    expect(window.localStorage.getItem('hackdesk_tag_grouping')).toBe('false');
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: 'Untagged group' })).not.toBeInTheDocument());
    // Turning it off is the change the badge counts.
    expect(trigger).toHaveTextContent('1');

    fireEvent.keyDown(menu, { key: 'Escape' });
  });

  it('keeps the flat finder list in charge while grouping, so the tree option reaches it on return', async () => {
    renderTagGroupedNavigator('updated-desc');
    // The order choice persists with the option; the flat list itself never changes shape.
    expect(window.localStorage.getItem('hackdesk_tag_grouping_order')).toBe('updated-desc');
    expect(screen.getByRole('treeitem', { name: 'Work Newest' })).toBeVisible();
  });

  it('expands and collapses tag groups with arrow keys', () => {
    const { container } = renderTagGroupedNavigator();
    const group = focusTreeRow(container, 'tag:work');

    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(screen.queryByRole('treeitem', { name: 'Work Newest' })).not.toBeInTheDocument();
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(screen.getByRole('treeitem', { name: 'Work Newest' })).toBeVisible();
  });
});

// Characterization for #385 (the FolderNavigator audit), before these move out of effects.
describe('FolderNavigator: what follows a change on screen', () => {
  // The test setup stubs scrollIntoView on HTMLElement; spy on that stub.
  let scrollIntoView: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
  });
  afterEach(() => {
    scrollIntoView.mockRestore();
    // In afterEach, so a failed assertion cannot leave it set for the tests after it.
    window.localStorage.removeItem('hackdesk_root_section_collapsed:team:design');
  });

  it('scrolls the highlighted search result into view as the arrow keys move it', () => {
    renderFolderNavigator({ finderState: { ...DEFAULT_NOTE_FINDER_STATE, query: 'note' } });
    const search = screen.getByPlaceholderText('Search notes');
    const results = within(screen.getByRole('list', { name: 'Search results' })).getAllByRole('listitem');
    const row = (index: number) => results[index].querySelector('[data-folder-tree-kind="note"]')!;
    search.focus();
    scrollIntoView.mockClear();

    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(row(1).id).not.toBe('');
    expect(scrollIntoView.mock.contexts).toContain(row(1));
  });

  it("shows each workspace's root section as it was left there", () => {
    // The team's notes were collapsed under its root row; My Workspace's were not.
    window.localStorage.setItem('hackdesk_root_section_collapsed:team:design', 'true');
    const { props, rerender } = renderFolderNavigator();
    const rootRow = () => within(screen.getByRole('tree', { name: 'Folders and notes' })).getAllByRole('treeitem')
      .find((item) => item.getAttribute('aria-level') === '1')!;
    expect(rootRow()).toHaveAttribute('aria-expanded', 'true');

    rerender(<TooltipProvider><FolderNavigator {...props} scope={{ type: 'team', label: 'Design', teamPath: 'design' }} /></TooltipProvider>);
    expect(rootRow()).toHaveAttribute('aria-expanded', 'false');

    rerender(<TooltipProvider><FolderNavigator {...props} /></TooltipProvider>);
    expect(rootRow()).toHaveAttribute('aria-expanded', 'true');
  });
});
