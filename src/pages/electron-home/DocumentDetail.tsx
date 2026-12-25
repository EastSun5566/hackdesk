import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useContext } from 'react';
import { ConflictComparison } from './ConflictComparison';
import { rememberNoteSlideType } from './note-kind';
import { LocalVaultNameContext, useTeamNameLookup } from './NoteSummaryCard';
import { ActionMenuShortcut } from './ActionShortcutContext';
import type { ChangeEvent, CSSProperties } from 'react';
import { getNoteFeatures, getProviderName, noteHas } from '@/core/providers/features';
import { toast } from '@/components/ui/toast';
import {
  AlertCircle,
  CheckCircle2,
  CloudOff,
  ClipboardCopy,
  Copy,
  Download,
  Edit3,
  FilePlus,
  FolderOpen,
  BookOpen,
  History,
  LayoutTemplate,
  ImagePlus,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  PencilLine,
  Presentation,
  RefreshCw,
  Save,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';

import { keepDocument } from '@/core/documents/open-documents';
import { editorOf, type Editor } from '@/core/editors';
import { useAiInline } from '@/features/ai-inline/useAiInline';
import { useDictation } from '@/features/dictation/useDictation';
import { useNoteLinks } from '@/features/note-links/useNoteLinks';
import type { LocalImageContext } from '@/lib/local-image';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import type {
  DocumentSummary,
  NoteComment,
  NoteSummary,
  PluginCommandId,
  PresentationDeck,
  UpdateNoteInput,
} from '@/lib/electron-api';
import type { FolderTree } from '@/lib/hackmd-folders';
import { hasSlideType } from '@/lib/slides';
import type { EditorMode } from '@/lib/settings';
import { FILE_MANAGER } from '@/lib/file-manager';
import { cn } from '@/lib/utils';
import { createImageUploadPlaceholder } from '@/lib/markdown-image';

import { getHackDeskAPI } from '@/lib/electron-api';
import { EmptyState, PanelHeader, PanelShell, ToolbarDropdownMoreTrigger, ToolbarIconButton } from './interaction-primitives';
import { copyNoteContentText } from './useDocumentCommands';
import { usePluginContributions, type DocumentViewEntry } from './plugins';
import { DocumentView } from './DocumentView';
import type { SaveOptions } from './useElectronNoteMutations';
import type { NoteLine } from './useViewDocument';
import { PluginIcon } from './PluginIcon';
import { NoteDetails } from './NoteDetails';
import { NoteEditor, type NoteEditorProps } from './NoteEditor';
import { useNoteLinkOpener, type OpenNoteTarget } from './useNoteLinkOpener';
import { useDocumentActions } from './DocumentActionsContext';
import { BookPane, ChapterNav } from './BookContents';
import { useBookSessionContext, usePaneTabId } from './useBookSession';
import { NoteMetadataDialog } from './NoteMetadataDialog';
import { NoteVersionsDialog } from './NoteVersionsDialog';
import { RenameNoteDialog } from './RenameNoteDialog';
import { EDITOR_CONTENT_MAX_WIDTH, EDITOR_CONTENT_WIDTH, EDITOR_SIDE_PADDING } from '@/lib/editor-content-layout';
import { ShareDialog } from './ShareDialog';
import {
  FOCUS_RING_INSET_CLASS,
  formatDate,
  HACK_MODE_HIDDEN_CLASS,
} from './ui';
import { getLocalImageContext } from './local-vault-adapter';
import type { SelectedNote } from './note-workspace';
import { noteWorkspaceLabel } from './workspace-root-labels';
import {
  INSPECTOR_WIDTH_DEFAULT,
} from './ui-preferences';
import { DOCUMENT_SYNC_STATE_LABELS, syncStateNeedsAttention, type DocumentSyncState } from './document-sync-state';

const NOTE_INSPECTOR_PANEL_ID = 'note-inspector-panel';

export type { DocumentSyncState } from './document-sync-state';

export type DocumentDetailDocumentState = {
  /** Names the note's text (getDocumentKey), which its editors in other panes share. */
  documentKey: string | null;
  /** The note's resource URI, null when nothing says where it is. A plugin's view needs it. */
  uri?: string | null;
  /** The plugin view the tab shows the note in, which may be of a plugin that is gone; then it is the editor. */
  view?: string;
  viewStates?: Record<string, unknown>;
  content: string;
  document?: DocumentSummary;
  isDraft: boolean;
  recovery?: {
    kind: 'disk_changed' | 'remote_changed' | 'save_failed';
    message: string;
  } | null;
  selectedNote?: SelectedNote | null;
  syncState: DocumentSyncState;
  title: string;
};

export type DocumentDetailLayout = {
  aiAssistRequestId?: number;
  dictateRequestId?: number;
  attachImageRequestId: number;
  renameRequestId?: number;
  onRequestHandled?: (id: number) => void;
  focusZone?: string | null;
  focusRequestId: number;
  inspectorCollapsed: boolean;
  inspectorPanelId?: string;
  searchRequestId: number;
  noteMetadataOpen?: boolean;
  shareOpen: boolean;
  versionsOpen?: boolean;
};

export type DocumentDetailStatus = {
  loading: boolean;
  deleting: boolean;
  saving: boolean;
  savingMetadata: boolean;
  uploadingImage: boolean;
};

export type DocumentDetailActions = {
  onContentChange: (content: string) => void;
  onCopyLink: (document: DocumentSummary) => void;
  onCopyMarkdownLink: (document: DocumentSummary) => void;
  onDelete: (document: DocumentSummary) => void;
  onExportMarkdown: (document: DocumentSummary) => void;
  onOpenEditor: (document: DocumentSummary) => void;
  onOpenExternal: (url: string) => void;
  /** Opens a linked note in a tab, switching workspace when needed. */
  onOpenNoteTarget?: OpenNoteTarget;
  /** Shows a folder of the note's location in the sidebar; no IDs means the workspace root. */
  onRevealFolder?: (folderIds: string[]) => void;
  /** Copies this note into the workspace's Templates folder; absent where templates are not offered. */
  onSaveAsTemplate?: () => void;
  /** Shows the note as full-screen slides, unsaved changes included. */
  onPresent?: (deck: PresentationDeck) => void;
  onRevealInFinder: (document: DocumentSummary) => void;
  onReadComparison?: (document: DocumentSummary, signal: AbortSignal) => Promise<{ title: string; content: string }>;
  onReloadFromDisk: (document: DocumentSummary) => void;
  onReloadRemote: (document: DocumentSummary) => void;
  /** Opens the draft as a new unsaved note; the original note is left untouched. */
  onOpenAsNewDraft: (title: string, content: string) => void;
  /** `successMessage` confirms a deliberate change (Rename); routine saves show only in the tab. */
  onSave: (input: UpdateNoteInput, options?: SaveOptions) => void;
  onSaveAsCopy: (document: DocumentSummary, input: UpdateNoteInput) => void;
  onSaveMetadata: (document: DocumentSummary, input: UpdateNoteInput) => void;
  onSaveSharing: (document: DocumentSummary, input: UpdateNoteInput) => void;
  onNoteMetadataOpenChange?: (open: boolean) => void;
  onShareOpenChange: (open: boolean) => void;
  onVersionsOpenChange?: (open: boolean) => void;
  onTitleChange: (title: string) => void;
  onToggleInspector: () => void;
  /** Shows the note in a plugin's view, or with null in the editor, and focuses it. */
  onShowView: (viewId: string | null) => void;
  onViewStateChange: (viewId: string, state: unknown) => void;
  /** Uploads `file` and replaces `placeholder` in this tab's content when done. */
  onAttachImage: (file: File, placeholder: string) => Promise<unknown>;
  onCancelImageUpload?: () => void;
};

export type DocumentDetailProps = {
  documentState: DocumentDetailDocumentState;
  editorKey: string;
  editorMode: EditorMode;
  folderTree: FolderTree;
  layout: DocumentDetailLayout;
  status: DocumentDetailStatus;
};

function getEffectiveSyncState({
  noteDirty,
  saving,
  syncState,
}: {
  noteDirty: boolean;
  saving: boolean;
  syncState: DocumentSyncState;
}): DocumentSyncState {
  if (saving) {
    return 'saving';
  }

  if (syncState === 'save_failed' || syncState === 'conflict') {
    return syncState;
  }

  if (noteDirty) {
    return 'idle';
  }

  return syncState;
}

// Shown on hover, keyboard focus, or while navigation hints are held.
// While hidden, the actions lie over the end of the location instead of keeping their width, so a
// narrow pane still shows the path; once shown, they cover its end with the header background.
const DOCUMENT_ACTIONS_ON_DEMAND_CLASS = 'document-actions-cover absolute inset-y-0 right-4 flex items-center bg-background-default pl-2 opacity-0 transition-opacity group-hover/document-header:opacity-100 group-focus-within/document-header:opacity-100 [html[data-navigation-hints]_&]:opacity-100 [html[data-navigation-hints]_&]:transition-none motion-reduce:transition-none';

function SyncStateBadge({
  state,
}: {
  state: DocumentSyncState;
}) {
  const className = {
    idle: 'border-border-default bg-background-default text-text-subtle',
    loading: 'border-border-default bg-background-default text-text-subtle',
    cached: 'border-primary-default/30 bg-primary-soft text-primary-default',
    saving: 'border-primary-default/30 bg-primary-soft text-primary-default',
    saved: 'border-success-default/30 bg-success-soft text-success-default',
    save_failed: 'border-destructive-default/30 bg-destructive-soft text-destructive-default',
    conflict: 'border-destructive-default/30 bg-destructive-soft text-destructive-default',
  }[state];
  const icon = state === 'loading' || state === 'saving'
    ? <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin motion-reduce:animate-none" />
    : state === 'cached'
      ? <CloudOff aria-hidden="true" className="h-3 w-3" />
      : state === 'save_failed' || state === 'conflict'
        ? <AlertCircle aria-hidden="true" className="h-3 w-3" />
        : <CheckCircle2 aria-hidden="true" className="h-3 w-3" />;

  // The tab's dot covers routine states; the header speaks up only when the note needs attention.
  const needsAttention = syncStateNeedsAttention(state);
  // A save that just finished shows a quiet "Saved" for a moment, in place of a toast.
  const [previousState, setPreviousState] = useState(state);
  const [justSaved, setJustSaved] = useState(false);
  if (previousState !== state) {
    setPreviousState(state);
    setJustSaved(previousState === 'saving' && state === 'saved');
  }
  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

  return (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-just-saved={justSaved || undefined}
      className={needsAttention
        ? cn('inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium', className)
        : justSaved
          ? 'inline-flex h-7 shrink-0 items-center gap-1 px-1 text-xs text-text-subtle animate-in fade-in-0 motion-reduce:animate-none'
          : 'sr-only'}
      aria-label={`Sync state: ${DOCUMENT_SYNC_STATE_LABELS[state]}`}
    >
      {icon}
      {DOCUMENT_SYNC_STATE_LABELS[state]}
    </span>
  );
}

type HeaderPathPart = { label: string; folderIds: string[] };

/** One line: where the note lives, ending in its title, which stays in view as the note scrolls. */
function DocumentBreadcrumb({
  path,
  title,
  updated,
  onRevealFolder,
  book,
}: {
  path: HeaderPathPart[];
  title: string;
  updated?: string;
  onRevealFolder?: (folderIds: string[]) => void;
  /** A chapter's place is its book, not its folder: the book's name, back to its table of contents. */
  book?: { title: string; onOpenContents: () => void };
}) {
  if (book) {
    return (
      <nav aria-label="Note location" className="-ml-1 flex min-h-8 min-w-0 items-center gap-1 overflow-hidden text-sm font-normal text-text-subtle" title={updated}>
        <Tooltip content="Edit table of contents">
          <button
            type="button"
            className={cn('flex min-w-0 items-center gap-1.5 rounded-sm px-1 hover:bg-element-bg-hover hover:text-text-default', FOCUS_RING_INSET_CLASS)}
            aria-label={`${book.title}, edit table of contents`}
            onClick={book.onOpenContents}
          >
            <BookOpen aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{book.title}</span>
          </button>
        </Tooltip>
        <span aria-hidden="true" className="shrink-0 text-text-subtle/60">/</span>
        <span aria-current="page" className="max-w-4/5 shrink-0 truncate px-1 text-text-default">{title}</span>
      </nav>
    );
  }
  return (
    <nav aria-label="Note location" className="-ml-1 flex min-h-8 min-w-0 items-center gap-1 overflow-hidden text-sm font-normal text-text-subtle" title={updated}>
      {path.map((part, index) => (
        <span key={`${part.label}:${index}`} className="contents">
          {index > 0 ? <span aria-hidden="true" className="shrink-0 text-text-subtle/60">/</span> : null}
          {/* Folders give way; the title keeps its length up to most of the line. */}
          {onRevealFolder ? (
            <button
              type="button"
              className={cn('min-w-0 truncate rounded-sm px-1 hover:bg-element-bg-hover hover:text-text-default', FOCUS_RING_INSET_CLASS)}
              onClick={() => onRevealFolder(part.folderIds)}
            >
              {part.label}
            </button>
          ) : <span className="min-w-0 truncate px-1">{part.label}</span>}
        </span>
      ))}
      {path.length ? <span aria-hidden="true" className="shrink-0 text-text-subtle/60">/</span> : null}
      <span aria-current="page" className="max-w-4/5 shrink-0 truncate px-1 text-text-default">{title}</span>
    </nav>
  );
}

/**
 * Where the note lives: its workspace, then its folders. Each part carries the folder IDs down to it,
 * so choosing one can show that folder in the sidebar; the workspace has none.
 */
function getDocumentHeaderPath(document: Pick<NoteSummary, 'description' | 'folderPaths' | 'provider' | 'workspace'>, lookupTeamName: (path: string) => string | undefined, localVaultName?: string | null): HeaderPathPart[] {
  if (document.provider === 'vault') {
    // A vault note's description is its path in the vault; each folder's ID is its own path.
    const folders = (document.description ?? '').split('/').slice(0, -1).filter(Boolean);
    return [
      { label: localVaultName ?? 'Local Vault', folderIds: [] },
      ...folders.map((label, index) => ({
        label,
        folderIds: folders.slice(0, index + 1).map((_, depth) => `local-folder:${folders.slice(0, depth + 1).join('/')}`),
      })),
    ];
  }
  return [
    // The team's name, as the workspace switcher shows it; its path only while teams are loading.
    { label: noteWorkspaceLabel(document, (path) => lookupTeamName(path) ?? `@${path}`), folderIds: [] },
    ...document.folderPaths.map((folder, index) => ({
      label: folder.name,
      folderIds: document.folderPaths.slice(0, index + 1).map(path => path.id),
    })),
  ];
}

export function DocumentDetail({
  documentState,
  editorKey,
  editorMode,
  folderTree,
  layout,
  status,
}: DocumentDetailProps) {
  const actions = useDocumentActions();
  const focusZone = layout.focusZone === undefined ? 'editor' : layout.focusZone ?? undefined;

  return (
    <BookPane document={documentState.document} loading={status.loading}>
      {status.loading ? (
        <LoadingDocumentDetail
          focusZone={focusZone}
          selectedNote={documentState.selectedNote}
          summary={documentState.selectedNote?.id ? folderTree.allNotes.find((entry) => entry.note.id === documentState.selectedNote?.id)?.note : undefined}
          onRevealFolder={actions.onRevealFolder}
        />
      ) : !documentState.document && !documentState.isDraft ? (
        <EmptyDocumentDetail />
      ) : (
        <ActiveDocumentDetail
          documentState={documentState}
          editorKey={editorKey}
          editorMode={editorMode}
          focusZone={focusZone}
          folderTree={folderTree}
          layout={layout}
          status={status}
        />
      )}
    </BookPane>
  );
}

function LoadingDocumentDetail({
  focusZone,
  selectedNote,
  summary,
  onRevealFolder,
}: {
  focusZone?: string;
  selectedNote?: DocumentDetailDocumentState['selectedNote'];
  /** The note as the sidebar already lists it, with its workspace and folders. */
  summary?: NoteSummary;
  onRevealFolder?: (folderIds: string[]) => void;
}) {
  // The list already knows where the note lives, so the header shows its final breadcrumb now and
  // nothing shifts when the content arrives; only the body waits.
  const lookupTeamName = useTeamNameLookup();
  const localVaultName = useContext(LocalVaultNameContext);
  const path = summary ? getDocumentHeaderPath(summary, lookupTeamName, localVaultName) : [];
  // A chapter loading in the book's tab already shows its book as its place, as it will once loaded.
  const bookSession = useBookSessionContext();
  const paneTabId = usePaneTabId();
  const bookPosition = bookSession?.book && selectedNote?.id
    ? bookSession.positionOfNote(selectedNote, paneTabId)
    : null;
  const chapterOf = bookSession?.book && bookPosition && !bookPosition.isBook
    ? { title: bookSession.book.title, onOpenContents: bookSession.openContentsPage }
    : undefined;

  return (
    <PanelShell
      focusZone={focusZone}
      className="h-full min-w-0 flex-1 bg-background-default"
    >
      {selectedNote ? (
        <PanelHeader
          className="relative px-4 py-2.25"
          title={<DocumentBreadcrumb path={path} title={selectedNote.title || 'Untitled'} onRevealFolder={onRevealFolder} book={chapterOf} />}
          titleElement="div"
        />
      ) : null}
      {selectedNote?.provider !== 'vault' && summary?.provider !== 'vault' ? <div role="status" aria-busy="true" aria-label="Loading note" className="mx-auto box-border flex min-h-0 w-(--placeholder-width) max-w-(--placeholder-max-width) flex-1 flex-col gap-4 px-(--placeholder-padding) pt-6 text-(length:--font-size-editor)" style={{ '--placeholder-width': EDITOR_CONTENT_WIDTH, '--placeholder-max-width': EDITOR_CONTENT_MAX_WIDTH, '--placeholder-padding': EDITOR_SIDE_PADDING } as CSSProperties}>
        <div className="h-4 w-2/3 animate-pulse rounded bg-background-hover motion-reduce:animate-none" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-background-hover motion-reduce:animate-none" />
        <div className="mt-4 space-y-3">
          <div className="h-3 w-full animate-pulse rounded bg-background-hover motion-reduce:animate-none" />
          <div className="h-3 w-11/12 animate-pulse rounded bg-background-hover motion-reduce:animate-none" />
          <div className="h-3 w-4/5 animate-pulse rounded bg-background-hover motion-reduce:animate-none" />
        </div>
      </div> : null}
    </PanelShell>
  );
}

function EmptyDocumentDetail() {
  return (
    <PanelShell className="h-full flex-1 bg-background-default">
      <EmptyState title="No note selected" />
    </PanelShell>
  );
}

function ActiveDocumentDetail({
  documentState,
  editorKey,
  editorMode,
  focusZone,
  folderTree,
  layout,
  status,
}: {
  documentState: DocumentDetailDocumentState;
  editorKey: string;
  editorMode: EditorMode;
  focusZone?: string;
  folderTree: FolderTree;
  layout: DocumentDetailLayout;
  status: DocumentDetailStatus;
}) {
  const actions = useDocumentActions();
  const editorRef = useRef<Editor | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledAttachImageRequestRef = useRef(0);
  const lastHandledFocusRequestRef = useRef(0);
  const lastHandledSearchRequestRef = useRef(0);
  const lastHandledAiAssistRequestRef = useRef(0);
  const lastHandledDictateRequestRef = useRef(0);
  const lastHandledRenameRequestRef = useRef(0);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  // The open note's front matter decides its icon in the sidebar and tabs, local notes included,
  // whose list entries carry no text.
  const openNoteId = documentState.document?.id;
  const openNoteIsSlide = hasSlideType(documentState.content);
  useEffect(() => {
    if (openNoteId) rememberNoteSlideType(openNoteId, openNoteIsSlide);
  }, [openNoteId, openNoteIsSlide]);
  const renameRequestId = layout.renameRequestId ?? 0;
  useEffect(() => {
    if (renameRequestId <= lastHandledRenameRequestRef.current) return;
    lastHandledRenameRequestRef.current = renameRequestId;
    layout.onRequestHandled?.(renameRequestId);
    // Rename Note is unavailable for a draft, which takes its title from its first line on save.
    if (documentState.document) setRenameOpen(true);
  }, [documentState.document, layout, renameRequestId]);
  const isTeamNote = Boolean(documentState.document?.workspace);
  const ai = useAiInline({ noteTitle: documentState.title, isTeamNote });
  const openAiMenu = ai?.openMenu;
  const openAiAssist = useCallback(() => {
    if (!openAiMenu?.()) toast.error('Turn on an AI provider in Settings › AI to use AI in the editor.');
  }, [openAiMenu]);
  const dictation = useDictation();
  const openNoteLink = useNoteLinkOpener({
    document: documentState.document,
    openNoteTarget: actions.onOpenNoteTarget,
    openExternal: actions.onOpenExternal,
  });
  const openLink = useCallback((url: string) => void openNoteLink(url), [openNoteLink]);
  const openTarget = useCallback((target: string, kind: 'url' | 'embed') => void openNoteLink(target, kind), [openNoteLink]);
  const linkableNotes = useMemo(() => folderTree.allNotes.map(entry => entry.note), [folderTree.allNotes]);
  const noteLinks = useNoteLinks({ document: documentState.document, notes: linkableNotes, openLink: openTarget });
  const toggleDictation = useCallback(() => {
    if (!dictation) toast.error('Dictation is available in the HackDesk desktop app on macOS 26 or later.');
    else dictation.toggle();
  }, [dictation]);
  const aiExtension = ai?.extension;
  const editorExtensions = useMemo(
    () => [aiExtension, dictation?.extension, noteLinks].filter(extension => extension != null),
    [aiExtension, dictation, noteLinks],
  );
  const inspectorPanelId = layout.inspectorPanelId ?? NOTE_INSPECTOR_PANEL_ID;
  const noteDirty = documentState.isDraft
    || (documentState.document
      ? documentState.title !== documentState.document.title || documentState.content !== documentState.document.content
      : false);
  const onRequestHandled = layout.onRequestHandled;
  const { uri, title, content } = documentState;
  const { onShowView } = actions;
  const viewFrameRef = useRef<HTMLDivElement>(null);
  const { documentViews } = usePluginContributions();
  const view = uri ? documentViews.find(({ id }) => id === documentState.view) : undefined;
  const viewedDocument = useMemo(() => (uri ? { uri, title, text: content } : null), [uri, title, content]);
  const editorTaskRef = useRef<((editor: Editor) => void) | null>(null);
  /** Runs `task` in the editor, going back to it from a view first. Returns false when there is no editor. */
  const withEditor = useCallback((task: (editor: Editor) => void) => {
    const editor = editorRef.current;
    if (editor) {
      task(editor);
      return true;
    }
    if (!view) return false;
    editorTaskRef.current = task;
    onShowView(null);
    return true;
  }, [view, onShowView]);
  const { documentKey } = documentState;
  /** Shows a line in the note's editor in another pane, or else in this tab, which then has the keyboard. */
  const revealLine = useCallback(({ from, to, text }: NoteLine) => {
    const show = (editor: Editor) => {
      editor.setCursor(from);
      if (text) editor.revealRange(from, to, text);
    };
    const beside = documentKey ? editorOf(documentKey) : null;
    if (beside) show(beside);
    else withEditor((editor) => {
      show(editor);
      editor.focus();
    });
  }, [documentKey, withEditor]);
  // Going to the editor and back keeps what the view can undo.
  useLayoutEffect(() => (documentKey ? keepDocument(documentKey) : undefined), [documentKey]);
  // The editor's ref callback is the readiness signal; no delayed focus retries.
  const handleEditorRequests = useCallback((handle: Editor | null) => {
    if (!handle) return;
    if (layout.focusRequestId > lastHandledFocusRequestRef.current) {
      lastHandledFocusRequestRef.current = layout.focusRequestId;
      onRequestHandled?.(layout.focusRequestId);
      handle.focus();
    }
    if (layout.searchRequestId > lastHandledSearchRequestRef.current) {
      lastHandledSearchRequestRef.current = layout.searchRequestId;
      onRequestHandled?.(layout.searchRequestId);
      handle.openSearch();
    }
    if (layout.attachImageRequestId > lastHandledAttachImageRequestRef.current && fileInputRef.current) {
      lastHandledAttachImageRequestRef.current = layout.attachImageRequestId;
      onRequestHandled?.(layout.attachImageRequestId);
      fileInputRef.current.click();
    }
    const aiAssistRequestId = layout.aiAssistRequestId ?? 0;
    if (aiAssistRequestId > lastHandledAiAssistRequestRef.current) {
      lastHandledAiAssistRequestRef.current = aiAssistRequestId;
      onRequestHandled?.(aiAssistRequestId);
      openAiAssist();
    }
    const dictateRequestId = layout.dictateRequestId ?? 0;
    if (dictateRequestId > lastHandledDictateRequestRef.current) {
      lastHandledDictateRequestRef.current = dictateRequestId;
      onRequestHandled?.(dictateRequestId);
      toggleDictation();
    }
  }, [
    layout.focusRequestId, layout.searchRequestId, layout.attachImageRequestId, layout.aiAssistRequestId, layout.dictateRequestId,
    onRequestHandled, openAiAssist, toggleDictation,
  ]);
  // A view takes the focus meant for the note; what only the editor can do brings the editor back.
  useEffect(() => {
    if (!view) return;
    if (layout.focusRequestId > lastHandledFocusRequestRef.current) {
      lastHandledFocusRequestRef.current = layout.focusRequestId;
      onRequestHandled?.(layout.focusRequestId);
      viewFrameRef.current?.focus();
    }
    if (layout.searchRequestId > lastHandledSearchRequestRef.current
      || layout.attachImageRequestId > lastHandledAttachImageRequestRef.current
      || (layout.aiAssistRequestId ?? 0) > lastHandledAiAssistRequestRef.current
      || (layout.dictateRequestId ?? 0) > lastHandledDictateRequestRef.current) onShowView(null);
  }, [
    view, onShowView, onRequestHandled,
    layout.focusRequestId, layout.searchRequestId, layout.attachImageRequestId, layout.aiAssistRequestId, layout.dictateRequestId,
  ]);
  // Anchors point at the saved note; revealRange falls back to the excerpt when unsaved edits moved it.
  const revealComment = useCallback(({ anchor, currentAnchor, excerpt }: NoteComment) => {
    const range = currentAnchor ?? anchor;
    const notFound = () => toast.info("Couldn't find the commented text in this note.");
    if (!excerpt || !withEditor((editor) => {
      const found = range
        ? editor.revealRange(range.offset, range.offset + range.length, excerpt)
        : editor.revealText(excerpt);
      if (!found) notFound();
    })) notFound();
  }, [withEditor]);
  const setEditorRef = useCallback((handle: Editor | null) => {
    editorRef.current = handle;
    handleEditorRequests(handle);
    if (!handle) return;
    const task = editorTaskRef.current;
    editorTaskRef.current = null;
    task?.(handle);
  }, [handleEditorRequests]);

  useEffect(() => {
    handleEditorRequests(editorRef.current);
  }, [handleEditorRequests]);

  const requestAttachImage = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const requestAiAssist = useCallback(() => {
    // Leave the actions menu a frame to close and hand focus back before the editor opens its own.
    withEditor(() => window.requestAnimationFrame(openAiAssist));
  }, [openAiAssist, withEditor]);

  const handleAttachImageFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      return;
    }

    if (!documentState.document) {
      toast.error('Save the draft before attaching images.');
      return;
    }

    const inserted = withEditor((editor) => {
      const placeholder = createImageUploadPlaceholder();
      editor.insertText(placeholder);
      void actions.onAttachImage(file, placeholder);
    });
    if (!inserted) toast.error('Editor is not ready for image insertion.');
  }, [actions, documentState.document, withEditor]);

  const handleFileInputChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';

    if (file) {
      handleAttachImageFile(file);
    }
  }, [handleAttachImageFile]);

  // Let the menu close and return focus before the dialog takes it.
  const openDialogFromMenu = (open: (open: boolean) => void) => {
    setActionsOpen(false);
    window.setTimeout(() => open(true), 0);
  };
  const openNoteMetadataDialogFromMenu = actions.onNoteMetadataOpenChange
    ? () => openDialogFromMenu(actions.onNoteMetadataOpenChange!)
    : undefined;
  const openShareDialogFromMenu = () => openDialogFromMenu(actions.onShareOpenChange);
  const openVersionsDialogFromMenu = actions.onVersionsOpenChange
    ? () => openDialogFromMenu(actions.onVersionsOpenChange!)
    : undefined;

  const bookSession = useBookSessionContext();
  const paneTabId = usePaneTabId();
  const bookPosition = bookSession?.book ? bookSession.positionOf(documentState.document, paneTabId) : null;
  const openBook = bookSession?.book && bookPosition ? { session: { ...bookSession, book: bookSession.book }, position: bookPosition } : null;

  return (
    <PanelShell
      focusZone={focusZone}
      className="h-full min-w-0 flex-1 bg-background-default"
    >
      <DocumentHeader
        actionsOpen={actionsOpen}
        documentState={documentState}
        inspectorPanelId={inspectorPanelId}
        noteDirty={noteDirty}
        onActionsOpenChange={setActionsOpen}
        onAttachImage={requestAttachImage}
        onAiAssist={requestAiAssist}
        onOpenNoteMetadataDialog={openNoteMetadataDialogFromMenu}
        onOpenShareDialog={openShareDialogFromMenu}
        onOpenVersionsDialog={openVersionsDialogFromMenu}
        onOpenRenameDialog={() => openDialogFromMenu(setRenameOpen)}
        layout={layout}
        status={status}
        view={view}
      />
      {openBook?.position.isBook ? (
        // Editing the book's own note edits its table of contents; say so where the reader types.
        <p role="note" data-book-contents-note="" className="flex shrink-0 items-center gap-2 border-b border-border-subtle bg-background-muted px-4 py-1.5 text-xs leading-5 text-text-subtle">
          <BookOpen aria-hidden="true" className="size-3.5 shrink-0 text-icon-subtle" />
          <span className="min-w-0 truncate">
            <span className="font-medium text-text-default">Table of contents</span>
            {' '}· Headings become sections, and bulleted links become chapters.
          </span>
        </p>
      ) : null}
      <DocumentRecoveryBanner
        key={`${documentState.document?.provider}:${documentState.document?.workspace}:${documentState.document?.id}:${getLocalImageContext(documentState.document)?.vaultId ?? ''}`}
        documentState={documentState}
      />

      {/* Clip, not hide: Note Details slides in from past the right edge and takes focus at once, and a
          hidden overflow would scroll sideways to show it, shifting the whole note. */}
      <div className="relative flex min-h-0 flex-1 overflow-clip">
        {view && viewedDocument ? (
          <DocumentView
            key={`${editorKey}:${view.key}`}
            frameRef={viewFrameRef}
            view={view}
            note={viewedDocument}
            documentKey={documentState.documentKey}
            onContentChange={actions.onContentChange}
            onReveal={revealLine}
            state={documentState.viewStates?.[view.id]}
            onStateChange={actions.onViewStateChange}
          />
        ) : <DocumentBody
          key={editorKey}
          localImageContext={getLocalImageContext(documentState.document)}
          documentKey={documentState.documentKey}
          content={documentState.content}
          editorMode={editorMode}
          extensions={editorExtensions}
          onAttachImage={actions.onAttachImage}
          onContentChange={actions.onContentChange}
          onOpenExternal={openLink}
          setEditorRef={setEditorRef}
        />}
        {ai?.panel}
        <input
          ref={fileInputRef}
          aria-label="Attach image"
          className="sr-only"
          type="file"
          accept="image/*"
          onChange={handleFileInputChange}
        />
        <InspectorPanel
          onRevealComment={revealComment}
          content={documentState.content}
          document={documentState.document}
          inspectorCollapsed={layout.inspectorCollapsed}
          inspectorPanelId={inspectorPanelId}
        />
      </div>
      {openBook ? <ChapterNav {...openBook} /> : null}
      <RenameNoteDialog
        open={renameOpen}
        title={documentState.title}
        isSaving={status.saving}
        isFile={noteHas(documentState.document, 'files')}
        onOpenChange={setRenameOpen}
        onRename={(title) => {
          actions.onTitleChange(title);
          actions.onSave({ title, content: documentState.content }, { newTitle: title, successMessage: `Renamed to “${title.trim() || 'Untitled'}”.` });
          setRenameOpen(false);
        }}
      />

      {documentState.document && noteHas(documentState.document, 'noteSettings') && actions.onNoteMetadataOpenChange ? (
        <NoteMetadataDialog
          open={!!layout.noteMetadataOpen}
          document={documentState.document}
          content={documentState.content}
          folderTree={folderTree}
          isSaving={status.savingMetadata}
          onOpenChange={actions.onNoteMetadataOpenChange}
          onSaveMetadata={actions.onSaveMetadata}
          onOpenVersions={noteHas(documentState.document, 'versions') && actions.onVersionsOpenChange ? () => actions.onVersionsOpenChange?.(true) : undefined}
        />
      ) : null}

      {documentState.document && noteHas(documentState.document, 'sharing') ? (
        <ShareDialog
          open={layout.shareOpen}
          document={documentState.document}
          isSaving={status.savingMetadata}
          onOpenChange={actions.onShareOpenChange}
          onCopyLink={actions.onCopyLink}
          onCopyMarkdownLink={actions.onCopyMarkdownLink}
          onOpenEditor={actions.onOpenEditor}
          onSaveSharing={actions.onSaveSharing}
        />
      ) : null}
      {documentState.document && noteHas(documentState.document, 'versions') && actions.onVersionsOpenChange ? (
        <NoteVersionsDialog
          open={!!layout.versionsOpen}
          document={documentState.document}
          noteDirty={noteDirty}
          onOpenChange={actions.onVersionsOpenChange}
          onRestore={actions.onContentChange}
          onOpenAsNewDraft={actions.onOpenAsNewDraft}
        />
      ) : null}
    </PanelShell>
  );
}


