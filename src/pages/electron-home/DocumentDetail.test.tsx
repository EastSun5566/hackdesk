import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';
import { FILE_MANAGER } from '@/lib/file-manager';
import { EDITOR_CONTENT_MAX_WIDTH, EDITOR_SIDE_PADDING } from '@/lib/editor-content-layout';
import { toast } from '@/components/ui/toast';
import { openDocument } from '@/core/documents/open-documents';
import { registerEditor } from '@/core/editors';
import type { ViewComponent } from '@/core/plugin-api';
import type { DocumentSummary, NoteComment } from '@/lib/electron-api';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';
import {
  expectDisabledToolbarAction,
  expectMenuReturnsFocus,
  expectToolbarRovingFocus,
} from '@/test/accessibility-contracts';
import { createFakeEditor } from '@/test/fake-editor';
import { callFakeHackmd } from '@/test/fake-hackmd';

import { TeamNameLookupContext } from './NoteSummaryCard';
import { DocumentDetail, type DocumentDetailActions, type DocumentDetailProps } from './DocumentDetail';
import { DocumentActionsProvider } from './DocumentActionsContext';

/** The view's props plus the actions its pane provides. */
type DocumentDetailTestProps = DocumentDetailProps & { actions: DocumentDetailActions };
import { formatDate } from './ui';

const markdownEditorFocus = vi.hoisted(() => vi.fn());
const markdownEditorReady = vi.hoisted(() => ({ current: true }));
const markdownEditorInsertText = vi.hoisted(() => vi.fn());
const markdownEditorOpenSearch = vi.hoisted(() => vi.fn());
const markdownEditorRevealText = vi.hoisted(() => vi.fn(() => true));
const markdownEditorRevealRange = vi.hoisted(() => vi.fn(() => true));
const markdownEditorSetCursor = vi.hoisted(() => vi.fn());
const brokenView = vi.hoisted(() => ({ fixed: false }));
const markdownEditorMounts = vi.hoisted(() => ({ nextId: 0 }));

vi.mock('./plugins', async (importOriginal) => {
  const { lazy } = await import('react');
  const Board: ViewComponent = ({ document, state, setState }) => (
    <>
      <button type="button" onClick={() => setState({ row: 2 })}>{`Board of ${document.text} at ${JSON.stringify(state)}`}</button>
      <button type="button" onClick={() => document.edit({ from: 0, insert: '# ' })}>Make it a heading</button>
      <button type="button" onClick={() => document.reveal(document.text.length)}>Go to the end</button>
    </>
  );
  const original = await importOriginal<typeof import('./plugins')>();
  const documentViews = [
    { id: 'acme.a.board', pluginId: 'acme.a', title: 'Board', noteType: 'slide', Component: Board },
    { id: 'acme.a.any', pluginId: 'acme.a', title: 'Map', noteType: 'any', Component: Board },
    { id: 'acme.a.lazy', pluginId: 'acme.a', title: 'Late board', Component: lazy(async () => ({ default: Board })) },
    { id: 'acme.b.broken', pluginId: 'acme.b', title: 'Broken', Component: () => { throw new Error('boom'); } },
  ].map((view) => ({ ...view, key: view.id }));
  return {
    ...original,
    usePluginContributions: () => ({
      ...original.usePluginContributions(),
      documentViews: brokenView.fixed
        ? documentViews.map((view) => (view.id === 'acme.b.broken' ? { ...view, key: 'acme.b.broken 2', Component: Board } : view))
        : documentViews,
    }),
  };
});

vi.mock('./NoteComments', () => ({
  CommentsSection: ({ onRevealComment }: { onRevealComment: (comment: Partial<NoteComment>) => void }) => (
    <button type="button" onClick={() => onRevealComment({ excerpt: 'ship date' })}>Show comment</button>
  ),
}));

vi.mock('@/components/NoteComparisonView', () => ({ NoteComparisonView: ({ input, beforeLabel, afterLabel }: { input: { before: string; after: string }; beforeLabel: string; afterLabel: string }) => <><section aria-label={beforeLabel}>{input.before}</section><section aria-label={afterLabel}>{input.after}</section></> }));

vi.mock('./NoteEditor', async () => {
  const React = await import('react');

  return {
    NoteEditor: React.forwardRef((props: {
      documentKey?: string | null;
      editorMode?: string;
      onAttachImage?: (file: File, placeholder: string) => Promise<unknown>;
      onChange: (value: string) => void;
      value: string;
    }, ref) => {
      const [mountId] = React.useState(() => ++markdownEditorMounts.nextId);
      const contentRef = React.useRef<HTMLTextAreaElement | null>(null);

      React.useImperativeHandle(ref, () => markdownEditorReady.current ? ({
        focus: markdownEditorFocus,
        insertText: markdownEditorInsertText,
        openSearch: markdownEditorOpenSearch,
        revealText: markdownEditorRevealText,
        revealRange: markdownEditorRevealRange,
        setCursor: markdownEditorSetCursor,
      }) : null);

      return (
        <>
          <textarea
            ref={contentRef}
            data-document-key={props.documentKey}
            aria-label="Markdown editor"
            data-editor-mode={props.editorMode}
            data-mount-id={mountId}
            value={props.value}
            onChange={(event) => props.onChange(event.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              const file = new File(['image-bytes'], 'pasted.png', { type: 'image/png' });
              Object.defineProperty(file, 'arrayBuffer', {
                value: async () => new ArrayBuffer(11),
              });
              void props.onAttachImage?.(file, '![Uploading image fixture...]()');
            }}
          >
            Paste image fixture
          </button>
        </>
      );
    }),
  };
});

