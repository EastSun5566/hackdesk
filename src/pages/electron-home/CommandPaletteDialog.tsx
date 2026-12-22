import { useContext, useMemo, useRef } from 'react';
import { ActionShortcutContext } from './ActionShortcutContext';
import {
  Puzzle,
  BookOpen,
  Copy,
  FolderInput,
  LayoutTemplate,
  FileText,
  FileArchive,
  Download,
  Folder,
  FolderOpen,
  FolderSearch,
  FolderTree,
  FolderPlus,
  FolderPen,
  History,
  ImagePlus,
  Laptop,
  Link,
  LogIn,
  LogOut,
  Palette,
  Share2,
  Trash2,
  PanelLeftDashed,
  ArrowBigLeftDash,
  ArrowBigRightDash,
  PencilLine,
  DatabaseZap,
  BookX,
  ClipboardCopy,
  Keyboard,
  MessagesSquare,
  Mic,
  AppWindow,
  Moon,
  PanelLeft,
  Focus,
  PanelRight,
  PanelRightClose,
  RefreshCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Settings2,
  ArrowLeftRight,
  ArrowLeft,
  ArrowRight,
  Check,
  Columns2,
  Rows2,
  Maximize2,
  Equal,
  ArrowDown,
  ArrowUp,
  PanelLeftOpen,
  PanelRightOpen,
  Presentation,
  StepBack,
  StepForward,
  Upload,
  X,
} from 'lucide-react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  getActionDisabledReason,
  getActionLabel,
  getResolvedActionShortcut,
  getCommandPaletteActions,
  type ElectronActionContext,
} from '@/lib/electron-actions';
import type { PluginCommand } from '@/core/commands';
import type { ElectronActionId } from '@/lib/electron-api';
import {
  getQuickOpenActionResults,
  createQuickOpenFolderSearch,
  createQuickOpenNoteSearch,
  getQuickOpenRecentNoteResults,
  shouldShowFinderQuickAction,
  type QuickOpenFolderResult,
} from '@/lib/electron-quick-open';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import { fuzzySearch } from '@/lib/fuzzy-search';
import type { FolderTree as HackmdFolderTree, FolderTreeNote } from '@/lib/hackmd-folders';
import { displayShortcutConfig, type ShortcutOverrides } from '@/lib/keyboard-shortcuts';
import type { ThemeMode, ThemePreset, ThemePresetId } from '@/lib/themes';

import type { CommandPaletteState, WorkspaceScope } from './types';
import { HighlightedText } from './HighlightedText';
import { SETTINGS_TABS, type SettingsTab } from './SettingsDialogConfig';
import { LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import { NoteIcon } from './note-kind';

const KEY_HINT_CLASS = 'rounded-sm border border-border-default px-1 leading-4 text-text-subtle';

/**
 * One result row: icon, title, details and an accessory (a shortcut or a check) in columns on a single
 * line, so every kind of result has the same height and the list never jumps as results change.
 */
function PaletteItem({
  icon,
  title,
  meta,
  shortcut,
  current,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<typeof CommandItem>, 'children' | 'title'> & {
  icon: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  shortcut?: string | null;
  /** Marks the current note, folder or setting; read out by screen readers. */
  current?: string | null;
}) {
  return (
    <CommandItem variant="row" className={className} {...props}>
      <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center text-command-item-meta">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium text-command-item-title">{title}</span>
      {meta ? <span className="max-w-2/5 shrink-0 truncate text-xs text-command-item-meta">{meta}</span> : null}
      {shortcut ? <CommandShortcut className="ml-0 shrink-0">{shortcut}</CommandShortcut> : null}
      {current ? (
        <span className="inline-flex shrink-0 items-center text-primary-default">
          <Check aria-hidden="true" className="h-4 w-4" />
          <span className="sr-only">{current}</span>
        </span>
      ) : null}
    </CommandItem>
  );
}

function KeyHint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <kbd className={KEY_HINT_CLASS}>{keys}</kbd>
      {label}
    </span>
  );
}