function DocumentRecoveryBanner({
  documentState,
}: {
  documentState: DocumentDetailDocumentState;
}) {
  const actions = useDocumentActions();
  const [comparing, setComparing] = useState(false);
  const kind = documentState.recovery?.kind;
  if (!documentState.document || (kind !== 'disk_changed' && kind !== 'remote_changed')) {
    return null;
  }
  const document = documentState.document;
  const isRemote = kind === 'remote_changed';
  const source = isRemote ? getProviderName(document.provider) : 'disk';

  return (
    <div role="alert" className="border-b border-warning-default/30 bg-warning-soft px-4 py-2.5 text-sm text-warning-default">
      <div className="flex flex-wrap items-center gap-2">
        <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
        <p className="min-w-0 flex-1 text-text-default">
          {isRemote ? `This note changed on ${source}. Your draft is still open.` : 'File changed on disk. Your draft is still open.'}
        </p>
        <Button size="xs" variant="warning-outline" onClick={() => setComparing(true)}>
          Compare with {source}
        </Button>
        <Button
          size="xs"
          variant="warning-outline"
          onClick={() => (isRemote ? actions.onReloadRemote(document) : actions.onReloadFromDisk(document))}
        >
          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
          Reload from {source}
        </Button>
        {isRemote ? (
          <Button
            size="xs"
            variant="warning"
            onClick={() => actions.onOpenAsNewDraft(documentState.title, documentState.content)}
          >
            <FilePlus aria-hidden="true" className="h-3.5 w-3.5" />
            Open as new draft
          </Button>
        ) : (
          <Button
            size="xs"
            variant="warning"
            onClick={() => actions.onSaveAsCopy(document, {
              title: documentState.title,
              content: documentState.content,
            })}
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            Save as copy
          </Button>
        )}
      </div>
      {comparing ? <ConflictComparison
        key={`${document.provider}:${document.workspace}:${document.id}:${getLocalImageContext(document)?.vaultId ?? ''}`}
        document={document} draftTitle={documentState.title} draftContent={documentState.content}
        source={source} onClose={() => setComparing(false)} readSource={actions.onReadComparison}
      /> : null}
    </div>
  );
}

