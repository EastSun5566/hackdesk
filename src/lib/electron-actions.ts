import { BUILT_IN_MANIFESTS, canBeOff } from '@/core/built-in-manifests';
import { isOwnCommand, type CommandEffect, type PluginCommand, type PluginIconName, type PluginManifest } from '@/core/plugin-manifest';
import type { ProviderFeature } from '@/core/providers/features';

import type { ElectronActionId, PluginCommandId } from './electron-api';
import { FILE_MANAGER } from './file-manager';
import {
  displayShortcutConfig,
  getShortcutConflicts,
  resolveActionShortcut,
  shortcutConfigsOverlap,
  type ShortcutOverrides,
} from './keyboard-shortcuts';
import { getPopupShortcutProblem } from './popup-shortcuts';
import type { EditorMode } from './settings';

export type ElectronActionCategory = 'create' | 'navigation' | 'view' | 'note' | 'folder' | 'app';
export type ElectronActionScope = 'global' | 'workspace' | 'navigator' | 'editor' | 'inspector';

export type ElectronActionContext = {
  editorMode: EditorMode;
  /** Why the open workspace can't be used now, such as before HackMD is connected. */
  workspaceProblem: string | null;
  workspaceFeatures: readonly ProviderFeature[];
  /** Of the place that keeps the selected note. */
  noteFeatures: readonly ProviderFeature[];
  canStartDraft?: boolean;
  selectedFolderId: string | null;
  canModifySelectedFolder: boolean;
  selectedNoteId: string | null;
  activeTabIsDraft: boolean;
  noteDirty: boolean;
  isSavingNote: boolean;
  openTabCount: number;
  activePaneTabCount: number;
  activePaneTabsToLeftCount: number;
  activePaneTabsToRightCount: number;
  navigationBackCount: number;
  navigationForwardCount: number;
  recentlyClosedTabCount: number;
  paneCount: number;
  /** The active pane fills the editor area while the others wait hidden. */
  paneZoomed?: boolean;
  inspectorCollapsed: boolean;
  navigatorCollapsed: boolean;
  bookOpen: boolean;
  bookContentsHidden: boolean;
  hasLocalVault: boolean;
  keyHintsVisible: boolean;
  /** Hack Mode leaves only the note, centered in the window. */
  hackMode?: boolean;
};

export type ElectronActionWhen = (context: ElectronActionContext) => boolean;

/** What running it does, which decides whether an agent may run it (RFC 0002). */
type ElectronActionEffect =
  | {
    effect: CommandEffect;
    /** What it acts on or in, when that can be another one than the selected one. */
    target?: 'note' | 'folder';
    /** What HackDesk asks a person for in a dialog, which an agent gives with the command. */
    args?: PluginCommand['args'];
  }
  /** One that only a person can use, and why. */
  | { effect: 'never'; notForAgents: string };

export type ElectronActionDefinition = ElectronActionEffect & {
  id: ElectronActionId;
  label: string;
  description: string;
  keywords: string[];
  category: ElectronActionCategory;
  /** Set for a plugin's command; the icons of HackDesk's own actions are the palette's. */
  icon?: PluginIconName;
  scope?: ElectronActionScope;
  keyboardContext?: 'character' | 'region' | 'scroll';
  /**
   * The renderer owns this shortcut and the native menu only shows it, so a focused editor can use
   * the same keys first (⌘K asks AI about a selection and opens the palette otherwise).
   */
  rendererShortcut?: boolean;
  /** Its shortcut works from any app. The system has the keys, not the window. */
  global?: true;
  /** Its shortcut works only in its plugin's popup, and only Settings lists it. */
  inPopup?: true;
  /** Its keys, also ones the user chose, come before those of the editor with the focus. */
  beforeEditor?: boolean;
  defaultKeybinding?: string;
  shortcut?: string;
  menuAccelerator?: string;
  when?: ElectronActionWhen;
  getLabel?: (context: ElectronActionContext) => string;
  getDisabledReason?: (context: ElectronActionContext) => string | null;
};

const NOT_AVAILABLE = 'Not available in this workspace.';

function requireWorkspace(context: ElectronActionContext) {
  return context.workspaceProblem;
}

const requireWorkspaceFeature = (feature: ProviderFeature) => (context: ElectronActionContext) => (
  context.workspaceFeatures.includes(feature) ? requireWorkspace(context) : NOT_AVAILABLE
);

const requireNoteFeature = (feature: ProviderFeature) => (context: ElectronActionContext) => (
  requireSelectedNote(context) ?? (context.noteFeatures.includes(feature) ? null : NOT_AVAILABLE)
);

/** For what is read from, or changed in, the place that keeps the note. */
const requireNoteFeatureOnline = (feature: ProviderFeature) => (context: ElectronActionContext) => (
  requireNoteFeature(feature)(context) ?? requireWorkspace(context)
);

function requireSelectedFolder(context: ElectronActionContext) {
  if (!context.canModifySelectedFolder) {
    return 'Select a folder first.';
  }

  return null;
}

const requireFolderFeature = (feature: ProviderFeature) => (context: ElectronActionContext) => (
  requireSelectedFolder(context) ?? (context.workspaceFeatures.includes(feature) ? null : NOT_AVAILABLE)
);

function requireSelectedNote(context: ElectronActionContext) {
  return context.selectedNoteId ? null : 'Select a note first.';
}

function requireBook(context: ElectronActionContext) {
  return context.bookOpen ? null : 'Open a book first.';
}

function requireLocalVault(context: ElectronActionContext) {
  return context.hasLocalVault ? null : 'Open a local folder first.';
}

function requireTabsToLeft(context: ElectronActionContext) {
  return requireOpenTab(context) ?? (context.activePaneTabsToLeftCount > 0 ? null : 'No tabs to the left in this pane.');
}

function requireOpenTab(context: ElectronActionContext) {
  return context.openTabCount > 0 ? null : 'Open a note tab first.';
}

// A draft has no title of its own yet: saving it names it from its first line.
function requireSavedTab(context: ElectronActionContext) {
  return requireOpenTab(context) ?? (context.selectedNoteId ? null : 'Save the draft first; its first line becomes the title.');
}

/** Next and previous tab step across panes, so any second tab will do. */
function requireAnotherTab(context: ElectronActionContext) {
  return context.openTabCount > 1 ? null : 'Open another tab first.';
}

