import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { getFeatures } from '@/core/providers/features';
import { DEFAULT_NOTE_FINDER_STATE } from '@/lib/electron-note-finder';
import type { FolderPathSummary, NoteSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';
import { TooltipProvider } from '@/components/ui/tooltip';

import { FolderNavigator, type FolderNavigatorProps } from './FolderNavigator';
import { TREE_ROW_PITCH_PX } from './VirtualTreeRows';
import { NoteKindIcon } from './note-kind';
import { createOverlayWrapper } from './test-overlays';
import { WorkspaceNavigationProvider } from './WorkspaceNavigationContext';

// Each row draws one, so its calls count the rows that rendered.
vi.mock('./note-kind', async (importOriginal) => {
  const original = await importOriginal<typeof import('./note-kind')>();
  return { ...original, NoteKindIcon: vi.fn(original.NoteKindIcon) };
});

const ROW_SELECTOR = '[data-folder-tree-row-id]';

/** 30 folders, each with 3 subfolders of 8 notes and 4 notes of its own: 960 rows when all open. */
function buildLargeTree() {
  const folders: FolderPathSummary[] = [];
  const notes: NoteSummary[] = [];
  const addFolder = (id: string, parentId: string | null) => {
    const folder = { clientId: null, color: null, icon: null, id, name: id, parentId };
    folders.push(folder);
    return folder;
  };
  const addNotes = (path: FolderPathSummary[], prefix: string, count: number) => {
    for (let index = 0; index < count; index += 1) {
      const id = `${prefix}-note-${index}`;
      notes.push({
        content: null, createdAtMillis: null, description: '', folderPaths: path, id, lastChangeUser: null,
        permalink: null, publishLink: `https://hackmd.io/${id}`, publishedAtMillis: null, publishType: 'edit',
        readPermission: 'owner', shortId: id, tags: [], tagsUpdatedAtMillis: null, provider: 'hackmd', workspace: null, title: id,
        titleUpdatedAtMillis: null, updatedAtMillis: null, userPath: null, writePermission: 'owner',
      });
    }
  };
  for (let top = 0; top < 30; top += 1) {
    const parent = addFolder(`folder-${String(top).padStart(2, '0')}`, null);
    for (let sub = 0; sub < 3; sub += 1) {
      const child = addFolder(`${parent.id}-${sub}`, parent.id);
      addNotes([parent, child], child.id, 8);
    }
    addNotes([parent], parent.id, 4);
  }
  return buildHackmdFolderTree(notes, folders);
}

function renderLargeNavigator({ expanded = false, selectedNoteId = null }: { expanded?: boolean; selectedNoteId?: string | null } = {}) {
  const tree = buildLargeTree();
  const noop = vi.fn();
  const actions = new Proxy({}, { get: () => noop }) as FolderNavigatorProps['actions'];
  let select: (noteId: string) => void = noop;
  function Harness() {
    const [selected, setSelected] = useState(selectedNoteId);
    select = setSelected;
    // By default every folder starts closed, as in a workspace never expanded.
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(expanded ? [] : tree.nodesById.keys()));
    return (
      <FolderNavigator
        entries={tree.allNotes}
        emptyState={{ description: '', title: '' }}
        finderState={DEFAULT_NOTE_FINDER_STATE}
        id="large-tree"
        layout={{ collapsed: false, collapsedFolderIds: collapsed, width: 320 }}
        actions={{
          ...actions,
          onRenameNoteInline: noop,
          onExpandAllFolders: () => setCollapsed(new Set()),
          onCollapseAllFolders: () => setCollapsed(new Set(tree.nodesById.keys())),
        }}
        scope={{ label: 'Personal', type: 'personal' }}
        selection={{ selectedFolderId: null, selectedNoteId: selected }}
        status={{
          activeError: null, canCreate: true, features: getFeatures('hackmd'), hasLocalVault: true, hasToken: true, isCreating: false, isFetching: false,
          isLoading: false, isMovingFolder: false, isMovingNote: false, showingCachedFallback: false,
        }}
        tree={tree}
      />
    );
  }
  const overlays = createOverlayWrapper();
  const navigation = {
    platform: 'darwin' as const, pinnedTeamIds: null, onPinnedTeamIdsChange: noop, scope: { type: 'personal' as const, label: 'My Workspace' },
    teams: [], localVaults: [], onChooseLocalVault: noop, onSwitchLocalVault: noop, onScopeChange: noop, onOpenSettings: noop,
  };
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <overlays.wrapper>
        <WorkspaceNavigationProvider value={navigation}>
          <TooltipProvider><Harness /></TooltipProvider>
        </WorkspaceNavigationProvider>
      </overlays.wrapper>
    </QueryClientProvider>,
  );
  const clickToggleAll = (label: 'Expand all folders' | 'Collapse all folders') => {
    act(() => { fireEvent.click(view.container.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!); });
  };
  /** Scrolls the sidebar so the tree's nth row (from 0, below the workspace row) is at its top. */
  const scrollToRow = (index: number) => act(() => {
    const scroller = view.container.querySelector<HTMLElement>('.scroll-edges-source')!;
    scroller.scrollTop = index * TREE_ROW_PITCH_PX;
    fireEvent.scroll(scroller);
  });
  return { ...view, tree, clickToggleAll, scrollToRow, selectNote: (noteId: string) => act(() => select(noteId)) };
}