function DocumentHeader({
  actionsOpen,
  documentState,
  inspectorPanelId,
  layout,
  noteDirty,
  onActionsOpenChange,
  onAiAssist,
  onAttachImage,
  onOpenNoteMetadataDialog,
  onOpenShareDialog,
  onOpenVersionsDialog,
  onOpenRenameDialog,
  status,
  view,
}: {
  actionsOpen: boolean;
  documentState: DocumentDetailDocumentState;
  inspectorPanelId: string;
  layout: DocumentDetailLayout;
  noteDirty: boolean;
  onActionsOpenChange: (open: boolean) => void;
  onAiAssist: () => void;
  onAttachImage: () => void;
  onOpenNoteMetadataDialog?: () => void;
  onOpenShareDialog: () => void;
  onOpenVersionsDialog?: () => void;
  onOpenRenameDialog: () => void;
  status: DocumentDetailStatus;
  /** The plugin view the note is shown in; without one, the editor. */
  view?: DocumentViewEntry;
}) {
  const actions = useDocumentActions();
  const effectiveSyncState = getEffectiveSyncState({
    noteDirty,
    saving: status.saving,
    syncState: documentState.syncState,
  });
  const lookupTeamName = useTeamNameLookup();
  const localVaultName = useContext(LocalVaultNameContext);
  const path = documentState.document ? getDocumentHeaderPath(documentState.document, lookupTeamName, localVaultName) : [];
  const bookSession = useBookSessionContext();
  const paneTabId = usePaneTabId();
  const bookPosition = bookSession?.book ? bookSession.positionOf(documentState.document, paneTabId) : null;
  const chapterOf = bookSession?.book && bookPosition && !bookPosition.isBook
    ? { title: bookSession.book.title, onOpenContents: bookSession.openContentsPage }
    : undefined;
  const title = documentState.isDraft ? 'Unsaved draft' : documentState.title.trim() || documentState.document?.title || 'Untitled';
  const updated = documentState.document?.updatedAtMillis ? `Updated ${formatDate(documentState.document.updatedAtMillis)}` : undefined;
  const isSlideNote = documentState.document?.publishType === 'slide' || hasSlideType(documentState.content);
  // Any note can go to any view from the Command Palette; then the button leads back.
  const { documentViews } = usePluginContributions();
  const offeredViews = documentState.uri
    ? documentViews.filter((entry) => entry === view || entry.noteType === 'any' || (entry.noteType === 'slide' && isSlideNote))
    : [];
  // Routine controls step back until the header is hovered or focused; pending work keeps them in view,
  // and so does a plugin's view, whose button leads back to the editor.
  const revealActions = noteDirty || actionsOpen || status.saving || Boolean(view)
    || syncStateNeedsAttention(effectiveSyncState);
  const saveTooltip = status.saving
    ? 'Saving note…'
    : documentState.isDraft
      ? 'Save draft as note'
      : noteDirty
      ? 'Save note'
      : 'No unsaved note changes.';

  return (
    <PanelHeader
      // Its line shows only once the note scrolls under it; the pane is the scroll-edge scope.
      className={cn('group/document-header scroll-edge-top relative px-4 py-2.25', HACK_MODE_HIDDEN_CLASS)}
      actionsClassName={revealActions ? undefined : DOCUMENT_ACTIONS_ON_DEMAND_CLASS}
      titleElement="div"
      actionsLabel="Document actions"
      // One line: where the note lives, ending in its title, which stays in view as the note scrolls.
      // Rename Note changes the title.
      title={<DocumentBreadcrumb path={path} title={title} updated={updated} onRevealFolder={actions.onRevealFolder} book={chapterOf} />}
      actions={(
        <>
          <SyncStateBadge state={effectiveSyncState} />
          <ToolbarIconButton
            actionId="save-note"
            disabled={status.saving || !noteDirty}
            title={!noteDirty ? 'No unsaved note changes.' : undefined}
            onClick={() => actions.onSave({ title: documentState.title, content: documentState.content })}
            label="Save"
            tooltip={saveTooltip}
            variant={noteDirty ? 'icon-primary' : 'icon'}
          >
            {status.saving ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Save aria-hidden="true" className="h-4 w-4" />}
          </ToolbarIconButton>
          {offeredViews.map((entry) => (
            <ToolbarIconButton
              key={entry.id}
              actionId={entry.id as PluginCommandId}
              aria-pressed={entry === view}
              variant="icon-toggle"
              onClick={() => actions.onShowView(entry === view ? null : entry.id)}
              label={`Show ${entry.title}`}
              tooltip={entry === view ? 'Show Editor' : `Show ${entry.title}`}
            >
              <PluginIcon name={entry.icon} />
            </ToolbarIconButton>
          ))}
          {actions.onPresent && isSlideNote ? (
            <ToolbarIconButton
              actionId="present-note"
              onClick={() => actions.onPresent?.({ title: documentState.title, content: documentState.content })}
              label="Present"
            >
              <Presentation aria-hidden="true" className="h-4 w-4" />
            </ToolbarIconButton>
          ) : null}
          {documentState.document ? (
            <ToolbarIconButton
              actionId="toggle-inspector"
              onClick={actions.onToggleInspector}
              aria-controls={inspectorPanelId}
              aria-expanded={!layout.inspectorCollapsed}
              label={layout.inspectorCollapsed ? 'Expand note details' : 'Collapse note details'}
            >
              {layout.inspectorCollapsed ? <PanelRightOpen aria-hidden="true" className="h-4 w-4" /> : <PanelRightClose aria-hidden="true" className="h-4 w-4" />}
            </ToolbarIconButton>
          ) : null}
          {documentState.document ? (
            <DocumentActionsMenu
              documentState={{ ...documentState, document: documentState.document }}
              open={actionsOpen}
              onOpenChange={onActionsOpenChange}
              onAiAssist={onAiAssist}
              onAttachImage={onAttachImage}
              onOpenNoteMetadataDialog={onOpenNoteMetadataDialog}
              onOpenShareDialog={onOpenShareDialog}
              onOpenVersionsDialog={onOpenVersionsDialog}
              onOpenRenameDialog={onOpenRenameDialog}
              status={status}
            />
          ) : null}
        </>
      )}
    />
  );
}