function requireOtherTabs(context: ElectronActionContext) {
  const tabReason = requireOpenTab(context);
  if (tabReason) {
    return tabReason;
  }

  return context.activePaneTabCount > 1 ? null : 'Open another tab in this pane first.';
}

function requireTabsToRight(context: ElectronActionContext) {
  const tabReason = requireOpenTab(context);
  if (tabReason) {
    return tabReason;
  }

  return context.activePaneTabsToRightCount > 0 ? null : 'No tabs to the right in this pane.';
}

function requireRecentlyClosedTab(context: ElectronActionContext) {
  return context.recentlyClosedTabCount > 0 ? null : 'No recently closed note tabs.';
}

function requireNavigationBack(context: ElectronActionContext) {
  return context.navigationBackCount > 0 ? null : 'No previous note location.';
}

function requireNavigationForward(context: ElectronActionContext) {
  return context.navigationForwardCount > 0 ? null : 'No next note location.';
}

/** Each visible pane holds an editor, so the editor area splits into at most this many. */
export const MAX_NOTE_PANES = 6;

function requireSplitAvailable(context: ElectronActionContext) {
  const tabReason = requireOpenTab(context);
  if (tabReason) {
    return tabReason;
  }

  return context.paneCount < MAX_NOTE_PANES ? null : `The editor holds up to ${MAX_NOTE_PANES} panes. Close one first.`;
}

function requireSeveralPanes(context: ElectronActionContext) {
  return context.paneCount > 1 ? null : 'Split the editor first.';
}

function requireOtherPane(context: ElectronActionContext) {
  const tabReason = requireOpenTab(context);
  if (tabReason) {
    return tabReason;
  }

  return context.paneCount > 1 ? null : 'Split the editor before moving tabs between panes.';
}