function documentSummary(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    content: '# Hello',
    createdAtMillis: null,
    description: '',
    folderPaths: [],
    id: 'note-1',
    lastChangeUser: null,
    permalink: null,
    publishLink: 'https://hackmd.io/note-1',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: 'note-1',
    tags: [],
    tagsUpdatedAtMillis: null,
    provider: 'hackmd',
    workspace: null,
    title: 'Hello',
    titleUpdatedAtMillis: null,
    updatedAtMillis: 1_700_000_000_000,
    userPath: null,
    writePermission: 'owner',
    ...overrides,
  };
}

type DocumentDetailPropsOverrides = Partial<Omit<DocumentDetailProps, 'documentState' | 'layout' | 'status'>> & {
  actions?: Partial<DocumentDetailActions>;
  documentState?: Partial<DocumentDetailProps['documentState']>;
  layout?: Partial<DocumentDetailProps['layout']>;
  status?: Partial<DocumentDetailProps['status']>;
};

function renderDocumentDetail(overrides: DocumentDetailPropsOverrides = {}) {
  const document = documentSummary();
  const props: DocumentDetailTestProps = {
    actions: {
      onContentChange: vi.fn(),
      onCopyLink: vi.fn(),
      onCopyMarkdownLink: vi.fn(),
      onDelete: vi.fn(),
      onExportMarkdown: vi.fn(),
      onOpenEditor: vi.fn(),
      onOpenExternal: vi.fn(),
      onRevealInFinder: vi.fn(),
      onReloadFromDisk: vi.fn(),
      onReloadRemote: vi.fn(),
      onOpenAsNewDraft: vi.fn(),
      onSave: vi.fn(),
      onSaveAsCopy: vi.fn(),
      onSaveMetadata: vi.fn(),
      onSaveSharing: vi.fn(),
      onShareOpenChange: vi.fn(),
      onShowView: vi.fn(),
      onViewStateChange: vi.fn(),
      onTitleChange: vi.fn(),
      onToggleInspector: vi.fn(),
      onAttachImage: vi.fn(async () => undefined),
    },
    documentState: {
      documentKey: null,
      content: document.content,
      document,
      isDraft: false,
      selectedNote: { title: document.title },
      syncState: 'idle',
      title: document.title,
    },
    editorKey: 'tab-1',
    editorMode: 'standard',
    folderTree: buildHackmdFolderTree([]),
    layout: {
      focusZone: 'editor',
      attachImageRequestId: 0,
      focusRequestId: 0,
      inspectorCollapsed: true,
      inspectorPanelId: 'inspector-test',
      searchRequestId: 0,
      shareOpen: false,
    },
    status: {
      deleting: false,
      loading: false,
      saving: false,
      savingMetadata: false,
      uploadingImage: false,
    },
  };
  const mergedProps: DocumentDetailTestProps = {
    ...props,
    ...overrides,
    actions: { ...props.actions, ...overrides.actions },
    documentState: { ...props.documentState, ...overrides.documentState },
    layout: { ...props.layout, ...overrides.layout },
    status: { ...props.status, ...overrides.status },
  };

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = ({ actions, ...detail }: DocumentDetailTestProps) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <DocumentActionsProvider value={actions}>
          <DocumentDetail {...detail} />
        </DocumentActionsProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
  const renderResult = render(view(mergedProps));

  return {
    ...renderResult,
    props: mergedProps,
    rerenderDocumentDetail: (nextProps: DocumentDetailTestProps) => renderResult.rerender(view(nextProps)),
  };
}