const THEME_MODE_COMMANDS: Array<{
  mode: ThemeMode;
  label: string;
  description: string;
  keywords: string[];
  icon: ReactNode;
}> = [
  {
    mode: 'light',
    label: 'Use Light Theme',
    description: 'Use the light HackDesk appearance.',
    keywords: ['theme', 'appearance', 'palette', 'light'],
    icon: <Sun className="h-4 w-4" />,
  },
  {
    mode: 'dark',
    label: 'Use Dark Theme',
    description: 'Use the dark HackDesk appearance.',
    keywords: ['theme', 'appearance', 'palette', 'dark'],
    icon: <Moon className="h-4 w-4" />,
  },
  {
    mode: 'system',
    label: 'Follow System Appearance',
    description: 'Follow the operating system light or dark appearance.',
    keywords: ['theme', 'appearance', 'palette', 'system', 'auto'],
    icon: <Laptop className="h-4 w-4" />,
  },
];

function searchCommands<T extends { label: string; description: string; keywords?: string[] }>(commands: T[], query: string) {
  return fuzzySearch(commands, query, {
    primary: (command) => command.label,
    secondary: (command) => [command.description, ...(command.keywords ?? [])],
  });
}

function getThemeModeCommands(query: string, activeMode: ThemeMode) {
  return searchCommands(THEME_MODE_COMMANDS, query)
    .map((command) => ({
      ...command,
      active: command.mode === activeMode,
    }));
}

function getThemePresetCommands(query: string, presets: ThemePreset[], activePresetId: ThemePresetId) {
  const commands = presets.map((preset) => ({
    id: preset.id,
    label: `Use Theme: ${preset.name}`,
    description: preset.description,
    keywords: ['theme', 'appearance', 'palette', preset.id],
    active: preset.id === activePresetId,
  }));

  return searchCommands(commands, query);
}

function getAccountCommands(query: string, hasHackmdApiToken: boolean) {
  const connectCommand = {
    id: 'connect-hackmd' as const,
    label: 'Connect HackMD',
    description: 'Add an API token to load your notes and teams.',
    keywords: ['connect', 'token', 'hackmd', 'api', 'login', 'account'],
    icon: <LogIn className="h-4 w-4" />,
  };
  const disconnectCommand = {
    id: 'disconnect-hackmd' as const,
    label: 'Disconnect HackMD',
    description: 'Remove the HackMD API token stored by HackDesk.',
    keywords: ['disconnect', 'logout', 'token', 'hackmd', 'api', 'account'],
    icon: <LogOut className="h-4 w-4" />,
  };
  const command = hasHackmdApiToken ? disconnectCommand : connectCommand;

  return searchCommands([command], query);
}

function getSettingsCommands(query: string) {
  return searchCommands(SETTINGS_TABS.map((tab) => ({
    ...tab,
    label: `Open Settings: ${tab.label}`,
    description: `Open the ${tab.label} page of Settings.`,
    keywords: ['settings', 'preferences', 'options', tab.id],
  })), query);
}