/** HackDesk's own commands, with the keys they ask for. */
export const APP_ACTIONS: ElectronActionDefinition[] = [
  {
    id: 'show-keyboard-shortcuts',
    label: 'Keyboard Shortcuts',
    description: 'Search keyboard shortcuts for the current region or all actions.',
    keywords: ['keyboard', 'navigation'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    defaultKeybinding: '?',
    keyboardContext: 'character',
  },
  {
    id: 'open-leader-menu',
    label: 'Leader Menu',
    description: 'Run a command with a few letters, such as N then N for a new note. Space also opens it outside text editing.',
    keywords: ['leader', 'which key', 'commands', 'keys', 'space'],
    category: 'app',
    effect: 'never',
    notForAgents: 'It waits for the user’s next key.',
    scope: 'global',
    defaultKeybinding: 'mod+j',
  },
  {
    id: 'focus-next-region',
    label: 'Next Workbench Region',
    description: 'Focus the next visible Workbench region.',
    keywords: ['keyboard', 'navigation'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It acts on where the user’s keyboard is.',
    scope: 'global',
    defaultKeybinding: 'f6',
    keyboardContext: 'region',
  },
  {
    id: 'focus-previous-region',
    label: 'Previous Workbench Region',
    description: 'Focus the previous visible Workbench region.',
    keywords: ['keyboard', 'navigation'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It acts on where the user’s keyboard is.',
    scope: 'global',
    defaultKeybinding: 'shift+f6',
    keyboardContext: 'region',
  },
  {
    id: 'scroll-half-page-up',
    label: 'Scroll Half Page Up',
    description: 'Scroll the focused UI region up; text editors keep their own keys.',
    keywords: ['keyboard', 'navigation'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It acts on where the user’s keyboard is.',
    scope: 'global',
    defaultKeybinding: 'ctrl+u',
    keyboardContext: 'scroll',
  },
  {
    id: 'scroll-half-page-down',
    label: 'Scroll Half Page Down',
    description: 'Scroll the focused UI region down; text editors keep their own keys.',
    keywords: ['keyboard', 'navigation'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It acts on where the user’s keyboard is.',
    scope: 'global',
    defaultKeybinding: 'ctrl+d',
    keyboardContext: 'scroll',
  },

  {
    id: 'new-tab',
    label: 'New Tab',
    description: 'Open another note tab in the active pane.',
    keywords: ['tab', 'open'],
    category: 'create',
    effect: 'edit',
    scope: 'editor',
    defaultKeybinding: 'mod+t',
    shortcut: '⌘T',
    menuAccelerator: 'CmdOrCtrl+T',
  },
  {
    id: 'new-note',
    label: 'New Note',
    description: 'Create a note in the current workspace or folder.',
    keywords: ['create', 'document'],
    category: 'create',
    effect: 'edit',
    scope: 'navigator',
    defaultKeybinding: 'mod+n',
    shortcut: '⌘N',
    menuAccelerator: 'Command+N',
    getDisabledReason: context => context.canStartDraft ? null : requireWorkspaceFeature('newNotes')(context),
  },
  {
    id: 'new-folder',
    label: 'New Folder',
    description: 'Create a folder in the current workspace or selected folder.',
    keywords: ['create', 'directory'],
    category: 'create',
    effect: 'save',
    target: 'folder',
    args: {
      type: 'object',
      properties: { name: { type: 'string', description: 'What to call the folder.' } },
      required: ['name'],
    },
    scope: 'navigator',
    defaultKeybinding: 'mod+shift+n',
    shortcut: '⇧⌘N',
    menuAccelerator: 'Shift+CmdOrCtrl+N',
    getDisabledReason: requireWorkspaceFeature('newFolders'),
  },
  {
    id: 'rename-folder',
    label: 'Edit Folder',
    description: 'Edit the selected folder name, icon, and color.',
    keywords: ['edit', 'rename', 'directory', 'icon', 'color'],
    category: 'folder',
    effect: 'save',
    target: 'folder',
    args: {
      type: 'object',
      properties: { name: { type: 'string', description: 'The new name.' } },
      required: ['name'],
    },
    scope: 'navigator',
    getDisabledReason: requireFolderFeature('renameFolders'),
  },
  {
    id: 'delete-folder',
    label: 'Delete Folder',
    description: 'Delete the selected folder from HackMD.',
    keywords: ['remove', 'directory'],
    category: 'folder',
    effect: 'confirm',
    target: 'folder',
    scope: 'navigator',
    getDisabledReason: requireFolderFeature('deleteFolders'),
  },
  {
    id: 'save-note',
    label: 'Save Note',
    description: 'Save the current note title and content.',
    keywords: ['write', 'persist'],
    category: 'note',
    effect: 'save',
    target: 'note',
    scope: 'editor',
    defaultKeybinding: 'mod+s',
    shortcut: '⌘S',
    menuAccelerator: 'CmdOrCtrl+S',
    getDisabledReason: (context) => {
      const noteReason = requireSelectedNote(context);
      if (noteReason && !context.activeTabIsDraft) {
        return noteReason;
      }

      if (context.isSavingNote) {
        return 'The note is already saving.';
      }

      return context.noteDirty ? null : 'No unsaved note changes.';
    },
  },
  {
    id: 'find-in-note',
    label: 'Find in Note',
    description: 'Search inside the active note.',
    keywords: ['find', 'search', 'current note'],
    category: 'note',
    effect: 'never',
    notForAgents: 'It waits for the user to type what to find.',
    scope: 'editor',
    defaultKeybinding: 'mod+f',
    shortcut: '⌘F',
    menuAccelerator: 'CmdOrCtrl+F',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'attach-image',
    label: 'Attach Image…',
    description: 'Insert an image attachment at the current cursor.',
    keywords: ['image', 'attachment', 'upload', 'insert', 'paste'],
    category: 'note',
    effect: 'never',
    notForAgents: 'The user has to choose a file.',
    scope: 'editor',
    getDisabledReason: requireNoteFeature('images'),
  },
  {
    id: 'import-markdown-note',
    label: 'Import Markdown Note',
    description: 'Create a HackMD note from a local Markdown file.',
    keywords: ['upload', 'markdown', 'file'],
    category: 'create',
    effect: 'never',
    notForAgents: 'The user has to choose a file.',
    scope: 'navigator',
    defaultKeybinding: 'mod+o',
    shortcut: '⌘O',
    menuAccelerator: 'CmdOrCtrl+O',
    getDisabledReason: requireWorkspaceFeature('newNotes'),
  },
  {
    id: 'open-note-web-editor',
    label: 'Open Note in HackMD',
    description: 'Open the selected note in HackMD.',
    keywords: ['hackmd', 'browser', 'edit'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireNoteFeature('webLinks'),
  },
  {
    id: 'show-note-versions',
    label: 'Show Version History',
    description: 'Browse saved HackMD versions of the selected note.',
    keywords: ['history', 'versions', 'revisions', 'restore', 'diff', 'compare'],
    category: 'note',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireNoteFeatureOnline('versions'),
  },
  {
    id: 'new-note-from-template',
    label: 'New Note from Template…',
    description: 'Start a note from one in the workspace\'s Templates folder.',
    keywords: ['template', 'create', 'new', 'note', 'boilerplate'],
    category: 'note',
    effect: 'edit',
    args: {
      type: 'object',
      properties: { template: { type: 'string', description: 'The URI of the template note.' } },
      required: ['template'],
    },
    scope: 'navigator',
    getDisabledReason: requireWorkspaceFeature('newNotes'),
  },
  {
    id: 'save-as-template',
    label: 'Save as Template',
    description: 'Copy the selected note into the workspace\'s Templates folder.',
    keywords: ['template', 'save', 'copy', 'reuse'],
    category: 'note',
    effect: 'save',
    target: 'note',
    scope: 'editor',
    getDisabledReason: (context) => requireSelectedNote(context) ?? requireWorkspaceFeature('newNotes')(context) ?? requireWorkspaceFeature('newFolders')(context),
  },
  {
    id: 'open-as-book',
    label: 'Open as Book',
    description: 'Show the selected note\'s links as a book with chapters.',
    keywords: ['book', 'contents', 'chapters', 'toc', 'read'],
    category: 'note',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'present-note',
    label: 'Present',
    description: 'Show the selected note as full-screen slides, split at --- lines.',
    keywords: ['slide', 'slides', 'present', 'presentation', 'deck', 'reveal'],
    category: 'note',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'rename-note',
    label: 'Rename Note',
    description: 'Edit the title of the note in the active pane.',
    keywords: ['title', 'rename', 'name'],
    category: 'note',
    effect: 'save',
    target: 'note',
    args: {
      type: 'object',
      properties: { title: { type: 'string', description: 'The new title.' } },
      required: ['title'],
    },
    scope: 'editor',
    getDisabledReason: requireSavedTab,
  },
  {
    id: 'duplicate-note',
    label: 'Duplicate Note',
    description: 'Make a copy of the selected note in the same folder.',
    keywords: ['copy', 'clone', 'duplicate'],
    category: 'note',
    effect: 'save',
    target: 'note',
    scope: 'editor',
    getDisabledReason: (context) => requireSelectedNote(context) ?? requireWorkspaceFeature('newNotes')(context),
  },
  {
    id: 'move-note-to-folder',
    label: 'Move Note to Folder…',
    description: 'Choose a folder for the selected note.',
    keywords: ['move', 'folder', 'organize', 'file'],
    category: 'note',
    effect: 'save',
    target: 'note',
    args: {
      type: 'object',
      properties: { folder: { type: 'string', description: 'The path of the folder to move it to, such as Plans/2026, or / for no folder.' } },
      required: ['folder'],
    },
    scope: 'editor',
    getDisabledReason: requireNoteFeatureOnline('moveNotes'),
  },
  {
    id: 'reveal-note-in-finder',
    label: `Reveal Note in ${FILE_MANAGER}`,
    description: 'Show the selected Local Vault note in the file manager.',
    keywords: ['finder', 'explorer', 'file', 'folder', 'show', 'local'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireNoteFeature('files'),
  },
  {
    id: 'copy-note-link',
    label: 'Copy Note Link',
    description: 'Copy the link to the selected note.',
    keywords: ['copy', 'link', 'url', 'hackmd'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireNoteFeature('webLinks'),
  },
  {
    id: 'copy-markdown-link',
    label: 'Copy Markdown Link',
    description: 'Copy a Markdown link to the selected note.',
    keywords: ['copy', 'markdown', 'link', 'reference'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireNoteFeature('webLinks'),
  },
  {
    id: 'copy-note-content',
    label: 'Copy Note Content',
    description: 'Copy the selected note’s Markdown to the clipboard.',
    keywords: ['copy', 'content', 'markdown', 'text', 'body', 'clipboard'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'note-settings',
    label: 'Note Settings…',
    description: 'Edit tags, folder location, description, and note details.',
    keywords: ['settings', 'metadata', 'tags', 'description', 'folder', 'info', 'properties'],
    category: 'note',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireNoteFeatureOnline('noteSettings'),
  },
  {
    id: 'share-note',
    label: 'Share Note…',
    description: 'Change who can read and edit the selected HackMD note, or customize its permalink.',
    keywords: ['share', 'access', 'permission', 'publish', 'permalink'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    args: {
      type: 'object',
      properties: {
        read: { type: 'string', enum: ['owner', 'signed_in', 'guest'], description: 'Who can read it. guest is anyone with the link.' },
        write: { type: 'string', enum: ['owner', 'signed_in', 'guest'], description: 'Who can edit it.' },
      },
      required: [],
    },
    scope: 'editor',
    getDisabledReason: requireNoteFeatureOnline('sharing'),
  },
  {
    id: 'toggle-book-contents',
    label: 'Toggle Book Contents',
    description: 'Show or hide the contents of the open book.',
    keywords: ['book', 'contents', 'chapters', 'toc', 'sidebar'],
    category: 'view',
    effect: 'view',
    scope: 'editor',
    getLabel: (context) => (context.bookContentsHidden ? 'Show Book Contents' : 'Hide Book Contents'),
    getDisabledReason: requireBook,
  },
  {
    id: 'close-book',
    label: 'Close Book',
    description: 'Close the open book; its chapters stay open in tabs.',
    keywords: ['book', 'close', 'contents'],
    category: 'view',
    effect: 'view',
    scope: 'editor',
    getDisabledReason: requireBook,
  },
  {
    id: 'previous-chapter',
    label: 'Previous Chapter',
    description: 'Open the previous chapter of the open book.',
    keywords: ['book', 'chapter', 'back', 'previous'],
    category: 'note',
    effect: 'view',
    scope: 'editor',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'next-chapter',
    label: 'Next Chapter',
    description: 'Open the next chapter of the open book.',
    keywords: ['book', 'chapter', 'forward', 'next'],
    category: 'note',
    effect: 'view',
    scope: 'editor',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'delete-note',
    label: 'Delete Note',
    description: 'Delete the selected note from HackMD.',
    keywords: ['remove', 'trash'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireNoteFeature('deleteNotes'),
  },
  {
    id: 'close-tab',
    label: 'Close Tab',
    description: 'Close the active note tab.',
    keywords: ['tab', 'close'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    defaultKeybinding: 'mod+w',
    shortcut: '⌘W',
    menuAccelerator: 'CmdOrCtrl+W',
    getDisabledReason: requireOpenTab,
  },
  {
    id: 'close-other-tabs',
    label: 'Close Other Tabs',
    description: 'Close other note tabs in the active pane.',
    keywords: ['tab', 'close', 'others'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireOtherTabs,
  },
  {
    id: 'close-tabs-to-right',
    label: 'Close Tabs to Right',
    description: 'Close note tabs to the right of the active tab in this pane.',
    keywords: ['tab', 'close', 'right'],
    category: 'note',
    effect: 'confirm',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireTabsToRight,
  },
  {
    id: 'reopen-last-closed-tab',
    label: 'Reopen Last Closed Tab',
    description: 'Reopen the most recently closed note tab.',
    keywords: ['tab', 'restore', 'reopen', 'undo'],
    category: 'note',
    effect: 'view',
    scope: 'editor',
    defaultKeybinding: 'mod+shift+t',
    shortcut: '⇧⌘T',
    menuAccelerator: 'Shift+CmdOrCtrl+T',
    getDisabledReason: requireRecentlyClosedTab,
  },
  {
    id: 'move-tab-left',
    label: 'Move Tab Left',
    description: 'Move the active tab one place to the left.',
    keywords: ['reorder', 'tab', 'left'],
    category: 'view',
    effect: 'view',
    target: 'note',
    scope: 'workspace',
    getDisabledReason: requireTabsToLeft,
  },
  {
    id: 'move-tab-right',
    label: 'Move Tab Right',
    description: 'Move the active tab one place to the right.',
    keywords: ['reorder', 'tab', 'right'],
    category: 'view',
    effect: 'view',
    target: 'note',
    scope: 'workspace',
    getDisabledReason: requireTabsToRight,
  },
  {
    id: 'split-pane-right',
    label: 'Split Pane Right',
    description: 'Open the active note tab in a new pane to the right.',
    keywords: ['pane', 'split', 'layout'],
    category: 'view',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    defaultKeybinding: 'mod+\\',
    shortcut: '⌘\\',
    menuAccelerator: 'CmdOrCtrl+\\',
    // Steps and toggles run once per press: on Windows and Linux a native accelerator would fire too.
    rendererShortcut: true,
    getDisabledReason: requireSplitAvailable,
  },
  {
    id: 'split-pane-down',
    label: 'Split Pane Down',
    description: 'Open the active note tab in a new pane below.',
    keywords: ['pane', 'split', 'layout', 'below', 'vertical'],
    category: 'view',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    defaultKeybinding: 'mod+shift+\\',
    shortcut: '⇧⌘\\',
    menuAccelerator: 'CmdOrCtrl+Shift+\\',
    // Steps and toggles run once per press: on Windows and Linux a native accelerator would fire too.
    rendererShortcut: true,
    getDisabledReason: requireSplitAvailable,
  },
  {
    id: 'toggle-pane-zoom',
    label: 'Toggle Pane Zoom',
    description: 'Let the active pane fill the editor area, or bring the other panes back.',
    keywords: ['pane', 'zoom', 'maximize', 'fullscreen', 'restore'],
    category: 'view',
    effect: 'view',
    scope: 'editor',
    defaultKeybinding: 'mod+shift+enter',
    shortcut: '⇧⌘↩',
    menuAccelerator: 'CmdOrCtrl+Shift+Enter',
    // Steps and toggles run once per press: on Windows and Linux a native accelerator would fire too.
    rendererShortcut: true,
    getLabel: (context) => (context.paneZoomed ? 'Restore Panes' : 'Zoom Pane'),
    getDisabledReason: requireSeveralPanes,
  },
  {
    id: 'equalize-panes',
    label: 'Equalize Pane Sizes',
    description: 'Give every editor pane an equal share of its split.',
    keywords: ['pane', 'equal', 'even', 'reset', 'layout', 'size'],
    category: 'view',
    effect: 'view',
    scope: 'editor',
    getDisabledReason: requireSeveralPanes,
  },
  {
    id: 'move-tab-to-other-pane',
    label: 'Move Tab to Next Pane',
    description: 'Move the active note tab to the next editor pane.',
    keywords: ['pane', 'move', 'tab'],
    category: 'view',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireOtherPane,
  },
  {
    id: 'focus-next-tab',
    label: 'Next Tab',
    description: 'Focus the next note tab, continuing into the next pane.',
    keywords: ['tab', 'next'],
    category: 'navigation',
    effect: 'view',
    scope: 'editor',
    defaultKeybinding: 'mod+alt+arrowright,ctrl+tab',
    shortcut: '⌥⌘→',
    menuAccelerator: 'CmdOrCtrl+Alt+Right',
    // Steps and toggles run once per press: on Windows and Linux a native accelerator would fire too.
    rendererShortcut: true,
    getDisabledReason: requireAnotherTab,
  },
  {
    id: 'focus-previous-tab',
    label: 'Previous Tab',
    description: 'Focus the previous note tab, continuing into the previous pane.',
    keywords: ['tab', 'previous'],
    category: 'navigation',
    effect: 'view',
    scope: 'editor',
    defaultKeybinding: 'mod+alt+arrowleft,ctrl+shift+tab',
    shortcut: '⌥⌘←',
    menuAccelerator: 'CmdOrCtrl+Alt+Left',
    // Steps and toggles run once per press: on Windows and Linux a native accelerator would fire too.
    rendererShortcut: true,
    getDisabledReason: requireAnotherTab,
  },
  {
    id: 'focus-next-pane',
    label: 'Next Pane',
    description: 'Focus the next editor pane.',
    keywords: ['pane', 'next'],
    category: 'navigation',
    effect: 'view',
    scope: 'editor',
    getDisabledReason: (context) => context.paneCount > 1 ? null : 'Split the editor before switching panes.',
  },
  // Control+Command+arrow on macOS; elsewhere Control+Windows+arrow belongs to the system, so these
  // keys simply never arrive and the commands are assigned in Settings.
  ...(['left', 'down', 'up', 'right'] as const).map((direction): ElectronActionDefinition => ({
    id: `focus-pane-${direction}`,
    label: `Focus Pane ${direction[0].toUpperCase()}${direction.slice(1)}`,
    effect: 'view',
    description: `Focus the editor pane ${direction === 'up' ? 'above' : direction === 'down' ? 'below' : `to the ${direction}`}.`,
    keywords: ['pane', 'focus', direction],
    category: 'navigation',
    scope: 'editor',
    defaultKeybinding: `ctrl+meta+arrow${direction}`,
    shortcut: `⌃⌘${{ left: '←', down: '↓', up: '↑', right: '→' }[direction]}`,
    getDisabledReason: (context) => context.paneCount > 1 ? null : 'Split the editor before switching panes.',
  })),
  {
    id: 'focus-previous-pane',
    label: 'Previous Pane',
    description: 'Focus the previous editor pane.',
    keywords: ['pane', 'previous'],
    category: 'navigation',
    effect: 'view',
    scope: 'editor',
    getDisabledReason: (context) => context.paneCount > 1 ? null : 'Split the editor before switching panes.',
  },
  {
    id: 'new-window',
    label: 'New Window',
    description: 'Open another HackDesk window.',
    keywords: ['window', 'new', 'open', 'another'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    defaultKeybinding: 'mod+alt+n',
    shortcut: '⌥⌘N',
    menuAccelerator: 'CmdOrCtrl+Alt+N',
  },
  {
    id: 'open-settings',
    label: 'Open Settings',
    description: 'Manage the HackDesk title, appearance, and HackMD API token.',
    keywords: ['preferences', 'token', 'appearance', 'theme'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    defaultKeybinding: 'mod+comma',
    shortcut: '⌘,',
    menuAccelerator: 'CmdOrCtrl+,',
  },
  {
    id: 'toggle-theme',
    label: 'Toggle Theme',
    description: 'Switch between light and dark appearance.',
    keywords: ['appearance', 'dark', 'light', 'system'],
    category: 'app',
    effect: 'view',
    scope: 'global',
  },
  {
    id: 'set-editor-mode-standard',
    label: 'Use Standard Editor Mode',
    description: 'Use the default CodeMirror keyboard shortcuts.',
    keywords: ['editor', 'mode', 'keybindings', 'standard', 'default'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    getDisabledReason: (context) => context.editorMode === 'standard' ? 'Standard editor mode is already active.' : null,
  },
  {
    id: 'set-editor-mode-emacs',
    label: 'Use Emacs Editor Mode',
    description: 'Use Emacs navigation, mark, kill-ring, and key chords.',
    keywords: ['editor', 'mode', 'keybindings', 'emacs', 'control'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    getDisabledReason: (context) => context.editorMode === 'emacs' ? 'Emacs editor mode is already active.' : null,
  },
  {
    id: 'set-editor-mode-vim',
    label: 'Use Vim Editor Mode',
    description: 'Use Vim motions, operators, and command mode.',
    keywords: ['editor', 'mode', 'keybindings', 'vim', 'modal'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    getDisabledReason: (context) => context.editorMode === 'vim' ? 'Vim editor mode is already active.' : null,
  },
  {
    id: 'set-editor-mode-helix',
    label: 'Use Helix Editor Mode',
    description: 'Use selection-first Helix editing and command mode.',
    keywords: ['editor', 'mode', 'keybindings', 'helix', 'modal'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    getDisabledReason: (context) => context.editorMode === 'helix' ? 'Helix editor mode is already active.' : null,
  },
  {
    id: 'set-editor-mode-kakoune',
    label: 'Use Kakoune Editor Mode',
    description: 'Use experimental selection-first Kakoune editing.',
    keywords: ['editor', 'mode', 'keybindings', 'kakoune', 'modal', 'experimental'],
    category: 'app',
    effect: 'view',
    scope: 'global',
    getDisabledReason: (context) => context.editorMode === 'kakoune' ? 'Kakoune editor mode is already active.' : null,
  },
  {
    id: 'toggle-navigator',
    label: 'Toggle Sidebar',
    description: 'Hide or show the sidebar with your workspaces, folders and notes.',
    keywords: ['sidebar', 'navigator', 'folders', 'notes', 'view'],
    category: 'view',
    effect: 'view',
    scope: 'navigator',
    defaultKeybinding: 'mod+b',
    shortcut: '⌘B',
    menuAccelerator: 'CmdOrCtrl+B',
  },
  {
    id: 'toggle-hack-mode',
    label: 'Toggle Hack Mode',
    description: 'Leave only the note, centered in the window, without the sidebar, tabs, header or key hints.',
    keywords: ['hack mode', 'focus', 'zen', 'distraction free', 'writing', 'hide'],
    category: 'view',
    effect: 'view',
    scope: 'global',
    defaultKeybinding: 'mod+.',
    shortcut: '⌘.',
    menuAccelerator: 'CmdOrCtrl+.',
    getLabel: (context) => (context.hackMode ? 'Leave Hack Mode' : 'Enter Hack Mode'),
  },
  {
    id: 'toggle-inspector',
    label: 'Toggle Note Details',
    description: 'Collapse or expand note details.',
    keywords: ['metadata', 'details', 'right panel'],
    category: 'view',
    effect: 'view',
    scope: 'inspector',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'toggle-key-hints',
    label: 'Toggle Key Hints',
    description: 'Show or hide the keys for where you are, at the bottom of the window.',
    keywords: ['keys', 'hints', 'shortcuts', 'status', 'bar', 'help'],
    category: 'view',
    effect: 'view',
    scope: 'global',
    getLabel: (context) => (context.keyHintsVisible ? 'Hide Key Hints' : 'Show Key Hints'),
  },
  {
    id: 'refresh',
    label: 'Refresh Notes',
    description: 'Reload notes, folders, teams, and profile data from HackMD.',
    keywords: ['sync', 'reload'],
    category: 'navigation',
    effect: 'view',
    scope: 'global',
    defaultKeybinding: 'mod+shift+r',
    shortcut: '⇧⌘R',
    menuAccelerator: 'Shift+CmdOrCtrl+R',
    getDisabledReason: requireWorkspace,
  },
  {
    id: 'search-notes',
    label: 'Focus Note Finder',
    description: 'Focus workspace note search.',
    keywords: ['search', 'filter', 'find', 'workspace', 'notes'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It waits for the user to type what to find.',
    scope: 'navigator',
    defaultKeybinding: '/',
    shortcut: '/',
    keyboardContext: 'character',
  },
  {
    id: 'show-view-options',
    label: 'Show View Options',
    description: 'Choose where note search looks, how notes sort, and filter by permission or tag.',
    keywords: ['sort', 'filter', 'tags', 'scope', 'permissions', 'view'],
    category: 'navigation',
    effect: 'view',
    scope: 'navigator',
  },
  {
    id: 'navigate-back',
    label: 'Back',
    description: 'Go back to the previous note tab location.',
    keywords: ['back', 'previous', 'navigation'],
    category: 'navigation',
    effect: 'view',
    scope: 'editor',
    defaultKeybinding: 'mod+[',
    shortcut: '⌘[',
    menuAccelerator: 'CmdOrCtrl+[',
    getDisabledReason: requireNavigationBack,
  },
  {
    id: 'navigate-forward',
    label: 'Forward',
    description: 'Go forward to the next note tab location.',
    keywords: ['forward', 'next', 'navigation'],
    category: 'navigation',
    effect: 'view',
    scope: 'editor',
    defaultKeybinding: 'mod+]',
    shortcut: '⌘]',
    menuAccelerator: 'CmdOrCtrl+]',
    getDisabledReason: requireNavigationForward,
  },
  {
    id: 'go-history',
    label: 'Go to History',
    description: 'Show recently visited HackMD notes from your history.',
    keywords: ['recent', 'activity', 'visited'],
    category: 'navigation',
    effect: 'view',
    scope: 'workspace',
    getDisabledReason: requireWorkspaceFeature('history'),
  },
  {
    id: 'show-trash',
    label: 'Show Trash',
    description: 'Restore personal notes deleted from HackMD.',
    keywords: ['deleted', 'restore', 'recover', 'bin', 'undelete'],
    category: 'navigation',
    effect: 'view',
    scope: 'workspace',
    getDisabledReason: requireWorkspaceFeature('trash'),
  },
  {
    id: 'change-local-vault',
    label: 'Change Local Vault…',
    description: 'Choose another folder of Markdown files to use as the Local Vault.',
    keywords: ['local', 'vault', 'folder', 'open', 'switch', 'choose'],
    category: 'app',
    effect: 'never',
    notForAgents: 'The user has to choose a folder.',
    scope: 'global',
    getLabel: (context) => (context.hasLocalVault ? 'Change Local Vault…' : 'Open Local Folder…'),
  },
  {
    id: 'reveal-vault-in-finder',
    label: `Reveal Local Vault in ${FILE_MANAGER}`,
    description: 'Show the Local Vault folder in the file manager.',
    keywords: ['local', 'vault', 'folder', 'finder', 'explorer', 'show'],
    category: 'app',
    effect: 'confirm',
    scope: 'global',
    getDisabledReason: requireLocalVault,
  },
  {
    id: 'clear-offline-copies',
    label: 'Clear Offline Copies…',
    description: 'Remove the HackMD notes kept on this computer for offline reading and search.',
    keywords: ['offline', 'cache', 'clear', 'storage', 'index', 'privacy'],
    category: 'app',
    effect: 'confirm',
    scope: 'global',
  },
  {
    id: 'export-debug-logs',
    label: 'Export Debug Logs',
    description: 'Export HackDesk logs and local crash reports for debugging.',
    keywords: ['diagnostics', 'logs', 'crash'],
    category: 'app',
    effect: 'confirm',
    scope: 'global',
    defaultKeybinding: 'mod+shift+l',
    shortcut: '⇧⌘L',
    menuAccelerator: 'Shift+CmdOrCtrl+L',
  },
  {
    id: 'focus-workspace',
    label: 'Switch Workspace…',
    description: 'Open the workspace switcher at the top of the sidebar.',
    keywords: ['workspace', 'workspaces', 'team', 'switch', 'local vault'],
    category: 'navigation',
    effect: 'view',
    args: {
      type: 'object',
      properties: { workspace: { type: 'string', description: 'The id of the workspace to show.' } },
      required: ['workspace'],
    },
    scope: 'global',
    defaultKeybinding: 'mod+shift+o',
    shortcut: '⇧⌘O',
    menuAccelerator: 'Shift+CmdOrCtrl+O',
  },
  {
    id: 'focus-navigator',
    label: 'Focus Sidebar',
    description: 'Move keyboard focus to the folders and notes in the sidebar.',
    keywords: ['folders', 'notes'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It acts on where the user’s keyboard is.',
    scope: 'navigator',
    defaultKeybinding: 'mod+shift+e',
    shortcut: '⇧⌘E',
    menuAccelerator: 'Shift+CmdOrCtrl+E',
  },
  {
    id: 'focus-editor',
    label: 'Focus Editor',
    description: 'Move keyboard focus to the note editor.',
    keywords: ['document', 'edit'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It acts on where the user’s keyboard is.',
    scope: 'editor',
    getDisabledReason: requireSelectedNote,
  },
  {
    id: 'focus-inspector',
    label: 'Focus Note Details',
    description: 'Move keyboard focus to note details.',
    keywords: ['metadata', 'right panel'],
    category: 'navigation',
    effect: 'never',
    notForAgents: 'It acts on where the user’s keyboard is.',
    scope: 'inspector',
    getDisabledReason: (context) => {
      const noteReason = requireSelectedNote(context);
      if (noteReason) {
        return noteReason;
      }

      return context.inspectorCollapsed ? 'Open Note Details first.' : null;
    },
  },
];

/** The built-in plugins' commands that only a person can use. */
const NOT_FOR_AGENTS: Partial<Record<string, string>> = {
  'hackdesk.ai.menu': 'It waits for the user to say what they want.',
  'hackdesk.palette.show': 'It waits for the user to type what to find.',
  'hackdesk.search.quick-open': 'It waits for the user to type what to find.',
};

type CommandContribution = PluginManifest['contributes']['commands'][number];

function getKeys({ contributes }: PluginManifest, commandId: string) {
  const bindings = contributes.keybindings.filter(({ command }) => command === commandId);
  return {
    defaultKeybinding: bindings.map(({ key }) => key).join(',') || undefined,
    // Keys a plugin declares reach the page first, so a focused editor can use them.
    rendererShortcut: bindings.length > 0,
    global: bindings.find(({ global }) => global)?.global,
  };
}

function toAction(command: CommandContribution, manifest: PluginManifest) {
  const { id, title, description, keywords, icon, when, category, effect, args } = command;
  const needsNote = when === 'note' || when === 'editor';
  const notForAgents = NOT_FOR_AGENTS[id];
  return {
    id: id as PluginCommandId,
    label: title,
    description,
    keywords,
    icon,
    // A command that needs a note sits with the note's other commands.
    category: category ?? (needsNote ? 'note' : 'app'),
    ...(notForAgents ? { effect: 'never', notForAgents } : { effect, target: needsNote ? 'note' : undefined, args }),
    scope: needsNote ? 'editor' : 'global',
    ...getKeys(manifest, id),
    inPopup: when === 'popup' || undefined,
    beforeEditor: when === 'editor',
    getDisabledReason: needsNote ? { note: requireSelectedNote, editor: requireOpenTab }[when] : undefined,
  } satisfies ElectronActionDefinition;
}

const needsArgument = ({ args }: CommandContribution) => Boolean(args?.required.length);

/**
 * A plugin's commands as actions, so menus, keys, Settings and the palette treat them all alike.
 * Each of its views has one, too, which shows the note in it or goes back to the editor, and so has
 * each of its popups, which opens it.
 */
export function getPluginActions(manifest: PluginManifest): ElectronActionDefinition[] {
  const { contributes } = manifest;
  // One that needs an argument is for agents: nothing here could give it.
  const commands = contributes.commands.filter((command) => !command.private && !needsArgument(command)).map((command) => toAction(command, manifest));
  const views = contributes.views.map(({ id, title, description, keywords, icon }) => ({
    id: id as PluginCommandId,
    label: `Show ${title}`,
    description,
    keywords,
    icon,
    category: 'note',
    effect: 'view',
    target: 'note',
    scope: 'editor',
    getDisabledReason: requireSelectedNote,
  }) satisfies ElectronActionDefinition);
  const popups = contributes.popups.map(({ id, title, description, keywords, icon }) => ({
    id: id as PluginCommandId,
    label: title,
    description,
    keywords,
    icon,
    category: 'app',
    effect: 'never',
    notForAgents: 'It waits for the user to write something.',
    scope: 'global',
    ...getKeys(manifest, id),
  }) satisfies ElectronActionDefinition);
  return [...popups, ...commands, ...views];
}

/** A command as agents see it. Some have no place in the app, so their ids are not among the app's. */
export type AgentAction = ElectronActionEffect & {
  id: string;
  label: string;
  description: string;
  /** A plugin runs it, not the window. */
  fromPlugin?: true;
};

/** Shows a note, which people do by choosing it. */
const OPEN_NOTE: AgentAction = {
  id: 'open-note',
  label: 'Open Note',
  description: 'Show a note in a tab, and the cursor at the start of a line.',
  effect: 'view',
  target: 'note',
  args: { type: 'object', properties: { line: { type: 'integer', description: 'The line, counted from 1.' } }, required: [] },
};

/** Every command an agent can name: those of the app, and those that need an argument, which nothing in the app could give. */
export function getAgentActions(plugins: PluginManifest[]): AgentAction[] {
  return [
    OPEN_NOTE,
    ...APP_ACTIONS,
    ...plugins.flatMap((plugin) => {
      const { commands, views } = plugin.contributes;
      return [
        ...commands.filter((command) => !isOwnCommand(command)).map((command) => ({ ...toAction(command, plugin), fromPlugin: true as const })),
        ...getPluginActions(plugin).filter(({ id }) => views.some((view) => view.id === id)),
      ];
    }),
  ];
}

/** Whether two keys are the same on any platform. */
function keysOverlap(first: string, second: string) {
  return ['darwin', 'win32'].some((platform) => shortcutConfigsOverlap(first, second, platform));
}

/** Whether two actions can't have the same keys. One in a popup and one in the main window can: only one of them has the focus. */
export function canClash(first: ElectronActionDefinition, second: ElectronActionDefinition) {
  return Boolean(first.global || second.global) || first.inPopup === second.inPopup;
}

/** Leaves each key to the first action that has it by default, so no action shows keys that run another. */
function withoutTakenKeys(actions: ElectronActionDefinition[]) {
  const taken: { action: ElectronActionDefinition; key: string }[] = [];
  return actions.map((action) => {
    const keys = action.defaultKeybinding?.split(',').filter((key) => (
      !taken.some((other) => canClash(other.action, action) && keysOverlap(other.key, key))
    )) ?? [];
    taken.push(...keys.map((key) => ({ action, key })));
    return { ...action, defaultKeybinding: keys.join(',') || undefined };
  });
}

/** Every command: HackDesk's own, then the plugins'. */
function listActions(plugins: PluginManifest[]) {
  const actions = withoutTakenKeys([...APP_ACTIONS, ...plugins.flatMap(getPluginActions)]);
  return {
    actions: actions.filter(({ inPopup }) => !inPopup),
    withShortcut: actions,
    byId: new Map<string, ElectronActionDefinition>(actions.map((action) => [action.id, action])),
    viewIds: new Set(plugins.flatMap(({ contributes }) => contributes.views.map(({ id }) => id))),
    popupIds: new Set(plugins.flatMap(({ contributes }) => contributes.popups.map(({ id }) => id))),
    defaultKeys: Object.fromEntries(actions.flatMap(({ id, defaultKeybinding }) => (defaultKeybinding ? [[id, defaultKeybinding]] : []))),
  };
}

let current = listActions(BUILT_IN_MANIFESTS);

/** Every command there is now. The same list until plugins come or go. */
export function getElectronActions(): readonly ElectronActionDefinition[] {
  return current.actions;
}

/** The same, and those that only a popup runs, for the list of shortcuts. */
export function getActionsWithShortcut(): readonly ElectronActionDefinition[] {
  return current.withShortcut;
}

/**
 * Sets which plugins there are. The commands of a built-in one stay without it, since HackDesk's menus name
 * them and running one says what is wrong, unless it is one that the user can turn off.
 */
export function setPluginsWithActions(manifests: PluginManifest[]) {
  const given = new Set(manifests.map(({ id }) => id));
  const builtIn = new Set(BUILT_IN_MANIFESTS.map(({ id }) => id));
  current = listActions([
    ...BUILT_IN_MANIFESTS.filter(({ id }) => given.has(id) || !canBeOff(id)),
    ...manifests.filter(({ id }) => !builtIn.has(id)),
  ]);
}

export function isPluginCommand(actionId: ElectronActionId): actionId is PluginCommandId {
  return actionId.includes('.');
}

/** Whether an action shows the note in a plugin's view. */
export function isPluginView(actionId: ElectronActionId): actionId is PluginCommandId {
  return current.viewIds.has(actionId);
}

/** Whether an action opens a plugin's popup. */
export function isPluginPopup(actionId: ElectronActionId): actionId is PluginCommandId {
  return current.popupIds.has(actionId);
}

export function getElectronAction(actionId: ElectronActionId) {
  const action = current.byId.get(actionId);

  if (!action) {
    throw new Error(`Unknown Electron action: ${actionId}`);
  }

  return action;
}

export function getElectronActionLabel(actionId: ElectronActionId) {
  return getElectronAction(actionId).label;
}

export function isElectronAction(id: string): id is ElectronActionId {
  return current.byId.has(id) && !current.byId.get(id)?.inPopup;
}

/** Saved shortcuts of actions that exist and could not share keys with this one. Others (a removed plugin's) are ignored. */
function getClashingShortcuts(actionId: ElectronActionId, shortcuts: ShortcutOverrides) {
  const action = current.byId.get(actionId);
  return Object.fromEntries(Object.entries(shortcuts).filter(([id]) => {
    const other = current.byId.get(id);
    return other && (!action || canClash(action, other));
  }));
}

/** Why an action can't have a shortcut that others may have, or null. */
export function getShortcutProblem(actionId: ElectronActionId, config: string) {
  const { global, inPopup } = getElectronAction(actionId);
  return global || inPopup ? getPopupShortcutProblem(config, { global }) : null;
}

export function resolveWorkbenchShortcut(actionId: ElectronActionId, shortcuts: ShortcutOverrides | undefined, characterShortcutsEnabled = true) {
  if (!characterShortcutsEnabled && getElectronAction(actionId).keyboardContext === 'character' && shortcuts?.[actionId] === undefined) return 'none';
  const saved = shortcuts?.[actionId];
  // Someone may have written one into the settings file that would take typing from every app.
  const isUsable = saved === undefined || !current.byId.has(actionId) || getShortcutProblem(actionId, saved) === null;
  const resolved = isUsable ? resolveActionShortcut(actionId, current.defaultKeys, shortcuts) : current.defaultKeys[actionId];
  // A default added after someone saved the same keys for another action yields to their choice.
  if (resolved && shortcuts && saved === undefined
    && ['darwin', 'win32'].some(platform => getShortcutConflicts(actionId, resolved, getClashingShortcuts(actionId, shortcuts), {}, platform).length > 0)) return 'none';
  return resolved;
}

export function getResolvedActionShortcut(
  actionId: ElectronActionId,
  shortcuts: ShortcutOverrides | undefined,
  platform: string,
  characterShortcutsEnabled = true,
) {
  const resolved = resolveWorkbenchShortcut(actionId, shortcuts, characterShortcutsEnabled);
  if (resolved === 'none') {
    return undefined;
  }

  return displayShortcutConfig(
    resolved,
    platform,
  ) || undefined;
}

export function getActionDisabledReason(action: ElectronActionDefinition, context: ElectronActionContext) {
  return action.getDisabledReason?.(context) ?? null;
}

export function getActionLabel(action: ElectronActionDefinition, context: ElectronActionContext) {
  return action.getLabel?.(context) ?? action.label;
}

export function isElectronActionEnabled(action: ElectronActionDefinition, context: ElectronActionContext) {
  return !getActionDisabledReason(action, context) && (action.when?.(context) ?? true);
}
