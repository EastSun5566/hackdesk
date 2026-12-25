import type { PickItem, PickOptions } from '@/core/plugin-api';
import type { AppIconId } from '@/lib/app-icons';
import type { NoteSummary } from '@/lib/electron-api';
import type {
  AppearanceSettings,
  EditorSettings,
  OnboardingSettings,
  ShortcutSettings,
  KeyboardNavigationSettings,
  QuickCaptureSettings,
  WorkspaceNavigationSettings,
} from '@/lib/settings';

export type WorkspaceScope =
  /** workspaceId is set while the folder is open as part of a named set: the set owns the tabs. */
  | { type: 'local'; label: string; vaultId?: string; workspaceId?: string }
  | { type: 'personal'; label: string }
  | { type: 'team'; label: string; teamPath: string }
  /** The notes a plugin provides, by the scheme of their URIs. */
  | { type: 'plugin'; label: string; provider: string };

/** What the folder picker acts on: the note or folder being moved, or New Note's title while its location is chosen. */
export type FolderPickerTarget =
  | { type: 'note'; note: NoteSummary }
  | { type: 'folder'; id: string }
  | { type: 'create'; title: string };

/** What a plugin asked with `hd.ui.pick`. */
export type PickRequest = {
  /** Different for each request. */
  id: number;
  title: string;
  label: string;
  empty: string;
  items: (query: string) => PickItem[];
  pick: (item: PickItem) => void;
  /** What Escape does, when that isn't only closing the list. */
  back?: PickOptions<PickItem>['back'];
  /** Whether an item was picked, or Escape goes back; the list closes, or another takes its place, right after. */
  picked: boolean;
};

/** The list the window shows to pick from. */
export type PickerState = { search: string } & (
  /** `openedFrom` commands: Escape steps back to the command palette instead of closing. */
  | { mode: 'quick-open'; openedFrom?: 'commands'; target?: undefined }
  /** Lists folders: to move the selected note or `target` to, or for a new note. */
  | { mode: 'move-note' | 'move-folder' | 'choose-note-folder'; target?: FolderPickerTarget }
  | { mode: 'plugin'; request: PickRequest; target?: undefined }
);

export type CreateNoteDialogState = {
  open: boolean;
  title: string;
};

export type CreateFolderDialogState = {
  open: boolean;
  name: string;
  description: string;
  icon: string;
  color: string;
};

export type RenameFolderDialogState = {
  open: boolean;
  folderId: string | null;
  name: string;
  description: string;
  icon: string;
  color: string;
};

export type SettingsFormInput = {
  title: string;
  hackmdApiToken?: string;
  hackmdAccountLabel?: string;
  hackmdAddAccount?: boolean;
  hackmdActiveAccountId?: string;
  hackmdRemoveAccountId?: string;
  appearance?: AppearanceSettings;
  editor?: EditorSettings;
  shortcuts?: ShortcutSettings;
  keyboardNavigation?: KeyboardNavigationSettings;
  onboarding?: OnboardingSettings;
  workspaceNavigation?: WorkspaceNavigationSettings;
  /** Only the settings given change; Keep open and the pin shortcut save from different tabs. */
  quickCapture?: Partial<QuickCaptureSettings>;
  appIcon?: AppIconId;
};