const ACTION_ICONS: Record<ElectronActionId, ReactNode> = {
  'show-keyboard-shortcuts': <Keyboard className="h-4 w-4" />,
  'open-leader-menu': <Keyboard className="h-4 w-4" />,
  'focus-next-region': <StepForward className="h-4 w-4" />,
  'focus-previous-region': <StepBack className="h-4 w-4" />,
  'scroll-half-page-up': <StepBack className="h-4 w-4" />,
  'scroll-half-page-down': <StepForward className="h-4 w-4" />,
  'new-tab': <FileText className="h-4 w-4" />,
  'new-note': <FileText className="h-4 w-4" />,
  'new-folder': <FolderPlus className="h-4 w-4" />,
  'rename-folder': <FolderPen className="h-4 w-4" />,
  'delete-folder': <Trash2 className="h-4 w-4" />,
  'save-note': <Save className="h-4 w-4" />,
  'find-in-note': <Search className="h-4 w-4" />,
  'attach-image': <ImagePlus className="h-4 w-4" />,
  'ai-assist': <Sparkles className="h-4 w-4" />,
  'ask-notes': <MessagesSquare className="h-4 w-4" />,
  'dictate': <Mic className="h-4 w-4" />,
  'export-note-markdown': <Download className="h-4 w-4" />,
  'import-markdown-note': <Upload className="h-4 w-4" />,
  'open-note-web-editor': <FileText className="h-4 w-4" />,
  'show-note-versions': <History className="h-4 w-4" />,
  'open-as-book': <BookOpen className="h-4 w-4" />,
  'present-note': <Presentation className="h-4 w-4" />,
  'new-note-from-template': <LayoutTemplate className="h-4 w-4" />,
  'new-window': <AppWindow className="h-4 w-4" />,
  'save-as-template': <LayoutTemplate className="h-4 w-4" />,
  'previous-chapter': <StepBack className="h-4 w-4" />,
  'next-chapter': <StepForward className="h-4 w-4" />,
  'delete-note': <Trash2 className="h-4 w-4" />,
  'close-tab': <X className="h-4 w-4" />,
  'close-other-tabs': <X className="h-4 w-4" />,
  'close-tabs-to-right': <X className="h-4 w-4" />,
  'reopen-last-closed-tab': <RefreshCcw className="h-4 w-4" />,
  'split-pane-right': <Columns2 className="h-4 w-4" />,
  'split-pane-down': <Rows2 className="h-4 w-4" />,
  'toggle-pane-zoom': <Maximize2 className="h-4 w-4" />,
  'equalize-panes': <Equal className="h-4 w-4" />,
  'focus-pane-left': <ArrowLeft className="h-4 w-4" />,
  'focus-pane-down': <ArrowDown className="h-4 w-4" />,
  'focus-pane-up': <ArrowUp className="h-4 w-4" />,
  'focus-pane-right': <ArrowRight className="h-4 w-4" />,
  'move-tab-to-other-pane': <ArrowLeftRight className="h-4 w-4" />,
  'focus-next-tab': <StepForward className="h-4 w-4" />,
  'focus-previous-tab': <StepBack className="h-4 w-4" />,
  'focus-next-pane': <PanelRightOpen className="h-4 w-4" />,
  'focus-previous-pane': <PanelLeftOpen className="h-4 w-4" />,
  'open-settings': <Settings2 className="h-4 w-4" />,
  'toggle-theme': <Moon className="h-4 w-4" />,
  'set-editor-mode-standard': <Keyboard className="h-4 w-4" />,
  'set-editor-mode-vim': <Keyboard className="h-4 w-4" />,
  'set-editor-mode-helix': <Keyboard className="h-4 w-4" />,
  'set-editor-mode-emacs': <Keyboard className="h-4 w-4" />,
  'set-editor-mode-kakoune': <Keyboard className="h-4 w-4" />,
  'open-command-palette': <Keyboard className="h-4 w-4" />,
  'open-quick-open': <Search className="h-4 w-4" />,
  'toggle-navigator': <PanelLeft className="h-4 w-4" />,
  'toggle-hack-mode': <Focus className="h-4 w-4" />,
  'toggle-inspector': <PanelRightClose className="h-4 w-4" />,
  'toggle-key-hints': <Keyboard className="h-4 w-4" />,
  refresh: <RefreshCcw className="h-4 w-4" />,
  'search-notes': <Search className="h-4 w-4" />,
  'show-view-options': <SlidersHorizontal className="h-4 w-4" />,
  'navigate-back': <ArrowLeft className="h-4 w-4" />,
  'navigate-forward': <ArrowRight className="h-4 w-4" />,
  'go-history': <History className="h-4 w-4" />,
  'show-trash': <Trash2 className="h-4 w-4" />,
  'export-debug-logs': <FileArchive className="h-4 w-4" />,
  'focus-workspace': <PanelLeft className="h-4 w-4" />,
  'focus-navigator': <FolderTree className="h-4 w-4" />,
  'focus-editor': <PanelRight className="h-4 w-4" />,
  'focus-inspector': <PanelRightClose className="h-4 w-4" />,
  'rename-note': <PencilLine className="h-4 w-4" />,
  'duplicate-note': <Copy className="h-4 w-4" />,
  'move-note-to-folder': <FolderInput className="h-4 w-4" />,
  'reveal-note-in-finder': <FolderSearch className="h-4 w-4" />,
  'copy-note-link': <Link className="h-4 w-4" />,
  'copy-markdown-link': <Link className="h-4 w-4" />,
  'copy-note-content': <ClipboardCopy className="h-4 w-4" />,
  'note-settings': <SlidersHorizontal className="h-4 w-4" />,
  'share-note': <Share2 className="h-4 w-4" />,
  'move-tab-left': <ArrowBigLeftDash className="h-4 w-4" />,
  'move-tab-right': <ArrowBigRightDash className="h-4 w-4" />,
  'toggle-book-contents': <PanelLeftDashed className="h-4 w-4" />,
  'close-book': <BookX className="h-4 w-4" />,
  'change-local-vault': <FolderOpen className="h-4 w-4" />,
  'reveal-vault-in-finder': <FolderSearch className="h-4 w-4" />,
  'clear-offline-copies': <DatabaseZap className="h-4 w-4" />,
};

