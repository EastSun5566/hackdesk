import {
  AppWindow,
  ArrowBigLeftDash,
  ArrowBigRightDash,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  BookOpen,
  BookX,
  ClipboardCopy,
  Columns2,
  Copy,
  DatabaseZap,
  Equal,
  FileArchive,
  FileText,
  Focus,
  FolderInput,
  FolderOpen,
  FolderPen,
  FolderPlus,
  FolderSearch,
  FolderTree,
  History,
  ImagePlus,
  Keyboard,
  Laptop,
  LayoutTemplate,
  Link,
  LogIn,
  LogOut,
  Maximize2,
  MessagesSquare,
  Mic,
  Moon,
  Palette,
  PanelLeft,
  PanelLeftDashed,
  PanelLeftOpen,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  PencilLine,
  Presentation,
  RefreshCcw,
  Rows2,
  Save,
  Search,
  Settings2,
  Share2,
  SlidersHorizontal,
  Sparkles,
  StepBack,
  StepForward,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';

import type { AppCommand } from '@/core/plugin-api-proposed';
import {
  getActionDisabledReason,
  getActionLabel,
  getElectronActions,
  getResolvedActionShortcut,
  isPluginCommand,
  type ElectronActionContext,
  type ElectronActionDefinition,
} from '@/lib/electron-actions';
import type { ElectronActionId, PluginCommandId } from '@/lib/electron-api';
import type { ShortcutOverrides } from '@/lib/keyboard-shortcuts';
import type { ThemeMode, ThemePreset, ThemePresetId } from '@/lib/themes';

import { PluginIcon } from './PluginIcon';
import { SETTINGS_TABS, type SettingsTab } from './SettingsDialogConfig';

const ACTION_ICONS: Record<Exclude<ElectronActionId, PluginCommandId>, ReactNode> = {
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

function getActionIcon({ id, icon }: ElectronActionDefinition) {
  if (!isPluginCommand(id)) return ACTION_ICONS[id];
  return <PluginIcon name={icon} />;
}

/** The app's and the plugins' actions as they are now: their names, keys, and why one can't run. */
export function getActionCommands(context: ElectronActionContext, { shortcuts, platform, characterShortcutsEnabled }: {
  shortcuts?: ShortcutOverrides;
  platform: string;
  characterShortcutsEnabled: boolean;
}): AppCommand[] {
  return getElectronActions().map((action) => {
    const title = getActionLabel(action, context);
    return {
      id: action.id,
      title,
      otherTitle: action.label === title ? undefined : action.label,
      description: action.description,
      keywords: action.keywords,
      category: action.category,
      icon: getActionIcon(action),
      shortcut: getResolvedActionShortcut(action.id, shortcuts, platform, characterShortcutsEnabled),
      disabledReason: getActionDisabledReason(action, context) ?? undefined,
    };
  });
}

/** A command that isn't an action: it has no shortcut, so Settings doesn't list it. */
export type ChoiceCommand = AppCommand & { run: () => void };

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

/** Commands that choose something: a theme, a Settings page, or whether HackMD is connected. */
export function getChoiceCommands({
  hasHackmdApiToken, themeMode, themePresetId, themePresets,
  connectHackmd, disconnectHackmd, openSettings, selectThemeMode, selectThemePreset,
}: {
  hasHackmdApiToken: boolean;
  themeMode: ThemeMode;
  themePresetId: ThemePresetId;
  themePresets: ThemePreset[];
  connectHackmd: () => void;
  disconnectHackmd: () => void;
  openSettings: (tab: SettingsTab) => void;
  selectThemeMode: (mode: ThemeMode) => void;
  selectThemePreset: (presetId: ThemePresetId) => void;
}): ChoiceCommand[] {
  return [
    hasHackmdApiToken ? {
      id: 'disconnect-hackmd',
      title: 'Disconnect HackMD',
      description: 'Remove the HackMD API token stored by HackDesk.',
      keywords: ['disconnect', 'logout', 'token', 'hackmd', 'api', 'account'],
      category: 'account',
      icon: <LogOut className="h-4 w-4" />,
      run: disconnectHackmd,
    } : {
      id: 'connect-hackmd',
      title: 'Connect HackMD',
      description: 'Add an API token to load your notes and teams.',
      keywords: ['connect', 'token', 'hackmd', 'api', 'login', 'account'],
      category: 'account',
      icon: <LogIn className="h-4 w-4" />,
      run: connectHackmd,
    },
    ...SETTINGS_TABS.map((tab) => ({
      id: `open-settings.${tab.id}`,
      title: `Open Settings: ${tab.label}`,
      description: `Open the ${tab.label} page of Settings.`,
      keywords: ['settings', 'preferences', 'options', tab.id],
      category: 'settings',
      icon: tab.icon,
      run: () => openSettings(tab.id),
    })),
    ...THEME_MODE_COMMANDS.map(({ mode, label, description, keywords, icon }) => ({
      id: `use-theme-mode.${mode}`,
      title: label,
      description,
      keywords,
      category: 'appearance',
      icon,
      current: mode === themeMode ? 'Current appearance' : undefined,
      run: () => selectThemeMode(mode),
    })),
    ...themePresets.map((preset) => ({
      id: `use-theme.${preset.id}`,
      title: `Use Theme: ${preset.name}`,
      description: preset.description,
      keywords: ['theme', 'appearance', 'palette', preset.id],
      category: 'theme',
      icon: <Palette className="h-4 w-4" />,
      current: preset.id === themePresetId ? 'Current theme' : undefined,
      run: () => selectThemePreset(preset.id),
    })),
  ];
}