const rowIds = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLElement>(ROW_SELECTOR), (row) => row.dataset.folderTreeRowId);

describe('FolderNavigator on a large tree', () => {
  it('expands all folders by building only the rows near the view', () => {
    const { container, clickToggleAll } = renderLargeNavigator();
    expect(container.querySelectorAll(ROW_SELECTOR)).toHaveLength(31);

    clickToggleAll('Expand all folders');
    // 960 rows are open, in a list as tall as all of them; those near the 768px view are built.
    const built = container.querySelectorAll(ROW_SELECTOR).length;
    expect(built).toBeGreaterThan(30);
    expect(built).toBeLessThan(60);
    expect(container.querySelector<HTMLElement>('[style*="--tree-rows-height"]')!.style.getPropertyValue('--tree-rows-height'))
      .toBe(`${960 * TREE_ROW_PITCH_PX}px`);
    expect(rowIds(container)).toContain('note:folder-00-0-note-0');
    expect(rowIds(container)).not.toContain('note:folder-29-2-note-7');

    clickToggleAll('Collapse all folders');
    expect(container.querySelectorAll(ROW_SELECTOR)).toHaveLength(31);
  });

  it('builds the rows scrolled to and drops the ones left behind', () => {
    const { container, scrollToRow } = renderLargeNavigator({ expanded: true });
    scrollToRow(940);
    expect(rowIds(container)).toContain('note:folder-29-2-note-7');
    expect(rowIds(container)).not.toContain('note:folder-00-0-note-0');
    expect(container.querySelectorAll(ROW_SELECTOR).length).toBeLessThan(60);
    // Tab still reaches the tree: its tab stop is built wherever it is.
    expect(container.querySelectorAll('[role="treeitem"][tabindex="0"]')).toHaveLength(1);
  });

  it('keeps the focused row, and a name being typed in it, while it is scrolled out of view', async () => {
    const { container, scrollToRow } = renderLargeNavigator({ expanded: true });
    const row = container.querySelector<HTMLElement>('[data-folder-tree-row-id="note:folder-00-0-note-0"] [role="treeitem"]')!;
    fireEvent.contextMenu(row);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole('textbox', { name: 'Rename note' });
    fireEvent.change(input, { target: { value: 'Half a na' } });

    scrollToRow(940);
    expect(input).toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Half a na');
  });

  it('says where a row belongs, though most of its siblings are not built', () => {
    const { container, scrollToRow } = renderLargeNavigator({ expanded: true });
    scrollToRow(940);
    const item = (id: string) => container.querySelector(`[data-folder-tree-row-id="${id}"] [role="treeitem"]`);
    expect(item('folder:folder-29')).toHaveAttribute('aria-level', '2');
    expect(item('folder:folder-29')).toHaveAttribute('aria-posinset', '30');
    expect(item('folder:folder-29')).toHaveAttribute('aria-setsize', '30');
    // Three subfolders come before the folder's own four notes.
    expect(item('note:folder-29-note-3')).toHaveAttribute('aria-level', '3');
    expect(item('note:folder-29-note-3')).toHaveAttribute('aria-posinset', '7');
    expect(item('note:folder-29-note-3')).toHaveAttribute('aria-setsize', '7');
  });

  it('builds the rows the keyboard moves to, however far down the tree', async () => {
    const { container, clickToggleAll } = renderLargeNavigator();
    clickToggleAll('Expand all folders');
    const first = container.querySelector<HTMLElement>('[data-folder-tree-row-id="folder:folder-00"] [role="treeitem"]')!;
    act(() => first.focus());

    fireEvent.keyDown(first, { key: 'End' });
    await vi.waitFor(() => {
      expect(document.activeElement?.closest(ROW_SELECTOR)?.getAttribute('data-folder-tree-row-id')).toBe('note:folder-29-note-3');
    });
  });

  it('builds and scrolls to the open note when it sits far down the tree', async () => {
    const scrollIntoView = vi.mocked(HTMLElement.prototype.scrollIntoView);
    scrollIntoView.mockClear();
    const { container } = renderLargeNavigator({ expanded: true, selectedNoteId: 'folder-29-2-note-7' });

    await vi.waitFor(() => {
      const row = container.querySelector('[data-folder-tree-row-id="note:folder-29-2-note-7"]');
      expect(row).not.toBeNull();
      expect(scrollIntoView.mock.contexts).toContain(row);
    });
  });

  it('renders only the rows whose selection changed when another note opens', () => {
    const { container, selectNote } = renderLargeNavigator({ expanded: true, selectedNoteId: 'folder-00-0-note-0' });
    expect(container.querySelectorAll('[data-folder-tree-kind="note"]').length).toBeGreaterThan(10);

    vi.mocked(NoteKindIcon).mockClear();
    selectNote('folder-00-0-note-1');
    const row = container.querySelector('[data-folder-tree-row-id="note:folder-00-0-note-1"]');
    expect(row?.querySelector('[role="treeitem"]')).toHaveAttribute('aria-selected', 'true');
    expect(vi.mocked(NoteKindIcon).mock.calls.length).toBeLessThanOrEqual(4);
  });
});