describe('DocumentDetail', () => {
  beforeEach(() => {
    markdownEditorReady.current = true;
    markdownEditorFocus.mockClear();
    markdownEditorInsertText.mockClear();
    markdownEditorOpenSearch.mockClear();
    markdownEditorRevealText.mockClear();
    markdownEditorMounts.nextId = 0;
  });

  it('shows where the note lives, ending in its title, and each folder shows itself in the sidebar', () => {
    const onRevealFolder = vi.fn();
    const folderPaths = [
      { id: 'folder-blogs', name: 'blogs', icon: null, color: null, parentId: null, clientId: null },
      { id: 'folder-2026', name: '2026', icon: null, color: null, parentId: 'folder-blogs', clientId: null },
    ];
    renderDocumentDetail({
      actions: { onRevealFolder },
      documentState: { document: documentSummary({ folderPaths }), title: 'Collaboration notes' },
    });
    const location = screen.getByRole('navigation', { name: 'Note location' });
    expect(location).toHaveTextContent('My Workspace/blogs/2026/Collaboration notes');
    expect(within(location).getByText('Collaboration notes')).toHaveAttribute('aria-current', 'page');

    fireEvent.click(within(location).getByRole('button', { name: '2026' }));
    expect(onRevealFolder).toHaveBeenLastCalledWith(['folder-blogs', 'folder-2026']);
    fireEvent.click(within(location).getByRole('button', { name: 'My Workspace' }));
    expect(onRevealFolder).toHaveBeenLastCalledWith([]);
  });

  it('shows Present in the header of a slide note only, and presents its unsaved text', () => {
    const onPresent = vi.fn();
    const content = '---\ntype: slide\n---\n\n# Deck, edited';
    const { props, rerenderDocumentDetail } = renderDocumentDetail({ actions: { onPresent }, documentState: { content } });
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    expect(onPresent).toHaveBeenCalledWith({ title: 'Hello', content });

    rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, content: '# Not a deck' } });
    expect(screen.queryByRole('button', { name: 'Present' })).toBeNull();
    rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, content: '# Deck', document: documentSummary({ publishType: 'slide' }) } });
    expect(screen.getByRole('button', { name: 'Present' })).toBeVisible();
  });

  describe('views', () => {
    const uri = 'hackmd://note/note-1';
    const deck = '---\ntype: slide\n---\n\n# Deck';

    it('offers a view for its note type, and for a note already shown in it', () => {
      const { props, rerenderDocumentDetail } = renderDocumentDetail({ documentState: { uri, content: deck } });
      const button = screen.getByRole('button', { name: 'Show Board' });
      expect(button).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(button);
      expect(props.actions.onShowView).toHaveBeenLastCalledWith('acme.a.board');

      rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, content: '# Note' } });
      expect(screen.queryByRole('button', { name: 'Show Board' })).toBeNull();

      rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, content: '# Note', view: 'acme.a.board' } });
      expect(screen.getByRole('button', { name: 'Show Board' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(screen.getByRole('button', { name: 'Show Board' }));
      expect(props.actions.onShowView).toHaveBeenLastCalledWith(null);
    });

    it('offers a view for any note on every note', () => {
      const { props } = renderDocumentDetail({ documentState: { uri, content: '# Note' } });
      const button = screen.getByRole('button', { name: 'Show Map' });
      expect(button).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(button);
      expect(props.actions.onShowView).toHaveBeenLastCalledWith('acme.a.any');
    });

    it('goes back to the editor to show a line, which then has the keyboard', () => {
      const documentState = { uri, documentKey: 'note:alone', content: 'one\ntwo', view: 'acme.a.board' };
      const { props, rerenderDocumentDetail } = renderDocumentDetail({ documentState });
      fireEvent.click(screen.getByRole('button', { name: 'Go to the end' }));
      expect(props.actions.onShowView).toHaveBeenLastCalledWith(null);
      expect(markdownEditorSetCursor).not.toHaveBeenCalled();
      rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, view: undefined } });
      expect(markdownEditorSetCursor.mock.calls).toEqual([[4]]);
      expect(markdownEditorRevealRange.mock.calls).toEqual([[4, 7, 'two']]);
      expect(markdownEditorFocus).toHaveBeenCalled();
    });

    it('shows a line in the note\'s editor in another pane, and stays', () => {
      const { props } = renderDocumentDetail({ documentState: { uri, documentKey: 'note:beside', content: '# One', view: 'acme.a.board' } });
      const editorOfNote = (key: string) => {
        const editor = createFakeEditor({ setCursor: vi.fn(), revealRange: vi.fn(() => true), focus: vi.fn() });
        onTestFinished(registerEditor(document.createElement('div'), editor, key));
        return editor;
      };
      const other = editorOfNote('note:other');
      const beside = editorOfNote('note:beside');
      fireEvent.click(screen.getByRole('button', { name: 'Go to the end' }));
      expect(beside.setCursor.mock.calls).toEqual([[0]]);
      expect(beside.revealRange.mock.calls).toEqual([[0, 5, '# One']]);
      expect(beside.focus).not.toHaveBeenCalled();
      expect(other.setCursor).not.toHaveBeenCalled();
      expect(props.actions.onShowView).not.toHaveBeenCalled();
    });

    it('can still undo what a view did after going to the editor and back', () => {
      const { props, rerenderDocumentDetail } = renderDocumentDetail({ documentState: { uri, documentKey: 'note:back', content: 'Text', view: 'acme.a.board' } });
      const show = (content: string, view?: string) => rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, content, view } });
      fireEvent.click(screen.getByRole('button', { name: 'Make it a heading' }));
      show('# Text');
      expect(screen.getByLabelText('Markdown editor')).toBeVisible();
      show('# Text, longer', 'acme.a.board');
      fireEvent.keyDown(screen.getByRole('region', { name: 'Board' }), { key: 'z', ctrlKey: true });
      expect(props.actions.onContentChange).toHaveBeenLastCalledWith('Text, longer');
    });

    it('shows the note in its view with what the view kept, and the editor when the view is gone', () => {
      const { props, rerenderDocumentDetail } = renderDocumentDetail({
        documentState: { uri, content: '# Text', view: 'acme.a.board', viewStates: { 'acme.a.board': { row: 1 } } },
      });
      expect(screen.queryByLabelText('Markdown editor')).toBeNull();
      const board = within(screen.getByRole('region', { name: 'Board' })).getByRole('button', { name: 'Board of # Text at {"row":1}' });
      fireEvent.click(board);
      expect(props.actions.onViewStateChange).toHaveBeenCalledWith('acme.a.board', { row: 2 });

      rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, view: 'acme.gone.view' } });
      expect(screen.getByLabelText('Markdown editor')).toHaveValue('# Text');
    });

    it('edits the note from its view, in the document its editors share', () => {
      const { props } = renderDocumentDetail({ documentState: { uri, documentKey: 'note:shared', content: 'Text', view: 'acme.a.board' } });
      const editor = openDocument('note:shared', 'Text', vi.fn());
      fireEvent.click(screen.getByRole('button', { name: 'Make it a heading' }));
      expect(props.actions.onContentChange).toHaveBeenCalledWith('# Text');
      expect(editor.document.text.toString()).toBe('# Text');
      editor.close();
    });

    it('gives the view the focus meant for the note', () => {
      const onRequestHandled = vi.fn();
      renderDocumentDetail({ documentState: { uri, view: 'acme.a.board' }, layout: { focusRequestId: 4, onRequestHandled } });
      expect(screen.getByRole('button', { name: /^Board of/ })).toHaveFocus();
      expect(onRequestHandled).toHaveBeenCalledWith(4);
    });

    it('gives a view that is still loading the focus once it is there', async () => {
      renderDocumentDetail({ documentState: { uri, view: 'acme.a.lazy' }, layout: { focusRequestId: 4 } });
      expect(screen.getByRole('region', { name: 'Late board' })).toHaveFocus();
      expect(await screen.findByRole('button', { name: /^Board of/ })).toHaveFocus();
    });

    it('goes back to the editor for what only the editor can do, then does it', async () => {
      const onRequestHandled = vi.fn();
      const { props, rerenderDocumentDetail } = renderDocumentDetail({
        documentState: { uri, view: 'acme.a.board' }, layout: { searchRequestId: 5, onRequestHandled },
      });
      expect(props.actions.onShowView).toHaveBeenLastCalledWith(null);
      expect(onRequestHandled).not.toHaveBeenCalled();
      rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, view: undefined } });
      expect(markdownEditorOpenSearch).toHaveBeenCalledOnce();

      rerenderDocumentDetail(props);
      vi.mocked(props.actions.onShowView).mockClear();
      fireEvent.change(screen.getByLabelText('Attach image'), { target: { files: [new File(['x'], 'x.png', { type: 'image/png' })] } });
      expect(props.actions.onShowView).toHaveBeenLastCalledWith(null);
      expect(markdownEditorInsertText).not.toHaveBeenCalled();
      rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, view: undefined } });
      expect(markdownEditorInsertText).toHaveBeenCalledOnce();
      expect(props.actions.onAttachImage).toHaveBeenCalledOnce();
    });

    it.each([true, false])('says when a comment\'s text is not in the note, also after leaving a view: %s', (inView) => {
      const info = vi.spyOn(toast, 'info').mockImplementation(() => '');
      markdownEditorRevealText.mockReturnValueOnce(true).mockReturnValueOnce(false);
      const { props, rerenderDocumentDetail } = renderDocumentDetail({
        actions: { onVersionsOpenChange: vi.fn() }, documentState: { uri }, layout: { inspectorCollapsed: false },
      });
      const showComment = () => {
        if (inView) rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, view: 'acme.a.board' } });
        fireEvent.click(screen.getByRole('button', { name: 'Show comment' }));
        rerenderDocumentDetail(props);
      };
      showComment();
      expect(markdownEditorRevealText).toHaveBeenCalledWith('ship date');
      expect(info).not.toHaveBeenCalled();
      showComment();
      expect(info).toHaveBeenCalledWith("Couldn't find the commented text in this note.");
      info.mockRestore();
    });

    it('keeps the rest of the note when a view fails, and shows the view once its plugin is reloaded', () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { props, rerenderDocumentDetail } = renderDocumentDetail({ documentState: { uri, content: 'Text', view: 'acme.b.broken' } });
      expect(screen.getByText('Broken stopped working.')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Show Broken' })).toBeVisible();

      brokenView.fixed = true;
      onTestFinished(() => { brokenView.fixed = false; });
      rerenderDocumentDetail({ ...props });
      expect(screen.queryByText('Broken stopped working.')).toBeNull();
      expect(screen.getByRole('button', { name: /^Board of Text/ })).toBeVisible();
      consoleError.mockRestore();
    });
  });

  it('gives a Local Vault note\'s folders their vault paths as IDs', () => {
    const onRevealFolder = vi.fn();
    renderDocumentDetail({
      actions: { onRevealFolder },
      documentState: {
        document: documentSummary({ provider: 'vault', workspace: null, description: 'Projects/Sub/One.md' }),
        title: 'One',
      },
    });
    const location = screen.getByRole('navigation', { name: 'Note location' });
    expect(location).toHaveTextContent('Local Vault/Projects/Sub/One');
    fireEvent.click(within(location).getByRole('button', { name: 'Sub' }));
    expect(onRevealFolder).toHaveBeenCalledWith(['local-folder:Projects', 'local-folder:Projects/Sub']);
  });

  it('names a team workspace in the breadcrumb, falling back to its path', () => {
    const teamDocument = documentSummary({ workspace: 'acme', title: 'Plan' });
    const { actions, ...props } = renderDocumentDetail({ documentState: { document: teamDocument, title: 'Plan' } }).props;
    expect(screen.getByRole('navigation', { name: 'Note location' })).toHaveTextContent('@acme/Plan');

    cleanup();
    render(
      <TooltipProvider>
        <TeamNameLookupContext.Provider value={(teamPath) => (teamPath === 'acme' ? 'Acme Corp' : undefined)}>
          <DocumentActionsProvider value={actions}>
            <DocumentDetail {...props} />
          </DocumentActionsProvider>
        </TeamNameLookupContext.Provider>
      </TooltipProvider>,
    );
    expect(screen.getByRole('navigation', { name: 'Note location' })).toHaveTextContent('Acme Corp/Plan');
  });

  it('shows the final breadcrumb while the note loads, so nothing shifts when it arrives', () => {
    const summary = documentSummary({ workspace: 'team', folderPaths: [{ id: 'folder-1', name: 'Specs' }] as DocumentSummary['folderPaths'] });
    renderDocumentDetail({
      status: { loading: true },
      documentState: { selectedNote: { provider: 'hackmd', workspace: null, id: summary.id, title: 'Plan' } },
      folderTree: buildHackmdFolderTree([summary]),
    });
    expect(screen.getByRole('navigation', { name: 'Note location' })).toHaveTextContent('@team/Specs/Plan');
    expect(screen.getByRole('status', { name: 'Loading note' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading note' })).toHaveStyle({ '--placeholder-max-width': EDITOR_CONTENT_MAX_WIDTH, '--placeholder-padding': EDITOR_SIDE_PADDING });
  });

  it('renders loading and empty branches explicitly', () => {
    renderDocumentDetail({ status: { loading: true } });
    expect(screen.getByRole('status', { name: 'Loading note' })).toHaveAttribute('aria-busy', 'true');

    renderDocumentDetail({
      documentState: {
        document: undefined,
        selectedNote: null,
      },
    });
    expect(screen.getByRole('heading', { name: 'No note selected' })).toBeInTheDocument();
  });

  it('passes the global editor mode to MarkdownEditor', () => {
    renderDocumentDetail({ editorMode: 'vim' });

    expect(screen.getByLabelText('Markdown editor')).toHaveAttribute('data-editor-mode', 'vim');
  });

  it('names the note to its editor, so its editors in other panes share its text', () => {
    renderDocumentDetail({ documentState: { documentKey: 'note:["hackmd",null,"one"]' } });
    expect(screen.getByLabelText('Markdown editor')).toHaveAttribute('data-document-key', 'note:["hackmd",null,"one"]');
  });

  it('resets only the editor when its identity changes without replaying consumed commands', () => {
    const inputClick = vi.spyOn(HTMLInputElement.prototype, 'click');
    const { props, rerenderDocumentDetail } = renderDocumentDetail({
      layout: {
        attachImageRequestId: 1,
        searchRequestId: 1,
      },
    });
    const firstMountId = screen.getByLabelText('Markdown editor').getAttribute('data-mount-id');

    expect(markdownEditorOpenSearch).toHaveBeenCalledTimes(1);
    expect(inputClick).toHaveBeenCalledTimes(1);

    rerenderDocumentDetail({ ...props, editorKey: 'tab-2' });

    expect(screen.getByLabelText('Markdown editor')).not.toHaveAttribute('data-mount-id', firstMountId);
    expect(markdownEditorOpenSearch).toHaveBeenCalledTimes(1);
    expect(inputClick).toHaveBeenCalledTimes(1);
    inputClick.mockRestore();
  });

  it('waits for the editor ref and consumes focus, search and attachment requests once', () => {
    markdownEditorReady.current = false;
    const click = vi.spyOn(HTMLInputElement.prototype, 'click');
    const onRequestHandled = vi.fn();
    const { props, rerenderDocumentDetail } = renderDocumentDetail({
      layout: { focusRequestId: 3, searchRequestId: 4, attachImageRequestId: 5, onRequestHandled },
    });
    expect(markdownEditorFocus).not.toHaveBeenCalled();
    expect(markdownEditorOpenSearch).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(onRequestHandled).not.toHaveBeenCalled();
    markdownEditorReady.current = true;
    rerenderDocumentDetail({ ...props });
    expect(markdownEditorFocus).toHaveBeenCalledTimes(1);
    expect(markdownEditorOpenSearch).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(onRequestHandled.mock.calls).toEqual([[3], [4], [5]]);
    rerenderDocumentDetail({ ...props });
    expect(onRequestHandled).toHaveBeenCalledTimes(3);
    click.mockRestore();
  });

  it('does not execute canceled commands when another editor becomes ready', () => {
    markdownEditorReady.current = false;
    const click = vi.spyOn(HTMLInputElement.prototype, 'click');
    const { props, rerenderDocumentDetail } = renderDocumentDetail({
      layout: { focusRequestId: 3, searchRequestId: 4, attachImageRequestId: 5 },
    });
    markdownEditorReady.current = true;
    rerenderDocumentDetail({ ...props, editorKey: 'tab-2',
      layout: { ...props.layout, focusRequestId: 0, searchRequestId: 0, attachImageRequestId: 0 } });
    expect(markdownEditorFocus).not.toHaveBeenCalled();
    expect(markdownEditorOpenSearch).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it('saves dirty title and content through the structured actions', () => {
    const onSave = vi.fn();
    const document = documentSummary();
    renderDocumentDetail({
      actions: { onSave },
      documentState: {
        content: 'Changed content',
        document,
        title: 'Changed title',
      },
    });

    expect(screen.getByRole('status', { name: 'Sync state: Unsaved' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith({
      content: 'Changed content',
      title: 'Changed title',
    });
  });

  it('renders an unsaved draft as an editable document without note-only actions', () => {
    const onSave = vi.fn();
    renderDocumentDetail({
      actions: { onSave },
      documentState: {
        content: 'Draft body',
        document: undefined,
        isDraft: true,
        selectedNote: { title: 'Untitled' },
        syncState: 'idle',
        title: 'Untitled',
      },
    });

    expect(screen.getByText('Unsaved draft')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'No note selected' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith({
      content: 'Draft body',
      title: 'Untitled',
    });
    expect(screen.queryByRole('button', { name: 'Pane actions' })).not.toBeInTheDocument();
  });

  it('uses precise sync badge copy with polite status semantics and reduced-motion spinners', () => {
    renderDocumentDetail({
      documentState: { syncState: 'loading' },
    });

    const loadingBadge = screen.getByRole('status', { name: 'Sync state: Loading…' });
    expect(loadingBadge).toHaveAttribute('aria-live', 'polite');
    expect(loadingBadge).toHaveAttribute('aria-atomic', 'true');
    expect(loadingBadge.querySelector('.animate-spin')).toHaveClass('motion-reduce:animate-none');

    cleanup();

    renderDocumentDetail({
      documentState: {
        content: 'Changed content',
        syncState: 'saved',
      },
      status: { saving: true },
    });

    const savingBadge = screen.getByRole('status', { name: 'Sync state: Saving…' });
    expect(savingBadge.querySelector('.animate-spin')).toHaveClass('motion-reduce:animate-none');
    expect(screen.getByRole('button', { name: 'Save' }).querySelector('.animate-spin')).toHaveClass('motion-reduce:animate-none');

    cleanup();

    renderDocumentDetail({
      documentState: {
        content: 'Changed content',
        syncState: 'save_failed',
      },
    });

    expect(screen.getByRole('status', { name: 'Sync state: Save failed' })).toBeVisible();
  });

  it('does not auto-save local dirty documents', () => {
    vi.useFakeTimers();
    const onSave = vi.fn();
    try {
      const document = documentSummary({
        provider: 'vault', workspace: null,
      });
      renderDocumentDetail({
        actions: { onSave },
        documentState: {
          content: 'Changed content',
          document,
          title: 'Changed title',
        },
      });

      vi.advanceTimersByTime(1_000);

      expect(onSave).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes editor image attachments and their placeholder to the tab attach action', async () => {
    const onAttachImage = vi.fn<DocumentDetailActions['onAttachImage']>(async () => undefined);
    renderDocumentDetail({
      actions: { onAttachImage },
      documentState: {
        document: documentSummary(),
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Paste image fixture' }));

    await waitFor(() => expect(onAttachImage).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'pasted.png' }),
      '![Uploading image fixture...]()',
    ));
  });

  it('attaches an image from the document file picker without saving the note', async () => {
    const onSave = vi.fn();
    const onAttachImage = vi.fn<DocumentDetailActions['onAttachImage']>(async () => undefined);
    const document = documentSummary();
    renderDocumentDetail({
      actions: {
        onSave,
        onAttachImage,
      },
      documentState: {
        document,
      },
      layout: {
        attachImageRequestId: 1,
      },
    });
    const file = new File(['image-bytes'], 'selected].png', { type: 'image/png' });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new ArrayBuffer(11),
    });

    fireEvent.change(screen.getByLabelText('Attach image'), {
      target: {
        files: [file],
      },
    });

    // The placeholder is inserted first, so the upload can finish in this tab after switching away.
    await waitFor(() => expect(onAttachImage).toHaveBeenCalledWith(file, expect.stringMatching(/^!\[Uploading image [0-9a-f]{8}\.\.\.\]\(\)$/)));
    expect(markdownEditorInsertText).toHaveBeenCalledWith(onAttachImage.mock.calls[0][1]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('offers disk change recovery actions without discarding the draft', () => {
    const onReloadFromDisk = vi.fn();
    const onSaveAsCopy = vi.fn();
    const document = documentSummary({
      content: 'Disk content',
      provider: 'vault', workspace: null,
      title: 'Disk title',
    });
    renderDocumentDetail({
      actions: {
        onReloadFromDisk,
        onSaveAsCopy,
      },
      documentState: {
        content: 'Draft content',
        document,
        recovery: {
          kind: 'disk_changed',
          message: 'File changed on disk. Reload it or save a copy before writing.',
        },
        title: 'Draft title',
      },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('File changed on disk. Your draft is still open.');

    fireEvent.click(screen.getByRole('button', { name: 'Reload from disk' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save as copy' }));

    expect(onReloadFromDisk).toHaveBeenCalledWith(document);
    expect(onSaveAsCopy).toHaveBeenCalledWith(document, {
      content: 'Draft content',
      title: 'Draft title',
    });
  });

  it('compares the draft and current disk content without invoking destructive recovery actions', async () => {
    const onReloadFromDisk = vi.fn();
    const onSaveAsCopy = vi.fn();
    renderDocumentDetail({
      actions: { onReloadFromDisk, onSaveAsCopy, onReadComparison: async () => ({ title: 'Disk title', content: 'External edit' }) },
      documentState: {
        title: 'Draft title', content: 'Recovered edit',
        document: documentSummary({ title: 'Disk title', content: 'External edit', provider: 'vault', workspace: null }),
        recovery: { kind: 'disk_changed', message: 'File changed on disk.' },
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Compare with disk' }));
    const dialog = await screen.findByRole('dialog', { name: 'Compare with disk' });
    expect(await within(dialog).findByRole('region', { name: 'Your draft' })).toHaveTextContent('Recovered edit');
    expect(within(dialog).getByRole('region', { name: 'On disk' })).toHaveTextContent('External edit');
    expect(onReloadFromDisk).not.toHaveBeenCalled();
    expect(onSaveAsCopy).not.toHaveBeenCalled();
  });

  it('offers HackMD change recovery without saving over the remote note', async () => {
    const onReloadRemote = vi.fn();
    const onOpenAsNewDraft = vi.fn();
    const onSave = vi.fn();
    const document = documentSummary({ title: 'Remote title', content: 'Changed on HackMD' });
    renderDocumentDetail({
      actions: { onReloadRemote, onOpenAsNewDraft, onSave, onReadComparison: async () => ({ title: 'Remote title', content: 'Changed on HackMD' }) },
      documentState: {
        title: 'Draft title', content: 'My edit', document,
        recovery: { kind: 'remote_changed', message: 'This note changed on HackMD.' },
      },
    });

    expect(screen.getByText('This note changed on HackMD. Your draft is still open.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save as copy' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Compare with HackMD' }));
    const dialog = await screen.findByRole('dialog', { name: 'Compare with HackMD' });
    expect(await within(dialog).findByRole('region', { name: 'Your draft' })).toHaveTextContent('My edit');
    expect(within(dialog).getByRole('region', { name: 'On HackMD' })).toHaveTextContent('Changed on HackMD');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Open as new draft' }));
    expect(onOpenAsNewDraft).toHaveBeenCalledWith('Draft title', 'My edit');
    fireEvent.click(screen.getByRole('button', { name: 'Reload from HackMD' }));
    expect(onReloadRemote).toHaveBeenCalledWith(document);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('hides HackMD-only inspector controls for local documents', () => {
    renderDocumentDetail({
      documentState: {
        document: documentSummary({
          description: 'Projects/Note.md',
          provider: 'vault', workspace: null,
        }),
      },
    });

    expect(screen.queryByRole('button', { name: 'Share note' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Version history' })).not.toBeInTheDocument();
    expect(screen.queryByText('Share…')).not.toBeInTheDocument();
  });

  it('keeps the remote header concise and leaves permissions to inspector surfaces', () => {
    renderDocumentDetail({
      documentState: {
        document: documentSummary({
          folderPaths: [{
            clientId: null,
            color: null,
            icon: null,
            id: 'folder-1',
            name: 'Projects',
            parentId: null,
          }],
          readPermission: 'owner',
          provider: 'hackmd',
          workspace: 'team-a',
          writePermission: 'signed_in',
        }),
      },
    });

    // The path shows where the note lives; the date moves to its tooltip.
    expect(screen.getByTitle(`Updated ${formatDate(1_700_000_000_000)}`)).toHaveTextContent('@team-a/Projects');
    expect(screen.queryByText(formatDate(1_700_000_000_000))).not.toBeInTheDocument();
    expect(screen.queryByText('owner read')).not.toBeInTheDocument();
    expect(screen.queryByText('signed_in write')).not.toBeInTheDocument();
  });

  it('shows a vault note\'s folders without its file name, and keeps a saved state out of sight', () => {
    renderDocumentDetail({
      documentState: {
        document: documentSummary({
          description: 'Projects/Plans/Note.md',
          provider: 'vault', workspace: null,
        }),
        syncState: 'saved',
      },
    });

    expect(screen.getByTitle(/^Updated /)).toHaveTextContent('Local Vault/Projects/Plans');
    expect(screen.queryByText('Note.md')).not.toBeInTheDocument();
    // Still announced, but the tab dot is the only visible save state.
    expect(screen.getByRole('status', { name: 'Sync state: Saved' })).toHaveClass('sr-only');
    expect(screen.queryByText('Saved locally')).not.toBeInTheDocument();
  });

  it('shows the sync state when the note needs attention', () => {
    renderDocumentDetail({ documentState: { syncState: 'save_failed' } });
    expect(screen.getByRole('status', { name: /^Sync state: / })).not.toHaveClass('sr-only');
  });

  it('keeps document actions out of sight until needed, and in view while there are unsaved changes or a view', () => {
    const { props, rerenderDocumentDetail } = renderDocumentDetail();
    const actions = () => screen.getByRole('toolbar', { name: 'Document actions' }).parentElement!;
    expect(actions()).toHaveClass('opacity-0');

    // The way back to the editor stays in sight.
    rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, uri: 'hackmd://note/note-1', view: 'acme.a.board' } });
    expect(actions()).not.toHaveClass('opacity-0');
    rerenderDocumentDetail({ ...props, documentState: { ...props.documentState, title: 'Renamed' } });
    expect(actions()).not.toHaveClass('opacity-0');
  });

  it('keeps a single editor surface and inspector actions wired', () => {
    const onToggleInspector = vi.fn();
    renderDocumentDetail({
      actions: { onToggleInspector },
      layout: {
        inspectorCollapsed: false,
      },
    });

    expect(screen.getByRole('toolbar', { name: 'Document actions' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse note details' }));

    expect(screen.getByLabelText('Markdown editor')).toHaveValue('# Hello');
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(onToggleInspector).toHaveBeenCalledOnce();
  });

  it('shows Note Details as an overlay over the editor that Escape closes, unless a field takes Escape', () => {
    const onToggleInspector = vi.fn();
    renderDocumentDetail({ actions: { onToggleInspector }, layout: { inspectorCollapsed: false } });

    const details = screen.getByRole('complementary', { name: 'Note details' });
    const overlay = document.getElementById('inspector-test')!;
    expect(overlay).toContainElement(details);
    expect(overlay).toHaveClass('absolute');
    expect(overlay).not.toHaveAttribute('hidden');

    const field = details.querySelector<HTMLElement>('button, input, textarea, [tabindex]')!;
    field.addEventListener('keydown', event => { if (event.key === 'Escape') event.preventDefault(); }, { once: true });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onToggleInspector).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onToggleInspector).toHaveBeenCalledOnce();
  });

  it('keeps the closed Note Details out of view and reach', () => {
    renderDocumentDetail({ layout: { inspectorCollapsed: true } });
    const overlay = document.getElementById('inspector-test')!;
    expect(overlay).toHaveAttribute('inert');
    expect(overlay).toHaveAttribute('data-state', 'closed');
    expect(overlay).toHaveClass('translate-x-full', 'opacity-0');
    expect(screen.queryByRole('complementary', { name: 'Note details' })).toBeNull();
  });

  it('uses the document toolbar focus contract for editor actions', async () => {
    renderDocumentDetail();

    await expectToolbarRovingFocus('Document actions', [
      'Save',
      'Expand note details',
      'More actions',
    ]);
  });

  it('keeps clean-state save focusable without running save', async () => {
    const onSave = vi.fn();
    renderDocumentDetail({ actions: { onSave } });

    const saveButton = screen.getByRole('button', { name: 'Save' });
    fireEvent.mouseOver(saveButton);
    expectDisabledToolbarAction(saveButton, onSave);

    expect(await screen.findByText('No unsaved note changes.')).toBeVisible();
  });

  it('uses clear remote action menu copy and reduced-motion loading indicators', async () => {
    renderDocumentDetail({
      status: {
        deleting: true,
        uploadingImage: true,
      },
    });

    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));

    const menu = await screen.findByRole('menu');
    expect(screen.getByText('Open in HackMD')).toBeVisible();
    expect(screen.getByText('Share…')).toBeVisible();
    expect(screen.getByText('Attach Image…')).toBeVisible();
    expect(screen.getByText('Copy HackMD Link')).toBeVisible();
    expect(screen.queryByText('HackMD')).not.toBeInTheDocument();
    expect(screen.queryByText('Share')).not.toBeInTheDocument();
    expect(menu.querySelectorAll('.animate-spin')).toHaveLength(2);
    for (const spinner of menu.querySelectorAll('.animate-spin')) {
      expect(spinner).toHaveClass('motion-reduce:animate-none');
    }
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('opens version history from the actions menu of a HackMD note', async () => {
    const onVersionsOpenChange = vi.fn();
    renderDocumentDetail({ actions: { onVersionsOpenChange } });

    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Version History…/ }));

    await waitFor(() => expect(onVersionsOpenChange).toHaveBeenCalledWith(true));
  });

  it('opens note settings from the actions menu of a HackMD note', async () => {
    const onNoteMetadataOpenChange = vi.fn();
    renderDocumentDetail({ actions: { onNoteMetadataOpenChange } });

    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Note Settings…/ }));

    await waitFor(() => expect(onNoteMetadataOpenChange).toHaveBeenCalledWith(true));
  });

  it('offers no version history for local notes', async () => {
    renderDocumentDetail({
      actions: { onVersionsOpenChange: vi.fn() },
      documentState: { document: documentSummary({ provider: 'vault', workspace: null }) },
    });

    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));
    await screen.findByRole('menu');
    expect(screen.queryByText(/Version History/)).not.toBeInTheDocument();
  });

  it.each([
    ['HackMD', 'hackmd', ['Open in HackMD', 'Note Settings…', 'Share…', 'Version History…', 'Copy HackMD Link', 'Copy Markdown Link'], [`Reveal in ${FILE_MANAGER}`]],
    ['Local Vault', 'vault', [`Reveal in ${FILE_MANAGER}`], ['Open in HackMD', 'Note Settings…', 'Share…', 'Version History…', 'Copy HackMD Link', 'Copy Markdown Link']],
  ])('offers in the menu what a %s note has', async (_, provider, offered, left) => {
    renderDocumentDetail({
      actions: { onNoteMetadataOpenChange: vi.fn(), onVersionsOpenChange: vi.fn() },
      documentState: { document: documentSummary({ provider }) },
    });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('menu');
    for (const label of offered) expect(menu).toHaveTextContent(label);
    for (const label of left) expect(menu).not.toHaveTextContent(label);
  });

  it.each([['HackMD', 'hackmd', true], ['Local Vault', 'vault', false]])('shows the dialogs and details of HackMD for a %s note: %s', async (_, provider, shown) => {
    window.hackdeskAPI = { settings: { get: async () => ({}) }, providers: { call: callFakeHackmd({ listNoteComments: async () => ({ page: 1, comments: [], hasNext: false }), listNoteVersions: async () => ({ page: 1, versions: [], totalPages: 1, total: 0 }) }) } } as unknown as NonNullable<typeof window.hackdeskAPI>;
    const rest = { actions: { onNoteMetadataOpenChange: vi.fn(), onVersionsOpenChange: vi.fn() }, documentState: { document: documentSummary({ provider }) } };
    for (const [layout, name] of [[{ shareOpen: true }, /^Share/], [{ versionsOpen: true }, /Version/], [{ noteMetadataOpen: true }, /^Note Settings/]] as const) {
      const { unmount } = renderDocumentDetail({ ...rest, layout });
      if (shown) expect(await screen.findByRole('dialog', { name })).toBeVisible();
      else expect(screen.queryByRole('dialog')).toBeNull();
      unmount();
    }
    renderDocumentDetail({ ...rest, layout: { inspectorCollapsed: false } });
    const details = within(screen.getByRole('complementary', { name: 'Note details' }));
    expect(details.queryAllByRole('toolbar')).toHaveLength(shown ? 1 : 0);
    expect(details.queryAllByRole('button', { name: /^Comments/ })).toHaveLength(shown ? 1 : 0);
    delete window.hackdeskAPI;
  });

  it('keeps local action menu focused on file actions', async () => {
    renderDocumentDetail({
      documentState: {
        document: documentSummary({
          description: 'Projects/Note.md',
          provider: 'vault', workspace: null,
        }),
      },
    });

    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));

    await screen.findByRole('menu');
    expect(screen.getByText(`Reveal in ${FILE_MANAGER}`)).toBeVisible();
    expect(screen.getByText('Move to Trash')).toBeVisible();
    expect(screen.queryByText('Open in HackMD')).not.toBeInTheDocument();
    expect(screen.queryByText('Share…')).not.toBeInTheDocument();
    expect(screen.queryByText('Copy HackMD Link')).not.toBeInTheDocument();
  });

  it('returns focus to the document actions trigger when the menu closes', async () => {
    renderDocumentDetail();

    const trigger = screen.getByRole('button', { name: 'More actions' });
    await expectMenuReturnsFocus(trigger, (menu) => {
      fireEvent.keyDown(menu, { key: 'Escape' });
    });
  });
});