const EVERYDAY_COMMAND_CATEGORIES = new Set(['create', 'note', 'folder', 'view']);

/** Every command but the palette itself, everyday ones (create, note, folder, view) first. */
function listAllCommands() {
  const actions = getCommandPaletteActions().filter((action) => action.id !== 'open-command-palette');
  return [
    ...actions.filter((action) => EVERYDAY_COMMAND_CATEGORIES.has(action.category)),
    ...actions.filter((action) => !EVERYDAY_COMMAND_CATEGORIES.has(action.category)),
  ];
}

function searchPluginCommands(commands: readonly PluginCommand[], query: string) {
  return query.trim()
    ? fuzzySearch([...commands], query, {
        primary: (command) => command.title,
        secondary: (command) => [command.pluginTitle, command.id],
      })
    : commands;
}

export function CommandPaletteDialog({
  state,
  context,
  folderTree,
  recentNotes,
  scope,
  selectedNoteId,
  selectedFolderId,
  hasHackmdApiToken,
  themeMode,
  themePresetId,
  themePresets,
  shortcuts,
  pluginCommands = [],
  pluginShortcuts,
  platform = navigator.platform,
  onStateChange,
  onRunAction,
  onRunPluginCommand,
  onConnectHackmd,
  onMoveNoteToFolder,
  onOpenSettingsTab,
  onRequestDisconnectHackmd,
  onSelectThemeMode,
  onSelectThemePreset,
  onSelectNote,
  onSelectRecentNote,
  onSelectFolder,
  onShowFinderResults,
}: {
  state: CommandPaletteState;
  context: ElectronActionContext;
  folderTree: HackmdFolderTree;
  recentNotes: ElectronRecentNote[];
  scope: WorkspaceScope;
  selectedNoteId: string | null;
  selectedFolderId: string | null;
  hasHackmdApiToken: boolean;
  themeMode: ThemeMode;
  themePresetId: ThemePresetId;
  themePresets: ThemePreset[];
  shortcuts?: ShortcutOverrides;
  /** Commands that plugins declare, and the key each one answers to. */
  pluginCommands?: readonly PluginCommand[];
  pluginShortcuts?: ReadonlyMap<string, string>;
  platform?: string;
  onStateChange: (state: CommandPaletteState) => void;
  onRunAction: (actionId: ElectronActionId) => void;
  onRunPluginCommand?: (commandId: string) => void;
  onConnectHackmd: () => void;
  onMoveNoteToFolder: (folder: QuickOpenFolderResult) => void;
  onOpenSettingsTab: (tab: SettingsTab) => void;
  onRequestDisconnectHackmd: () => void;
  onSelectThemeMode: (mode: ThemeMode) => void;
  onSelectThemePreset: (presetId: ThemePresetId) => void;
  onSelectNote: (entry: FolderTreeNote) => void;
  onSelectRecentNote: (entry: ElectronRecentNote) => void;
  onSelectFolder: (folder: QuickOpenFolderResult) => void;
  onShowFinderResults: (query: string) => void;
}) {
  const { characterShortcutsEnabled } = useContext(ActionShortcutContext);
  const pendingContextAction = useRef<ElectronActionId | null>(null);
  const isMoveNote = state.mode === 'move-note' || state.mode === 'move-folder' || state.mode === 'choose-note-folder';
  // Two pickers: Quick Open (⌘P) finds notes and folders; the palette (⌘K) runs commands. Workspaces have
  // their own switcher in the sidebar (Switch Workspace… among the commands).
  const isQuickOpen = state.mode === 'quick-open';
  const isCommands = state.mode === 'commands';
  const escapeReturnsToCommands = isQuickOpen && state.openedFrom === 'commands';
  const search = state.search;
  const trimmedSearch = search.trim();
  const hasQuery = trimmedSearch.length > 0;
  const noteSearch = useMemo(
    () => state.open && isQuickOpen ? createQuickOpenNoteSearch(folderTree, recentNotes) : null,
    [state.open, isQuickOpen, folderTree, recentNotes],
  );
  const folderSearch = useMemo(
    () => state.open && !isCommands && context.scopeType !== 'history' ? createQuickOpenFolderSearch(folderTree) : null,
    [state.open, isCommands, context.scopeType, folderTree],
  );
  const noteResults = useMemo(() => noteSearch?.(search) ?? [], [noteSearch, search]);
  // Moving lists every folder; searching shows the best few.
  const folderResults = useMemo(
    () => folderSearch?.(search, isMoveNote ? folderTree.nodesById.size + 1 : undefined) ?? [],
    [folderSearch, folderTree.nodesById.size, isMoveNote, search],
  );
  const recentResults = state.open && isQuickOpen ? getQuickOpenRecentNoteResults(recentNotes, search) : [];
  const actionResults = !state.open || !isCommands
    ? []
    : hasQuery
      ? getQuickOpenActionResults(getCommandPaletteActions(), search, undefined, (action) => getActionLabel(action, context))
      // Nothing typed yet: every command, everyday ones first.
      : listAllCommands();
  const pluginResults = state.open && isCommands && onRunPluginCommand ? searchPluginCommands(pluginCommands, search) : [];
  const accountResults = state.open && hasQuery && isCommands ? getAccountCommands(search, hasHackmdApiToken) : [];
  const settingsResults = state.open && hasQuery && isCommands ? getSettingsCommands(search) : [];
  const themeModeResults = state.open && hasQuery && isCommands ? getThemeModeCommands(search, themeMode) : [];
  const themePresetResults = state.open && hasQuery && isCommands
    ? getThemePresetCommands(search, themePresets, themePresetId)
    : [];
  const hasAccountResults = accountResults.length > 0;
  const hasAppearanceResults = themeModeResults.length > 0 || themePresetResults.length > 0;
  const showFinderAction = isCommands && shouldShowFinderQuickAction(search);
  const dialogTitle = isQuickOpen ? 'Quick Open' : state.mode === 'choose-note-folder' ? 'Choose Note Location' : state.mode === 'move-folder' ? 'Move Folder' : isMoveNote ? 'Move Note to Folder' : 'Command Palette';
  const searchLabel = isQuickOpen
    ? 'Search notes and folders'
    : isMoveNote
      ? 'Search folders'
      : 'Search commands';
  const emptyMessage = isQuickOpen ? 'No notes or folders found.' : isMoveNote ? 'No folders found.' : 'No commands found.';

  const closePalette = () => onStateChange({ mode: 'commands', open: false, search: '' });

  return (
    <Dialog
      open={state.open}
      onOpenChangeComplete={open => {
        if (open || !pendingContextAction.current) return;
        // Context actions need the Workbench to be focusable after modal cleanup.
        const action = pendingContextAction.current;
        pendingContextAction.current = null;
        onRunAction(action);
      }}
      onOpenChange={(open, details) => {
        // Escape steps back to the commands when Quick Open was entered from them; opened directly
        // (⌘P / Ctrl+P), it closes and focus returns to where it was.
        if (!open && details.reason === 'escape-key' && escapeReturnsToCommands) {
          details.cancel();
          onStateChange({ mode: 'commands', open: true, search: '' });
          return;
        }
        onStateChange(open ? { ...state, open } : { mode: 'commands', open: false, search: '' });
      }}
    >
      <DialogContent placement="top" layout="flush" motion="quick" className="max-w-xl overflow-hidden" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>{dialogTitle}</DialogTitle>
          {escapeReturnsToCommands ? <DialogDescription>Press Esc for commands.</DialogDescription> : null}
        </DialogHeader>
        <Command variant="palette" loop key={`${state.mode}:${state.open}`} label={searchLabel} shouldFilter={false} defaultValue={state.mode === 'choose-note-folder' ? `folder ${folderResults.find((folder) => folder.id === selectedFolderId)?.label ?? ''}` : undefined}>
          <CommandInput
            variant="palette"
            autoFocus
            value={state.search}
            onValueChange={(nextSearch) => onStateChange({ ...state, search: nextSearch })}
            placeholder={`${searchLabel}…`}
            trailing={(
              <DialogClose size="field" aria-label={`Close ${dialogTitle.toLowerCase()}`}>
                <X aria-hidden="true" className="h-4 w-4" />
              </DialogClose>
            )}
          />
          <CommandList variant="palette">
            <CommandEmpty variant="fill">{emptyMessage}</CommandEmpty>
            {!hasQuery && recentResults.length > 0 ? (
              <CommandGroup heading="Recent notes" variant="palette">
                {recentResults.map((entry) => {
                  const workspaceLabel = entry.teamPath === LOCAL_VAULT_TEAM_PATH
                    ? 'Local Vault'
                    : entry.teamPath ? `Team: ${entry.teamPath}` : 'My Workspace';

                  return (
                    <PaletteItem
                      key={`recent:${entry.teamPath ?? 'personal'}:${entry.noteId}`}
                      value={`recent note ${entry.title} ${workspaceLabel} ${entry.shortId}`}
                      onSelect={() => {
                        onSelectRecentNote(entry);
                        closePalette();
                      }}
                      icon={<History className="h-4 w-4" />}
                      title={entry.title || 'Untitled'}
                      meta={workspaceLabel}
                      current={selectedNoteId === entry.noteId ? 'Current note' : null}
                    />
                  );
                })}
              </CommandGroup>
            ) : null}

            {hasQuery && noteResults.length > 0 ? (
              <CommandGroup heading="Notes" variant="palette">
                {noteResults.map((entry) => {
                  const workspaceLabel = context.scopeType === 'history'
                    ? 'History'
                    : scope.type === 'team'
                      ? scope.label
                      : scope.type === 'local' ? scope.label : 'My Workspace';
                  const metadata = [
                    workspaceLabel,
                    context.scopeType === 'history' ? null : entry.folderLabel || 'Root',
                    entry.note.tags.slice(0, 2).join(', '),
                  ].filter(Boolean).join(' · ');

                  return (
                    <PaletteItem
                      key={`note:${entry.note.id}:${entry.folderLabel}`}
                      value={`note ${entry.note.title} ${metadata} ${entry.note.shortId}`}
                      onSelect={() => {
                        onSelectNote(entry);
                        closePalette();
                      }}
                      icon={<NoteIcon note={entry.note} className="h-4 w-4" />}
                      title={<HighlightedText text={entry.note.title || 'Untitled'} query={trimmedSearch} />}
                      meta={<HighlightedText text={metadata} query={trimmedSearch} acronym={false} />}
                      current={selectedNoteId === entry.note.id ? 'Current note' : null}
                    />
                  );
                })}
              </CommandGroup>
            ) : null}

            {(hasQuery || isMoveNote) && folderResults.length > 0 ? (
              <CommandGroup heading={state.mode === 'choose-note-folder' ? 'Choose folder' : isMoveNote ? 'Move to' : 'Folders'} variant="palette">
                {folderResults.map((folder) => (
                  <PaletteItem
                    key={`folder:${folder.id}`}
                    value={`folder ${folder.label}`}
                    onSelect={() => {
                      if (isMoveNote) onMoveNoteToFolder(folder);
                      else onSelectFolder(folder);
                      closePalette();
                    }}
                    icon={<Folder className="h-4 w-4" />}
                    title={<HighlightedText text={folder.name} query={trimmedSearch} />}
                    meta={`${folder.label}${folder.noteCount > 0 ? ` · ${folder.noteCount} ${folder.noteCount === 1 ? 'note' : 'notes'}` : ''}`}
                    current={(!isMoveNote || state.mode === 'choose-note-folder') && selectedFolderId === folder.id ? 'Current folder' : null}
                  />
                ))}
              </CommandGroup>
            ) : null}

            {actionResults.length > 0 ? (
              <CommandGroup heading={hasQuery ? 'Actions' : 'Commands'} variant="palette">
                {actionResults.map((action) => {
                  const disabledReason = getActionDisabledReason(action, context);
                  const actionLabel = getActionLabel(action, context);
                  const shortcut = getResolvedActionShortcut(action.id, shortcuts, platform, characterShortcutsEnabled);

                  return (
                    <PaletteItem
                      key={action.id}
                      value={`${action.label} ${actionLabel} ${action.keywords.join(' ')}`}
                      disabled={Boolean(disabledReason)}
                      onSelect={() => {
                        if (disabledReason) {
                          return;
                        }

                        if (action.id === 'open-quick-open' || action.id === 'move-note-to-folder') {
                          onStateChange(action.id === 'open-quick-open'
                            ? { mode: 'quick-open', open: true, search: '', openedFrom: 'commands' }
                            : { mode: 'move-note', open: true, search: '' });
                          return;
                        }

                        if (action.keyboardContext === 'region' || action.keyboardContext === 'scroll') {
                          pendingContextAction.current = action.id;
                        } else {
                          onRunAction(action.id);
                        }
                        closePalette();
                      }}
                      icon={ACTION_ICONS[action.id]}
                      title={<HighlightedText text={actionLabel} query={trimmedSearch} />}
                      meta={disabledReason}
                      shortcut={shortcut}
                    />
                  );
                })}
              </CommandGroup>
            ) : null}

            {pluginResults.length > 0 ? (
              <CommandGroup heading="Plugins" variant="palette">
                {pluginResults.map((command) => (
                  <PaletteItem
                    key={`plugin:${command.id}`}
                    value={`${command.title} ${command.pluginTitle} ${command.id}`}
                    onSelect={() => {
                      onRunPluginCommand?.(command.id);
                      closePalette();
                    }}
                    icon={<Puzzle className="h-4 w-4" />}
                    title={<HighlightedText text={command.title} query={trimmedSearch} />}
                    meta={command.pluginTitle}
                    shortcut={displayShortcutConfig(pluginShortcuts?.get(command.id), platform) || undefined}
                  />
                ))}
              </CommandGroup>
            ) : null}

            {hasAccountResults ? (
              <CommandGroup heading="Account" variant="palette">
                {accountResults.map((command) => (
                  <PaletteItem
                    key={`account:${command.id}`}
                    value={`${command.label} ${command.description} ${command.keywords.join(' ')}`}
                    onSelect={() => {
                      if (command.id === 'connect-hackmd') {
                        onConnectHackmd();
                      } else {
                        onRequestDisconnectHackmd();
                      }

                      closePalette();
                    }}
                    icon={command.icon}
                    title={<HighlightedText text={command.label} query={trimmedSearch} />}
                  />
                ))}
              </CommandGroup>
            ) : null}

            {settingsResults.length > 0 ? (
              <CommandGroup heading="Settings" variant="palette">
                {settingsResults.map((command) => (
                  <PaletteItem
                    key={`settings:${command.id}`}
                    value={`${command.label} ${command.description} ${command.keywords.join(' ')}`}
                    onSelect={() => {
                      closePalette();
                      onOpenSettingsTab(command.id);
                    }}
                    icon={command.icon}
                    title={<HighlightedText text={command.label} query={trimmedSearch} />}
                  />
                ))}
              </CommandGroup>
            ) : null}

            {hasAppearanceResults ? (
              <CommandGroup heading="Appearance" variant="palette">
                {themeModeResults.map((command) => (
                  <PaletteItem
                    key={`theme-mode:${command.mode}`}
                    value={`${command.label} ${command.description} ${command.mode} ${command.keywords.join(' ')}`}
                    disabled={command.active}
                    onSelect={() => {
                      if (command.active) {
                        return;
                      }

                      onSelectThemeMode(command.mode);
                      closePalette();
                    }}
                    icon={command.icon}
                    title={<HighlightedText text={command.label} query={trimmedSearch} />}
                    current={command.active ? 'Current appearance' : null}
                  />
                ))}
                {themePresetResults.map((command) => (
                  <PaletteItem
                    key={`theme-preset:${command.id}`}
                    value={`${command.label} ${command.description} ${command.id} theme appearance palette`}
                    disabled={command.active}
                    onSelect={() => {
                      if (command.active) {
                        return;
                      }

                      onSelectThemePreset(command.id);
                      closePalette();
                    }}
                    icon={<Palette className="h-4 w-4" />}
                    title={<HighlightedText text={command.label} query={trimmedSearch} />}
                    current={command.active ? 'Current theme' : null}
                  />
                ))}
              </CommandGroup>
            ) : null}

            {showFinderAction ? (
              <CommandGroup heading="Finder" variant="palette">
                <PaletteItem
                  value={`show finder results ${trimmedSearch}`}
                  onSelect={() => {
                    onShowFinderResults(trimmedSearch);
                    closePalette();
                  }}
                  icon={<Search className="h-4 w-4" />}
                  title={`Show Finder Results for “${trimmedSearch}”`}
                />
              </CommandGroup>
            ) : null}
          </CommandList>
          <div aria-hidden="true" className="flex h-8 shrink-0 items-center gap-4 border-t border-border-subtle px-4 text-2xs text-text-subtle">
            <KeyHint keys="↑↓" label="Navigate" />
            <KeyHint keys="↵" label="Select" />
            <span className="ml-auto"><KeyHint keys="esc" label={escapeReturnsToCommands ? 'Commands' : 'Close'} /></span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