function DocumentActionsMenu({
  documentState,
  open,
  onOpenChange,
  onAiAssist,
  onAttachImage,
  onOpenNoteMetadataDialog,
  onOpenShareDialog,
  onOpenVersionsDialog,
  onOpenRenameDialog,
  status,
}: {
  documentState: DocumentDetailDocumentState & { document: DocumentSummary };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAiAssist: () => void;
  onAttachImage: () => void;
  onOpenNoteMetadataDialog?: () => void;
  onOpenShareDialog: () => void;
  onOpenVersionsDialog?: () => void;
  onOpenRenameDialog: () => void;
  status: DocumentDetailStatus;
}) {
  const actions = useDocumentActions();
  const features = getNoteFeatures(documentState.document);
  const isFile = features.includes('files');
  const hasWebLinks = features.includes('webLinks');
  const bookSession = useBookSessionContext();

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <ToolbarDropdownMoreTrigger />
      <DropdownMenuContent align="end">
        {/* The header shows no editable title, so renaming lives here and in Rename Note. */}
        <DropdownMenuItem onSelect={(event) => {
          event.preventDefault();
          onOpenRenameDialog();
        }}>
          <PencilLine aria-hidden="true" className="h-4 w-4" />
          Rename…
          <ActionMenuShortcut actionId="rename-note" />
        </DropdownMenuItem>
        {hasWebLinks ? (
          <DropdownMenuItem onSelect={() => actions.onOpenEditor(documentState.document)}>
            <Edit3 aria-hidden="true" className="h-4 w-4" />
            Open in HackMD
            <ActionMenuShortcut actionId="open-note-web-editor" />
          </DropdownMenuItem>
        ) : null}
        {features.includes('noteSettings') && onOpenNoteMetadataDialog ? (
          <DropdownMenuItem onSelect={(event) => {
            event.preventDefault();
            onOpenNoteMetadataDialog();
          }}>
            <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
            Note Settings…
            <ActionMenuShortcut actionId="note-settings" />
          </DropdownMenuItem>
        ) : null}
        {features.includes('sharing') ? (
          <DropdownMenuItem onSelect={(event) => {
            event.preventDefault();
            onOpenShareDialog();
          }}>
            <Share2 aria-hidden="true" className="h-4 w-4" />
            Share…
            <ActionMenuShortcut actionId="share-note" />
          </DropdownMenuItem>
        ) : null}
        {features.includes('versions') && onOpenVersionsDialog ? (
          <DropdownMenuItem onSelect={(event) => {
            event.preventDefault();
            onOpenVersionsDialog();
          }}>
            <History aria-hidden="true" className="h-4 w-4" />
            Version History…
            <ActionMenuShortcut actionId="show-note-versions" />
          </DropdownMenuItem>
        ) : null}
        {actions.onSaveAsTemplate && features.includes('newNotes') && features.includes('newFolders') ? (
          <DropdownMenuItem onSelect={actions.onSaveAsTemplate}>
            <LayoutTemplate aria-hidden="true" className="h-4 w-4" />
            Save as Template
            <ActionMenuShortcut actionId="save-as-template" />
          </DropdownMenuItem>
        ) : null}
        {actions.onPresent ? (
          <DropdownMenuItem onSelect={() => actions.onPresent?.({ title: documentState.title, content: documentState.content })}>
            <Presentation aria-hidden="true" className="h-4 w-4" />
            Present
            <ActionMenuShortcut actionId="present-note" />
          </DropdownMenuItem>
        ) : null}
        {bookSession ? (
          <DropdownMenuItem onSelect={() => bookSession.open(documentState.document)}>
            <BookOpen aria-hidden="true" className="h-4 w-4" />
            Open as Book
            <ActionMenuShortcut actionId="open-as-book" />
          </DropdownMenuItem>
        ) : null}
        {isFile ? (
          <DropdownMenuItem onSelect={() => actions.onRevealInFinder(documentState.document)}>
            <FolderOpen aria-hidden="true" className="h-4 w-4" />
            Reveal in {FILE_MANAGER}
          </DropdownMenuItem>
        ) : null}
        {features.includes('images') ? <DropdownMenuItem
          disabled={status.uploadingImage && (isFile || !actions.onCancelImageUpload)}
          onSelect={status.uploadingImage ? actions.onCancelImageUpload : onAttachImage}
        >
          {status.uploadingImage
            ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
            : <ImagePlus aria-hidden="true" className="h-4 w-4" />}
          {status.uploadingImage && !isFile && actions.onCancelImageUpload ? 'Cancel Image Upload' : 'Attach Image…'}
          {!status.uploadingImage ? <ActionMenuShortcut actionId="attach-image" /> : null}
        </DropdownMenuItem> : null}
        <DropdownMenuItem onSelect={onAiAssist}>
          <Sparkles aria-hidden="true" className="h-4 w-4" />
          Ask AI…
          <ActionMenuShortcut actionId="ai-assist" />
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.onExportMarkdown(documentState.document)}>
          <Download aria-hidden="true" className="h-4 w-4" />
          Export Markdown
          <ActionMenuShortcut actionId="hackdesk.export.markdown" />
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyNoteContentText(getHackDeskAPI(), documentState.content)}>
          <ClipboardCopy aria-hidden="true" className="h-4 w-4" />
          Copy Content
          <ActionMenuShortcut actionId="copy-note-content" />
        </DropdownMenuItem>
        {hasWebLinks ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => actions.onCopyLink(documentState.document)}>
              <Copy aria-hidden="true" className="h-4 w-4" />
              Copy HackMD Link
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.onCopyMarkdownLink(documentState.document)}>
              <Copy aria-hidden="true" className="h-4 w-4" />
              Copy Markdown Link
            </DropdownMenuItem>
          </>
        ) : null}
        {features.includes('deleteNotes') ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive disabled={status.deleting} onSelect={() => actions.onDelete(documentState.document)}>
              {status.deleting
                ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                : <Trash2 aria-hidden="true" className="h-4 w-4" />}
              {isFile ? 'Move to Trash' : 'Delete'}
              <ActionMenuShortcut actionId="delete-note" />
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DocumentBody({
  extensions,
  localImageContext,
  documentKey,
  content,
  editorMode,
  onAttachImage,
  onContentChange,
  onOpenExternal,
  setEditorRef,
}: {
  extensions: NoteEditorProps['extensions'];
  localImageContext: LocalImageContext | null;
  documentKey: string | null;
  content: string;
  editorMode: EditorMode;
  onAttachImage: (file: File, placeholder: string) => Promise<unknown>;
  onContentChange: (content: string) => void;
  onOpenExternal: (url: string) => void;
  setEditorRef: (handle: Editor | null) => void;
}) {
  return (
    <NoteEditor
      ref={setEditorRef}
      extensions={extensions}
      localImageContext={localImageContext}
      editorMode={editorMode}
      documentKey={documentKey}
      value={content}
      onAttachImage={onAttachImage}
      onChange={onContentChange}
      onOpenLink={onOpenExternal}
    />
  );
}

function InspectorPanel({
  onRevealComment,
  content,
  document,
  inspectorCollapsed,
  inspectorPanelId,
}: {
  content: string;
  document?: DocumentSummary;
  inspectorCollapsed: boolean;
  inspectorPanelId: string;
  onRevealComment: (comment: NoteComment) => void;
}) {
  const actions = useDocumentActions();
  // The details mount when first opened and stay through the closing slide, then unmount, so a
  // note opened with them closed loads nothing extra.
  const [showContent, setShowContent] = useState(!inspectorCollapsed);
  if (!inspectorCollapsed && !showContent) setShowContent(true);
  useEffect(() => {
    if (!inspectorCollapsed) return undefined;
    const timer = window.setTimeout(() => setShowContent(false), 250);
    return () => window.clearTimeout(timer);
  }, [inspectorCollapsed]);

  if (!document) return null;

  // An overlay over the editor's right side, so the editor keeps its width. Escape closes it;
  // a field or menu that handles Escape itself prevents the default and keeps it open. It stays
  // in place, inert while closed, so it slides out as well as in.
  return (
    <div
      id={inspectorPanelId}
      data-state={inspectorCollapsed ? 'closed' : 'open'}
      {...({ inert: inspectorCollapsed ? '' : undefined } as Record<string, string | undefined>)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        event.preventDefault();
        actions.onToggleInspector();
      }}
      className={cn(
        // A card floating over the note, a gap in from the pane's edges.
        'absolute inset-y-1.5 right-1.5 z-20 flex w-(--inspector-width) max-w-full overflow-clip rounded-lg border border-border-default bg-background-muted shadow-lg transition duration-200 ease-out motion-reduce:transition-none',
        inspectorCollapsed && 'pointer-events-none translate-x-full opacity-0 ease-in',
      )}
      style={{ '--inspector-width': `${INSPECTOR_WIDTH_DEFAULT}px` }}
    >
      {showContent ? (
        <NoteDetails
          content={content}
          document={document}
          actions={{
            onOpenNoteSettings: noteHas(document, 'noteSettings') && actions.onNoteMetadataOpenChange ? () => actions.onNoteMetadataOpenChange?.(true) : undefined,
            onOpenShare: noteHas(document, 'sharing') ? () => actions.onShareOpenChange(true) : undefined,
            onShowVersions: noteHas(document, 'versions') && actions.onVersionsOpenChange ? () => actions.onVersionsOpenChange?.(true) : undefined,
            onRevealComment: noteHas(document, 'comments') ? onRevealComment : undefined,
          }}
        />
      ) : null}
    </div>
  );
}
