import { fireEvent, render as renderUi, screen } from '@testing-library/react';
import { StrictMode, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import { DocumentWorkspace, type DocumentPaneView } from './DocumentWorkspace';
import type { DocumentDetailProps } from './DocumentDetail';
import { useDocumentActions, WorkbenchDocumentActionsProvider, type WorkbenchDocumentActions } from './DocumentActionsContext';
import type { NotePane } from './note-workspace';
import { equalizeLayout, reconcileLayout, removeLayoutPane, splitLayoutPane } from './pane-layout';
import { createOverlayWrapper } from './test-overlays';

function createDocumentActions(): WorkbenchDocumentActions {
  return {
    onContentChange: vi.fn(),
    onCopyLink: vi.fn(),
    onCopyMarkdownLink: vi.fn(),
    onDelete: vi.fn(),
    onExportMarkdown: vi.fn(),
    onOpenEditor: vi.fn(),
    onOpenExternal: vi.fn(),
    onReloadFromDisk: vi.fn(),
    onReloadFromHackmd: vi.fn(),
    onRevealInFinder: vi.fn(),
    onSave: vi.fn(),
    onSaveAsCopy: vi.fn(),
    onSaveMetadata: vi.fn(),
    onSaveSharing: vi.fn(),
    onTitleChange: vi.fn(),
    onToggleInspector: vi.fn(),
    onAttachImage: vi.fn(),
    onCopyDraft: vi.fn(),
    onExportDraft: vi.fn(),
    onOpenAsNewDraft: vi.fn(),
    onRetryLoad: vi.fn(),
    onShowView: vi.fn(),
    onViewStateChange: vi.fn(),
  };
}

/** The workbench's document actions for the current test. */
let documentActions = createDocumentActions();
beforeEach(() => {
  documentActions = createDocumentActions();
});

/**
 * Renders with what the workspace reads from the workbench: its document actions, and its
 * overlays with Share open as the active pane's.
 */
function render(ui: ReactElement, options: { wrapper?: ComponentType<{ children: ReactNode }> } = {}) {
  const overlays = createOverlayWrapper({ share: true });
  const Outer = options.wrapper;
  return renderUi(ui, {
    wrapper: ({ children }) => (
      <overlays.wrapper>
        <WorkbenchDocumentActionsProvider value={documentActions}>
          {Outer ? <Outer>{children}</Outer> : children}
        </WorkbenchDocumentActionsProvider>
      </overlays.wrapper>
    ),
  });
}

const documentDetailMounts = vi.hoisted(() => ({ nextId: 0 }));

vi.mock('./DocumentDetail', async () => {
  const { useState } = await import('react');

  return {
    DocumentDetail: ({ documentState, editorKey, layout }: DocumentDetailProps) => {
      const [mountId] = useState(() => ++documentDetailMounts.nextId);
      const actions = useDocumentActions();

      return (
        <article
          data-testid={`document-detail-${documentState.title}`}
          data-attach-request={layout.attachImageRequestId}
          data-focus-request={layout.focusRequestId}
          data-focus-zone={layout.focusZone ?? undefined}
          data-inspector-collapsed={String(layout.inspectorCollapsed)}
          data-editor-key={editorKey}
          data-document-key={documentState.documentKey}
          data-mount-id={mountId}
          data-search-request={layout.searchRequestId}
          data-share-open={String(layout.shareOpen)}
          tabIndex={0}
        >
          <button type="button" onClick={() => actions.onOpenAsNewDraft(documentState.title, documentState.content)}>
            {`Open ${documentState.title} as new draft`}
          </button>
        </article>
      );
    },
  };
});

function pane(paneId: string, tabIds: string[], activeTabId = tabIds[0]): NotePane {
  return {
    activeTabId,
    paneId,
    tabIds,
  };
}

function createView(candidate: NotePane): DocumentPaneView {
  const tabId = candidate.activeTabId ?? candidate.tabIds[0] ?? candidate.paneId;

  return {
    activeTab: {
      noteId: `${tabId}-note`,
      shortId: `${tabId}-short`,
      tabId,
      provider: 'hackmd',
      workspace: null,
      title: candidate.paneId === 'pane-a' ? 'Left note' : 'Right note',
      updatedAtMillis: null,
    },
    content: '',
    isBlank: false,
    isDraft: false,
    isDeleting: false,
    isLoading: false,
    isSaving: false,
    isSavingMetadata: false,
    isUploadingImage: false,
    pane: candidate,
    selectedNote: { title: candidate.paneId === 'pane-a' ? 'Left note' : 'Right note' },
    syncState: 'saved',
    title: candidate.paneId === 'pane-a' ? 'Left note' : 'Right note',
  };
}

function createWorkspaceProps(overrides: Partial<Parameters<typeof DocumentWorkspace>[0]> = {}) {
  const panes = [
    pane('pane-a', ['tab-a'], 'tab-a'),
    pane('pane-b', ['tab-b'], 'tab-b'),
  ];
  const props: Parameters<typeof DocumentWorkspace>[0] = {
    layout: reconcileLayout(null, (overrides.panes ?? panes).map(candidate => candidate.paneId)),
    zoomedPaneId: null,
    activePaneId: 'pane-b',
    scopeKey: 'personal',
    editorRequests: [
      { id: 7, kind: 'attach-image', scopeKey: 'personal', paneId: 'pane-b', tabId: 'tab-b', documentId: 'tab-b-note' },
      { id: 9, kind: 'focus', scopeKey: 'personal', paneId: 'pane-b', tabId: 'tab-b', documentId: 'tab-b-note' },
      { id: 11, kind: 'search', scopeKey: 'personal', paneId: 'pane-b', tabId: 'tab-b', documentId: 'tab-b-note' },
    ],
    onEditorRequestHandled: vi.fn(),
    editorMode: 'standard',
    folderTree: buildHackmdFolderTree([]),
    getPaneView: vi.fn(createView),
    isInspectorCollapsed: false,
    onFocusPane: vi.fn(),
    onResizeSplit: vi.fn(),
    canCreateNote: true,
    onCreateNote: vi.fn(),
    onQuickOpen: vi.fn(),
    panes,
    ...overrides,
  };

  return props;
}

function renderWorkspace(overrides: Partial<Parameters<typeof DocumentWorkspace>[0]> = {}) {
  const props = createWorkspaceProps(overrides);

  render(<DocumentWorkspace {...props} />);

  return { ...props, ...documentActions };
}

describe('DocumentWorkspace', () => {
  it('applies equalized sizes to mounted panels without replacing their editors', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000);
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800);
    const previousFontSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = '16px';
    try {
      const props = createWorkspaceProps();
      if (props.layout.type !== 'split') throw new Error('Expected a split.');
      props.layout = { ...props.layout, sizes: [30, 70] };
      const { container, rerender, unmount } = render(<DocumentWorkspace {...props} />);
      const panels = () => Array.from(container.querySelectorAll<HTMLElement>('[data-panel]')).map(panel => panel.style.flexGrow);
      const editor = screen.getByTestId('document-detail-Right note');
      expect(panels()).toEqual(['30', '70']);

      const equalized = equalizeLayout(props.layout);
      rerender(<DocumentWorkspace {...props} layout={equalized} />);

      expect(panels()).toEqual(['50', '50']);
      expect(screen.getByTestId('document-detail-Right note')).toBe(editor);
      expect(props.onResizeSplit).toHaveBeenLastCalledWith(props.layout.id, { 'pane-a': 50, 'pane-b': 50 });

      // A native resize may precede the model update; an unrelated render must not snap it back.
      fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowRight' });
      const resized = panels();
      expect(resized).not.toEqual(['50', '50']);
      rerender(<DocumentWorkspace {...props} layout={equalized} />);
      expect(panels()).toEqual(resized);
      unmount();
    } finally {
      width.mockRestore();
      height.mockRestore();
      document.documentElement.style.fontSize = previousFontSize;
    }
  });

  it.each(['split', 'collapse', 'promote'])('keeps surviving editors mounted when panes %s', (operation) => {
    const a = pane('pane-a', ['tab-a']);
    const b = pane('pane-b', ['tab-b']);
    const c = pane('pane-c', ['tab-c']);
    const row = reconcileLayout(null, ['pane-a', 'pane-b']);
    const nested = splitLayoutPane(row, 'pane-b', 'pane-c', 'down');
    const props = createWorkspaceProps({
      panes: operation === 'split' ? [a, b] : [a, b, c],
      layout: operation === 'split' ? row : nested,
      getPaneView: candidate => ({ ...createView(candidate), title: candidate.paneId }),
    });
    const { rerender } = render(<DocumentWorkspace {...props} />, { wrapper: StrictMode });
    const editor = screen.getByTestId('document-detail-pane-b');
    const mountId = editor.getAttribute('data-mount-id');
    editor.focus();
    const text = editor.querySelector('button')!.firstChild!;
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(text, 4, text, 0);

    rerender(<DocumentWorkspace {...props}
      panes={operation === 'split' ? [a, b, c] : operation === 'collapse' ? [a, b] : [b, c]}
      layout={operation === 'split' ? nested : removeLayoutPane(nested, operation === 'collapse' ? 'pane-c' : 'pane-a')!}
    />);

    expect(screen.getByTestId('document-detail-pane-b')).toBe(editor);
    expect(editor).toHaveAttribute('data-mount-id', mountId);
    expect(editor).toHaveFocus();
    expect(selection.anchorNode).toBe(text);
    expect(selection.anchorOffset).toBe(4);
    expect(selection.focusNode).toBe(text);
    expect(selection.focusOffset).toBe(0);
    expect(editor.closest('[data-panel]')).toHaveAttribute('data-panel', 'true');
    if (operation === 'collapse') expect(screen.queryByTestId('document-detail-pane-c')).toBeNull();
    if (operation === 'promote') expect(screen.queryByTestId('document-detail-pane-a')).toBeNull();
  });

  it('disposes closed panes and starts fresh when they are reopened', () => {
    const props = createWorkspaceProps();
    const { rerender } = render(<DocumentWorkspace {...props} />);
    const closedEditor = screen.getByTestId('document-detail-Right note');
    rerender(<DocumentWorkspace {...props} panes={[props.panes[0]]} layout={reconcileLayout(null, ['pane-a'])} />);
    expect(closedEditor).not.toBeInTheDocument();

    rerender(<DocumentWorkspace {...props} />);
    expect(screen.getByTestId('document-detail-Right note')).not.toBe(closedEditor);
    expect(screen.getAllByTestId('document-detail-Right note')).toHaveLength(1);
  });

  it('resets pane editors when the workspace identity changes', () => {
    const props = createWorkspaceProps();
    const { rerender } = render(<DocumentWorkspace {...props} />);
    const previousEditor = screen.getByTestId('document-detail-Right note');
    rerender(<DocumentWorkspace {...props} scopeKey="local:other-vault" />);
    expect(previousEditor).not.toBeInTheDocument();
    expect(screen.getByTestId('document-detail-Right note')).not.toBe(previousEditor);
  });

  it('shows a semantic blank state when no tabs are open', () => {
    renderWorkspace({
      panes: [
        pane('pane-a', [], undefined),
        pane('pane-b', [], undefined),
      ],
    });

    expect(screen.getByRole('heading', { name: 'No note selected' })).toBeInTheDocument();
  });

  it('offers to create or search for a note from the blank state', () => {
    const props = renderWorkspace({ panes: [pane('pane-a', [], undefined)] });

    fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search Notes' }));

    expect(props.onCreateNote).toHaveBeenCalledOnce();
    expect(props.onQuickOpen).toHaveBeenCalledOnce();
  });

  it('hides New Note in the blank state when the workspace is read-only', () => {
    renderWorkspace({ panes: [pane('pane-a', [], undefined)], canCreateNote: false });

    expect(screen.queryByRole('button', { name: 'New Note' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search Notes' })).toBeInTheDocument();
  });

  it('marks the active split pane with semantic and visual state', () => {
    renderWorkspace();

    const inactivePane = screen.getByRole('region', { name: 'Document pane 1' });
    const activePane = screen.getByRole('tabpanel', { name: 'Active document pane 2' });
    expect(activePane).toHaveAttribute('id', 'document-pane-pane-b');
    expect(activePane).toHaveAttribute('aria-labelledby', 'document-tab-tab-b');

    expect(inactivePane).toHaveAttribute('data-active-pane', 'false');
    expect(inactivePane).not.toHaveAttribute('aria-current');
    expect(activePane).toHaveAttribute('data-active-pane', 'true');
    expect(activePane).toHaveAttribute('aria-current', 'true');
    expect(screen.getByTestId('document-detail-Left note')).toHaveAttribute('data-focus-zone', 'editor');
    expect(screen.getByTestId('document-detail-Right note')).toHaveAttribute('data-focus-zone', 'editor');
    expect(activePane).toHaveClass('border-primary-default/50');
    expect(inactivePane).not.toHaveClass('border-primary-default/50');
  });

  it('only routes active-pane requests to the active document detail', () => {
    renderWorkspace();

    const inactiveDetail = screen.getByTestId('document-detail-Left note');
    const activeDetail = screen.getByTestId('document-detail-Right note');

    expect(inactiveDetail).toHaveAttribute('data-focus-request', '0');
    expect(inactiveDetail).toHaveAttribute('data-search-request', '0');
    expect(inactiveDetail).toHaveAttribute('data-attach-request', '0');
    expect(inactiveDetail).toHaveAttribute('data-share-open', 'false');
    expect(inactiveDetail).toHaveAttribute('data-inspector-collapsed', 'true');

    expect(activeDetail).toHaveAttribute('data-focus-request', '9');
    expect(activeDetail).toHaveAttribute('data-search-request', '11');
    expect(activeDetail).toHaveAttribute('data-attach-request', '7');
    expect(activeDetail).toHaveAttribute('data-share-open', 'true');
    expect(activeDetail).toHaveAttribute('data-inspector-collapsed', 'false');
  });

  it('passes per-pane inspector collapsed state independently when provided', () => {
    renderWorkspace({
      isPaneInspectorCollapsed: (paneId) => paneId !== 'pane-a',
    });

    expect(screen.getByTestId('document-detail-Left note')).toHaveAttribute('data-inspector-collapsed', 'false');
    expect(screen.getByTestId('document-detail-Right note')).toHaveAttribute('data-inspector-collapsed', 'true');
  });

  it('does not route a request to another workspace or document inside the same pane', () => {
    const props = createWorkspaceProps();
    const { rerender } = render(<DocumentWorkspace {...props} />);
    rerender(<DocumentWorkspace {...props} scopeKey="local:other" />);
    expect(screen.getByTestId('document-detail-Right note')).toHaveAttribute('data-search-request', '0');
    rerender(<DocumentWorkspace {...props} getPaneView={candidate => {
      const view = createView(candidate);
      return { ...view, activeTab: { ...view.activeTab!, noteId: 'other-note' } };
    }} />);
    expect(screen.getByTestId('document-detail-Right note')).toHaveAttribute('data-search-request', '0');
  });

  it('changes the editor identity without remounting document controls when the active tab changes', () => {
    const firstPane = pane('pane-a', ['tab-a', 'tab-b'], 'tab-a');
    const props = createWorkspaceProps({ activePaneId: 'pane-a', panes: [firstPane] });
    const { rerender } = render(<DocumentWorkspace {...props} />);
    const firstDetail = screen.getByTestId('document-detail-Left note');
    const firstMountId = firstDetail.getAttribute('data-mount-id');
    expect(firstDetail.getAttribute('data-editor-key')).toMatch(/^tab-a:/);

    const secondPane = pane('pane-a', ['tab-a', 'tab-b'], 'tab-b');
    rerender(<DocumentWorkspace {...props} panes={[secondPane]} />);

    expect(screen.getByTestId('document-detail-Left note'))
      .toHaveAttribute('data-mount-id', firstMountId);
    expect(screen.getByTestId('document-detail-Left note').getAttribute('data-editor-key')).toMatch(/^tab-b:/);
  });

  it('keeps the document detail mounted for updates within the same tab', () => {
    const activePane = pane('pane-a', ['tab-a'], 'tab-a');
    const props = createWorkspaceProps({ activePaneId: 'pane-a', panes: [activePane] });
    const { rerender } = render(<DocumentWorkspace {...props} />);
    const firstMountId = screen.getByTestId('document-detail-Left note').getAttribute('data-mount-id');

    rerender(
      <DocumentWorkspace
        {...props}
        getPaneView={(candidate) => ({ ...createView(candidate), content: 'Updated content' })}
      />,
    );

    expect(screen.getByTestId('document-detail-Left note')).toHaveAttribute('data-mount-id', firstMountId);
  });

  it('keeps the document detail mounted when a draft materializes in place', () => {
    const activePane = pane('pane-a', ['draft-tab'], 'draft-tab');
    const draftView = createView(activePane);
    const props = createWorkspaceProps({
      activePaneId: 'pane-a',
      getPaneView: () => ({ ...draftView, isDraft: true }),
      panes: [activePane],
    });
    const { rerender } = render(<DocumentWorkspace {...props} />);
    const firstMountId = screen.getByTestId('document-detail-Left note').getAttribute('data-mount-id');

    rerender(
      <DocumentWorkspace
        {...props}
        getPaneView={() => ({
          ...draftView,
          activeTab: draftView.activeTab && { ...draftView.activeTab, noteId: 'saved-note' },
          isDraft: false,
        })}
      />,
    );

    expect(screen.getByTestId('document-detail-Left note')).toHaveAttribute('data-mount-id', firstMountId);
  });

  it('keeps pane focus wiring unchanged', () => {
    const props = renderWorkspace();

    fireEvent.focus(screen.getByTestId('document-detail-Left note'));
    fireEvent.focus(screen.getByTestId('document-detail-Right note'));

    expect(props.onFocusPane).toHaveBeenCalledWith('pane-a');
    expect(props.onFocusPane).toHaveBeenCalledWith('pane-b');
  });

  it('gives panes of one note the same document, and panes of two notes their own', () => {
    const documentKeys = () => ['Left note', 'Right note'].map((title) => (
      screen.getByTestId(`document-detail-${title}`).getAttribute('data-document-key')
    ));
    const props = createWorkspaceProps();
    const { rerender } = render(<DocumentWorkspace {...props} />);
    expect(documentKeys()).toEqual(['["personal","note:[\\"hackmd\\",null,\\"tab-a-note\\"]"]', '["personal","note:[\\"hackmd\\",null,\\"tab-b-note\\"]"]']);

    rerender(<DocumentWorkspace {...props} getPaneView={(candidate) => {
      const view = createView(candidate);
      return { ...view, activeTab: view.activeTab && { ...view.activeTab, noteId: 'same-note' } };
    }} />);
    expect(documentKeys()).toEqual(['["personal","note:[\\"hackmd\\",null,\\"same-note\\"]"]', '["personal","note:[\\"hackmd\\",null,\\"same-note\\"]"]']);
  });

  it('labels the split pane resize separator', () => {
    renderWorkspace();

    const separator = screen.getByLabelText('Resize document panes side by side, between pane 1 and pane 2');

    expect(separator).toHaveAttribute('id', 'document-pane-separator-pane-b');
    expect(separator).toHaveClass('pane-gap-sash');
  });

  it('shows a retained draft with copy, export and new-draft actions when the original is missing', () => {
    const props = renderWorkspace({
      getPaneView: vi.fn((candidate: NotePane) => ({
        ...createView(candidate),
        title: 'Edited title',
        content: 'Edited body',
        syncState: 'save_failed' as const,
        unavailable: candidate.paneId === 'pane-a' ? { kind: 'missing' as const, message: 'Local note was not found.', hasDraft: true } : null,
      })),
    });
    const recovery = screen.getByRole('region', { name: 'Unsaved draft' });
    expect(screen.getByRole('alert')).toHaveTextContent('The original note is no longer available. Local note was not found.');
    expect(screen.getByRole('alert')).toHaveTextContent('Copy or export your draft before closing this tab.');
    expect(recovery).toHaveTextContent('Edited body');
    expect(screen.getByTestId('document-detail-Edited title')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open as new draft' }));
    expect(props.onCopyDraft).toHaveBeenCalledWith('Edited body');
    expect(props.onExportDraft).toHaveBeenCalledWith('Edited title', 'Edited body');
    expect(props.onOpenAsNewDraft).toHaveBeenCalledWith('Edited title', 'Edited body', 'pane-a');
    // A missing result can come from an intermediary, so it can be re-checked without writing.
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onRetryLoad).toHaveBeenCalledWith(expect.objectContaining({ tabId: 'tab-a' }));
  });

  it('opens a conflicted draft as a new draft in the same pane', () => {
    const props = renderWorkspace({
      getPaneView: vi.fn((candidate: NotePane) => ({ ...createView(candidate), content: `${candidate.paneId} body` })),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open Right note as new draft' }));
    expect(props.onOpenAsNewDraft).toHaveBeenCalledWith('Right note', 'pane-b body', 'pane-b');
  });

  it('offers retry for a temporary read error and no draft actions without a draft', () => {
    const props = renderWorkspace({
      panes: [pane('pane-a', ['tab-a'], 'tab-a')],
      activePaneId: 'pane-a',
      getPaneView: vi.fn((candidate: NotePane) => ({
        ...createView(candidate),
        unavailable: { kind: 'read_error' as const, message: 'EACCES: permission denied', hasDraft: false, isRetrying: false },
      })),
    });
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded. EACCES: permission denied');
    expect(screen.queryByRole('button', { name: 'Copy draft' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onRetryLoad).toHaveBeenCalledWith(expect.objectContaining({ tabId: 'tab-a' }));
  });

  it('calls onEqualizeSplit when a pane separator is double-clicked', () => {
    const onEqualizeSplit = vi.fn();
    const props = renderWorkspace({ onEqualizeSplit });
    if (props.layout.type !== 'split') throw new Error('Expected a split');

    fireEvent.doubleClick(screen.getByRole('separator'));

    expect(onEqualizeSplit).toHaveBeenCalledWith(props.layout.id);
  });

  it('puts each pane\'s header directly above its card, telling it where the pane sits', () => {
    const panes = [pane('pane-a', ['tab-a']), pane('pane-b', ['tab-b']), pane('pane-c', ['tab-c'])];
    // pane-a | (pane-b over pane-c)
    const layout = splitLayoutPane(reconcileLayout(null, ['pane-a', 'pane-b']), 'pane-b', 'pane-c', 'down');
    const renderPaneHeader = vi.fn((candidate: NotePane, placement: { topRow: boolean; leading: boolean; trailing: boolean }) => (
      <div
        data-testid={`header-${candidate.paneId}`}
        data-top-row={String(placement.topRow)}
        data-leading={String(placement.leading)}
        data-trailing={String(placement.trailing)}
      />
    ));
    renderWorkspace({ panes, layout, renderPaneHeader });

    for (const id of ['pane-a', 'pane-b', 'pane-c']) {
      const header = screen.getByTestId(`header-${id}`);
      expect(header.nextElementSibling).toHaveAttribute('data-document-pane-id', id);
    }
    expect(screen.getByTestId('header-pane-a')).toHaveAttribute('data-top-row', 'true');
    expect(screen.getByTestId('header-pane-a')).toHaveAttribute('data-leading', 'true');
    expect(screen.getByTestId('header-pane-b')).toHaveAttribute('data-top-row', 'true');
    expect(screen.getByTestId('header-pane-b')).toHaveAttribute('data-leading', 'false');
    expect(screen.getByTestId('header-pane-b')).toHaveAttribute('data-trailing', 'true');
    expect(screen.getByTestId('header-pane-a')).toHaveAttribute('data-trailing', 'false');
    expect(screen.getByTestId('header-pane-c')).toHaveAttribute('data-top-row', 'false');
    expect(screen.getByTestId('header-pane-c')).toHaveAttribute('data-trailing', 'false');
  });

  it('treats a zoomed pane as the top-left one', () => {
    const panes = [pane('pane-a', ['tab-a']), pane('pane-b', ['tab-b'])];
    const renderPaneHeader = vi.fn((candidate: NotePane, placement: { topRow: boolean; leading: boolean; trailing: boolean }) => (
      <div
        data-testid={`header-${candidate.paneId}`}
        data-top-row={String(placement.topRow)}
        data-leading={String(placement.leading)}
        data-trailing={String(placement.trailing)}
      />
    ));
    renderWorkspace({ panes, zoomedPaneId: 'pane-b', renderPaneHeader });

    expect(screen.getByTestId('header-pane-b')).toHaveAttribute('data-leading', 'true');
    expect(screen.getByTestId('header-pane-b')).toHaveAttribute('data-trailing', 'true');
    expect(screen.getByTestId('header-pane-b')).toHaveAttribute('data-top-row', 'true');
    expect(screen.getByTestId('header-pane-a')).toHaveAttribute('data-leading', 'false');
  });

  it('shows the empty header above the blank state', () => {
    renderWorkspace({
      panes: [pane('pane-a', [], undefined)],
      emptyHeader: <div data-testid="empty-header" />,
    });

    expect(screen.getByTestId('empty-header')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No note selected' })).toBeInTheDocument();
  });
});
