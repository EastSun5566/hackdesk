import type { SaveRequest, SaveResult } from '@/core/documents/save-notes';
import type { UnsavedNotesMessage, UnsavedNotesRequest } from '@/core/documents/unsaved-notes';
import type { PluginPermission } from '@/core/plugin-manifest';

import type { AgentBridgeInfo, AgentProposalDecision, AgentProposalInput, AgentRequestAck } from './agent-bridge';
import type {
  ChooseLocalVaultResult,
  LocalDirectoryBrowseResult,
  LocalDocument,
  LocalVaultActivateResult,
  LocalVaultAttachmentMutationResult,
  LocalVaultChangeEvent,
  LocalVaultChoosePathInput,
  LocalVaultFolderMeasure,
  LocalVaultCreateDirectoryInput,
  LocalVaultCreateDirectoryResult,
  LocalVaultCreateFolderInput,
  LocalVaultFolderTargetInput,
  LocalVaultForgetResult,
  LocalVaultVaultIdInput,
  LocalVaultCreateNoteInput,
  LocalVaultDocumentMutationResult,
  LocalVaultFolderMutationResult,
  LocalVaultImportAttachmentInput,
  LocalVaultMoveFolderInput,
  LocalVaultMoveNoteInput,
  LocalVaultRenameFolderInput,
  LocalVaultRenameNoteInput,
  LocalVaultRevealFolderInput,
  LocalVaultRevealNoteInput,
  LocalVaultSnapshot,
  LocalVaultTrashFolderInput,
  LocalVaultTrashNoteInput,
  LocalVaultWriteInput,
  LocalWorkspaceMutation,
  LocalWorkspaceMutationResult,
} from './local-vault';
import type { AiProviderId, AiProviderStatus, AiTurnInput, AskNotesInput } from './ai';
import type { DictationEvent, DictationInstallInput, DictationStartInput, DictationStatus } from './dictation';
import type {
  NoteBacklinksInput,
  NoteBacklinksResponse,
  NoteIndexStatus,
  NoteLinkTarget,
  NotePassagesInput,
  NotePassagesResponse,
  NoteSearchInput,
  NoteSearchResponse,
  ResolveNoteLinkInput,
} from './note-index';
import type { AppSettings } from './settings';
import type { PluginData, PluginDataChange, PluginDataUpdate, PluginDataUpdateResult, PluginLogEntry, PluginQuestion, RunningPlugins, UserPlugins } from './user-plugins';
import type { WindowTranslucency } from './window-translucency';

export type RuntimeEnvironment = 'electron' | 'web';
export type HackmdRequestOptions = { requestId: string };

export type ElectronSafeSettings = Pick<AppSettings, 'title' | 'appearance' | 'editor' | 'workspaceNavigation'> & {
  hasHackmdApiToken: boolean;
  hackmdAccounts: {
    accounts: HackmdAccountSummary[];
    activeAccountId: string | null;
  };
  hackmdTokenStorageError?: string | null;
  hasAppearanceSettings?: boolean;
  hackmdCliConfig: HackmdCliConfigStatus;
  hasLocalVault: boolean;
  localVault: AppSettings['localVault'];
  onboarding: AppSettings['onboarding'];
  shortcuts?: AppSettings['shortcuts'];
  keyboardNavigation?: AppSettings['keyboardNavigation'];
  ai?: AppSettings['ai'];
  dictation?: AppSettings['dictation'];
  offline?: AppSettings['offline'];
  agentBridge?: AppSettings['agentBridge'];
  quickCapture?: AppSettings['quickCapture'];
  startup?: AppSettings['startup'];
  appIcon?: AppSettings['appIcon'];
  shouldShowHackmdOnboarding: boolean;
};

export type ElectronSettingsUpdate = Partial<Pick<AppSettings, 'title' | 'appearance' | 'editor' | 'shortcuts' | 'onboarding' | 'workspaceNavigation' | 'keyboardNavigation' | 'ai' | 'dictation' | 'offline' | 'agentBridge' | 'startup' | 'appIcon'>> & {
  /** Each Quick Hack setting saves on its own; the ones left out keep their saved values. */
  quickCapture?: Partial<AppSettings['quickCapture']>;
  hackmdApiToken?: string;
  /** Labels a newly connected account; also renames the active one when replacing its token. */
  hackmdAccountLabel?: string;
  /** Connects the token as a new account instead of replacing the active one. */
  hackmdAddAccount?: boolean;
  /** Switches the active account; unknown ids keep the current one. */
  hackmdActiveAccountId?: string;
  /** Forgets one account and its token. */
  hackmdRemoveAccountId?: string;
};

export type HackmdAccountSummary = {
  id: string;
  label: string;
  hasToken: boolean;
};

export type HackmdCliConfigStatus = {
  hasAccessToken: boolean;
  hasCustomEndpoint: boolean;
};

export type ImportHackmdCliTokenResult = {
  settings: ElectronSafeSettings;
  user: UserSummary;
};

export type RepositoryValue<T> =
  | { source: 'cached'; data: T }
  | { source: 'remote'; data: T }
  | { source: 'error'; error: string; data?: T };

export type FolderPathSummary = {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  parentId: string | null;
  clientId: string | null;
};

export type FolderSummary = FolderPathSummary & {
  description: string | null;
  createdAtMillis: number | null;
  updatedAtMillis: number | null;
};

export type FolderOrder = Record<string, string[]>;

export type SimpleUserProfile = {
  name: string;
  username: string;
  photo: string | null;
  biography: string | null;
};

export type TeamSummary = {
  id: string;
  ownerId: string | null;
  name: string;
  logo: string | null;
  path: string;
  description: string | null;
  visibility: 'public' | 'private';
  createdAtMillis: number | null;
  upgraded: boolean;
};

export type UserSummary = {
  id: string;
  email: string | null;
  name: string;
  username: string;
  photo: string | null;
  upgraded: boolean;
  teams: TeamSummary[];
};

export type NotePermissionRole = 'owner' | 'signed_in' | 'guest';
export type NotePublishType = 'edit' | 'view' | 'slide' | 'book';
export type CommentPermissionType = 'disabled' | 'forbidden' | 'owners' | 'signed_in_users' | 'everyone';
export type SuggestEditPermissionType = 'disabled' | 'forbidden' | 'owners' | 'signed_in_users';
export type NoteFeaturePermissions = Record<string, unknown>;

export type NoteSummary = {
  id: string;
  title: string;
  description: string;
  tags: string[];
  updatedAtMillis: number | null;
  createdAtMillis: number | null;
  publishedAtMillis: number | null;
  tagsUpdatedAtMillis: number | null;
  titleUpdatedAtMillis: number | null;
  content: string | null;
  publishLink: string;
  shortId: string;
  permalink: string | null;
  teamPath: string | null;
  userPath: string | null;
  publishType: NotePublishType;
  readPermission: NotePermissionRole;
  writePermission: NotePermissionRole;
  lastChangeUser: SimpleUserProfile | null;
  folderPaths: FolderPathSummary[];
};

export type DocumentSummary = NoteSummary & {
  content: string;
  /** HackMD ETag of this content, for conditional reads. Absent for local notes and new notes. */
  etag?: string | null;
};

/** A saved HackMD version of a note. `user` versions were named by someone; `system` ones were saved automatically. */
export type NoteVersionSummary = {
  id: string;
  name: string;
  nameSource: 'user' | 'system';
  description: string | null;
  createdAtMillis: number | null;
  createdBy: { userId: string; displayName: string; photo: string | null } | null;
  contentAvailable: boolean;
};

export type NoteVersionDetail = NoteVersionSummary & {
  content: string | null;
};

export type NoteVersionPage = {
  versions: NoteVersionSummary[];
  page: number;
  totalPages: number;
  total: number;
};

/** The live note, or a saved version. */
export type NoteVersionRef = 'note_content' | `version:${string}`;

export type CreateNoteVersionInput = {
  name: string;
  description?: string;
  /** What to name: the live note (default) or an existing auto-saved version. */
  base?: NoteVersionRef;
};

/** New metadata for an already named version. An empty description removes it. */
export type UpdateNoteVersionInput = {
  name: string;
  description: string;
};

/**
 * HackMD answers 409 when there is nothing new to name, so those cases come
 * back as results the UI can explain instead of as errors.
 */
export type CreateNoteVersionResult =
  | { status: 'created'; version: NoteVersionSummary }
  | { status: 'no_content_change'; latestVersionId: string | null }
  | { status: 'version_already_named'; latestVersionId: string | null };

export type NoteCommentActor = {
  kind: 'user' | 'guest' | 'team' | 'deleted_user';
  displayName: string | null;
};

/** A span of the note's saved content, counted in characters. */
export type NoteCommentAnchor = { offset: number; length: number };

/** A HackMD comment or reply. Comments are plain text. */
export type NoteComment = {
  id: string;
  threadId: string;
  actor: NoteCommentActor;
  body: string;
  /** `hidden` with a reason such as `spam`, or `resolved` for a resolved thread. */
  status: 'open' | 'hidden';
  statusReason: string | null;
  isThreadHead: boolean;
  /** The whole thread's state. Only thread heads carry it. */
  threadStatus: 'open' | 'hidden' | null;
  threadStatusReason: string | null;
  anchor: NoteCommentAnchor | null;
  currentAnchor: NoteCommentAnchor | null;
  excerpt: string | null;
  createdAtMillis: number | null;
  updatedAtMillis: number | null;
};

export type NoteCommentPage = {
  comments: NoteComment[];
  page: number;
  hasNext: boolean;
};

export type NoteCommentsQuery = { page?: number };

/** HackMD answers 409 when the thread already has the requested state. */
export type NoteCommentResolutionResult = { status: 'updated' } | { status: 'conflict' };

/** A personal note in the HackMD trash. HackMD does not return its content. */
export type TrashedNoteSummary = {
  id: string;
  title: string;
  tags: string[];
  deletedAtMillis: number | null;
  /** When HackMD will delete the note for good, if it has scheduled that. */
  permanentDeleteAtMillis: number | null;
};

export type RestoreTrashFailureReason = 'NOT_FOUND' | 'PERMISSION_DENIED' | 'INTERNAL_ERROR' | 'UNKNOWN';

/** One outcome per requested note id. A batch restore can partly succeed. */
/** A change made here to what a HackMD workspace holds. */
export type HackmdChange = {
  /** A team's path, or null for My Workspace. */
  workspace: string | null;
  /** The note as it is now, when it was made, renamed or moved. */
  note?: DocumentSummary;
  /** What has to be read again. */
  lists?: ('notes' | 'folders' | 'trash')[];
  noteIds?: string[];
};

export type RestoreTrashResult = Record<string, { status: 'success' } | { status: 'failure'; reason: RestoreTrashFailureReason }>;

export type NoteVersionsQuery = {
  namedOnly?: boolean;
  page?: number;
  limit?: number;
};

export type CreateNoteInput = {
  title?: string;
  description?: string;
  tags?: string[];
  content?: string;
  readPermission?: NotePermissionRole;
  writePermission?: NotePermissionRole;
  commentPermission?: CommentPermissionType;
  suggestEditPermission?: SuggestEditPermissionType;
  noteFeatures?: NoteFeaturePermissions;
  permalink?: string;
  parentFolderId?: string;
  origin?: string;
};

export type UpdateNoteInput = {
  title?: string;
  content?: string;
  description?: string;
  tags?: string[];
  readPermission?: NotePermissionRole;
  writePermission?: NotePermissionRole;
  permalink?: string;
  parentFolderId?: string | null;
};

export type UploadNoteImageInput = {
  fileName: string;
  mimeType: string;
  bytes: ArrayBuffer;
};

export type UploadNoteImageResult = {
  link: string;
};

export type OpenHackmdEditorInput = Pick<
  NoteSummary,
  'publishType' | 'shortId' | 'userPath' | 'teamPath' | 'permalink' | 'publishLink'
>;

export type ConfirmDialogOptions = {
  title?: string;
  message: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

export type ConfirmDialogResult = {
  confirmed: boolean;
};

export type CheckForUpdatesResult =
  | { status: 'upToDate' }
  | { status: 'declined'; version: string }
  | { status: 'installed'; version: string; restart_required: boolean };

export type AppFileFilter = {
  name: string;
  extensions: string[];
};

export type SaveTextFileInput = {
  defaultFileName: string;
  content: string;
  filters?: AppFileFilter[];
};

export type OpenTextFileInput = {
  filters?: AppFileFilter[];
};

export type OpenTextFileResult = {
  filePath: string;
  fileName: string;
  content: string;
};

export type FatalRendererError = {
  message: string;
  stack?: string;
  componentStack?: string;
  url: string;
  userAgent: string;
  platform: string;
};

export type CreateFolderInput = {
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  parentFolderId?: string;
};

export type UpdateFolderInput = {
  name?: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  parentFolderId?: string | null;
};

/** A command or view a plugin declares in its `plugin.json`, such as `hackdesk.export.markdown`. HackDesk's own have no dot. */
export type PluginCommandId = `${string}.${string}`;

export type ElectronActionId =
  | PluginCommandId
  | 'open-quick-open'
  | 'open-settings'
  | 'toggle-theme'
  | 'set-editor-mode-standard'
  | 'set-editor-mode-vim'
  | 'set-editor-mode-helix'
  | 'set-editor-mode-emacs'
  | 'set-editor-mode-kakoune'
  | 'new-tab'
  | 'new-note'
  | 'new-folder'
  | 'rename-folder'
  | 'delete-folder'
  | 'toggle-navigator'
  | 'toggle-hack-mode'
  | 'toggle-inspector'
  | 'toggle-key-hints'
  | 'refresh'
  | 'search-notes'
  | 'show-view-options'
  | 'show-keyboard-shortcuts'
  | 'open-leader-menu'
  | 'focus-next-region'
  | 'split-pane-down'
  | 'toggle-pane-zoom'
  | 'equalize-panes'
  | 'focus-pane-left'
  | 'focus-pane-down'
  | 'focus-pane-up'
  | 'focus-pane-right'
  | 'focus-previous-region'
  | 'scroll-half-page-up'
  | 'scroll-half-page-down'
  | 'navigate-back'
  | 'navigate-forward'
  | 'export-debug-logs'
  | 'go-history'
  | 'show-trash'
  | 'focus-workspace'
  | 'focus-navigator'
  | 'focus-editor'
  | 'focus-inspector'
  | 'save-note'
  | 'find-in-note'
  | 'attach-image'
  | 'ai-assist'
  | 'ask-notes'
  | 'dictate'
  | 'import-markdown-note'
  | 'open-note-web-editor'
  | 'show-note-versions'
  | 'open-as-book'
  | 'present-note'
  | 'rename-note'
  | 'duplicate-note'
  | 'move-note-to-folder'
  | 'reveal-note-in-finder'
  | 'copy-note-link'
  | 'copy-markdown-link'
  | 'copy-note-content'
  | 'note-settings'
  | 'share-note'
  | 'move-tab-left'
  | 'move-tab-right'
  | 'toggle-book-contents'
  | 'close-book'
  | 'change-local-vault'
  | 'reveal-vault-in-finder'
  | 'clear-offline-copies'
  | 'new-note-from-template'
  | 'new-window'
  | 'save-as-template'
  | 'previous-chapter'
  | 'next-chapter'
  | 'delete-note'
  | 'close-tab'
  | 'close-other-tabs'
  | 'close-tabs-to-right'
  | 'reopen-last-closed-tab'
  | 'split-pane-right'
  | 'move-tab-to-other-pane'
  | 'focus-next-tab'
  | 'focus-previous-tab'
  | 'focus-next-pane'
  | 'focus-previous-pane';

export type HackDeskCommandPaletteCommand =
  /** `fromShortcut` marks an app-menu accelerator, which runs an unavailable action quietly like any shortcut. */
  | { type: ElectronActionId; fromShortcut?: boolean }
  | {
    type: 'quick-capture:create-draft';
    content: string;
    requestId: string;
    expiresAt: number;
  }
  /** A coding agent asks, through the agent bridge, what the window shows. */
  | { type: 'agent:editor-snapshot'; requestId: string; expiresAt: number }
  /** A coding agent asks, through the agent bridge, for a new draft with its text. */
  | { type: 'agent:create-draft'; content: string; requestId: string; expiresAt: number }
  /** A coding agent proposes new text for an open tab, for the user to accept or discard. */
  | ({ type: 'agent:propose-edit'; requestId: string; expiresAt: number } & AgentProposalInput)
  /** A coding agent has turned on a plugin and wants to know whether it starts. */
  | { type: 'agent:start-plugin'; pluginId: string; requestId: string; expiresAt: number }
  /** A plugin's `main.ts` runs a command that needs the window. */
  | { type: 'agent:run-command'; commandId: string; args: unknown; requestId: string; expiresAt: number }
  /** A plugin's `main.ts` tells the user something, and this window is in front. */
  | { type: 'app:notify'; message: string; description?: string }
  /** The hackdesk command, Finder or another launch asks this window to open a folder or a note. */
  | { type: 'app:open-path'; target: HackDeskOpenTarget };

/** What a folder or Markdown file someone asked HackDesk to open is to it. */
export type HackDeskOpenTarget =
  /**
   * A configured vault, by its settings entry id, and the note to open in it when a file was asked
   * for. `folderId` (and `note.vaultId`) is the folder's own id, the one a window shows it by;
   * absent for a folder HackDesk has not scanned yet. A folder inside a vault opens that vault.
   */
  | { kind: 'vault'; vaultId: string; folderId?: string; note?: { vaultId: string; noteId: string } }
  /**
   * A folder that is not a vault yet, which the user must confirm before HackDesk adds it (adding
   * one writes HackDesk's manifest into it). `notePath` is the asked-for file in it, relative.
   */
  | { kind: 'new-folder'; path: string; notePath?: string };

export type HackDeskCloseRequestSource = 'window-button' | 'app-quit';

export type HackDeskCloseRequest = {
  source: HackDeskCloseRequestSource;
};

export type ThemeSurfaceInput = {
  mode: 'dark' | 'light';
  background: string;
  /** The theme setting itself, so a translucent window's material can follow it ('system' too). */
  source?: 'dark' | 'light' | 'system';
};

export type WindowPresentationState = {
  fullScreen: boolean;
  /** Linux and Windows draw their own maximize button, which shows Restore while this is true. */
  maximized: boolean;
};

/** A button in the window controls Linux and Windows draw in the title bar. */
export type WindowControlAction = 'minimize' | 'toggle-maximize' | 'close';

/** Opens one menu bar entry by index, or the whole menu when `section` is null, at a point in the window. */
export type PopupMenuInput = { section: number | null; x: number; y: number };

/**
 * The Linux applications menu entry: `unavailable` outside an AppImage, `external` when another
 * installer wrote it.
 */
export type DesktopEntryStatus = 'unavailable' | 'missing' | 'installed' | 'external';

/** Whether the system opens HackDesk at login. */
export type LoginItemState = {
  /** False where HackDesk cannot add itself, such as an unpackaged run on macOS. */
  supported: boolean;
  openAtLogin: boolean;
  /** macOS: the user has to allow HackDesk in System Settings → General → Login Items. */
  requiresApproval: boolean;
  /** Linux: an autostart entry the user wrote starts HackDesk; it is theirs to change. */
  managedElsewhere: boolean;
};

export type QuickCaptureShortcutStatus = {
  /** The global hotkey from Settings, such as `control+alt+h`, or `none` when turned off. */
  shortcut: string;
  /** Whether the system accepted it; another app may already own the keys. */
  registered: boolean;
  /**
   * Linux on Wayland, where the desktop's portal holds the hotkey: it may ask before the keys
   * work, and a desktop without the portal (GNOME 46) turns every hotkey down.
   */
  wayland?: boolean;
};

export type QuickCaptureSubmissionAck =
  | { requestId: string; accepted: true }
  | { requestId: string; accepted: false; error: string };

export type QuickCaptureSubmitResult =
  | { accepted: true }
  | { accepted: false; error: string };

/** The Quick Hack popup's runtime state, owned by the main process. */
export type QuickCaptureState = {
  /** Pinned keeps the popup open after a capture. Each opening starts from the Keep open setting. */
  pinned: boolean;
  /** The configured pin shortcut, such as `mod+shift+p`, or `none`. */
  pinShortcut: string;
};

export type HackDeskElectronAPI = {
  getRuntimeEnvironment: () => RuntimeEnvironment;
  platform: string;
  settings: {
    get: () => Promise<ElectronSafeSettings>;
    update: (settings: ElectronSettingsUpdate) => Promise<ElectronSafeSettings>;
    importHackmdCliToken: () => Promise<ImportHackmdCliTokenResult>;
  };
  hackmd: {
    /** Optional for renderer hot reloads against an older preload. */
    cancelRequest?: (requestId: string) => Promise<void>;
    validateToken: (token: string, options?: HackmdRequestOptions) => Promise<UserSummary>;
    getCurrentUser: (options?: HackmdRequestOptions) => Promise<RepositoryValue<UserSummary>>;
    listTeams: (options?: HackmdRequestOptions) => Promise<RepositoryValue<TeamSummary[]>>;
    listNotes: (options?: HackmdRequestOptions) => Promise<RepositoryValue<NoteSummary[]>>;
    listTeamNotes: (teamPath: string, options?: HackmdRequestOptions) => Promise<RepositoryValue<NoteSummary[]>>;
    listHistory: (limit?: number, options?: HackmdRequestOptions) => Promise<RepositoryValue<NoteSummary[]>>;
    listFolders: (options?: HackmdRequestOptions) => Promise<RepositoryValue<FolderSummary[]>>;
    listTeamFolders: (teamPath: string, options?: HackmdRequestOptions) => Promise<RepositoryValue<FolderSummary[]>>;
    getFolder: (folderId: string, options?: HackmdRequestOptions) => Promise<RepositoryValue<FolderSummary>>;
    getTeamFolder: (teamPath: string, folderId: string, options?: HackmdRequestOptions) => Promise<RepositoryValue<FolderSummary>>;
    getFolderOrder: (options?: HackmdRequestOptions) => Promise<RepositoryValue<FolderOrder>>;
    getTeamFolderOrder: (teamPath: string, options?: HackmdRequestOptions) => Promise<RepositoryValue<FolderOrder>>;
    createFolder: (input: CreateFolderInput) => Promise<FolderSummary>;
    createTeamFolder: (teamPath: string, input: CreateFolderInput) => Promise<FolderSummary>;
    updateFolder: (folderId: string, input: UpdateFolderInput) => Promise<FolderSummary>;
    updateTeamFolder: (teamPath: string, folderId: string, input: UpdateFolderInput) => Promise<FolderSummary>;
    deleteFolder: (folderId: string) => Promise<void>;
    deleteTeamFolder: (teamPath: string, folderId: string) => Promise<void>;
    updateFolderOrder: (order: FolderOrder) => Promise<void>;
    updateTeamFolderOrder: (teamPath: string, order: FolderOrder) => Promise<void>;
    getNote: (noteId: string, teamPath?: string | null, options?: HackmdRequestOptions) => Promise<RepositoryValue<DocumentSummary>>;
    /** Resolves null when the note still matches `etag`. */
    getNoteIfChanged: (noteId: string, teamPath: string | null, etag: string, options?: HackmdRequestOptions) => Promise<DocumentSummary | null>;
    /** Finds the note a link names (a short ID, `@owner/permalink` or note URL); one API call. */
    resolveNote?: (ref: string, options?: HackmdRequestOptions) => Promise<{ noteId: string; teamPath: string | null; title: string; shortId: string }>;
    createNote: (input: CreateNoteInput) => Promise<DocumentSummary>;
    createTeamNote: (teamPath: string, input: CreateNoteInput) => Promise<DocumentSummary>;
    updateNote: (noteId: string, input: UpdateNoteInput) => Promise<DocumentSummary>;
    updateTeamNote: (teamPath: string, noteId: string, input: UpdateNoteInput) => Promise<DocumentSummary>;
    deleteNote: (noteId: string) => Promise<void>;
    restoreNote: (noteId: string) => Promise<void>;
    listTrash: (teamPath: string | null, options?: HackmdRequestOptions) => Promise<TrashedNoteSummary[]>;
    restoreNotes: (noteIds: string[], teamPath: string | null) => Promise<RestoreTrashResult>;
    listNoteComments: (noteId: string, query: NoteCommentsQuery, options?: HackmdRequestOptions) => Promise<NoteCommentPage>;
    setNoteCommentResolved: (noteId: string, commentId: string, resolved: boolean) => Promise<NoteCommentResolutionResult>;
    deleteTeamNote: (teamPath: string, noteId: string) => Promise<void>;
    uploadNoteImage: (noteId: string, input: UploadNoteImageInput, options?: HackmdRequestOptions) => Promise<UploadNoteImageResult>;
    listNoteVersions: (noteId: string, query: NoteVersionsQuery, options?: HackmdRequestOptions) => Promise<NoteVersionPage>;
    getNoteVersion: (noteId: string, versionId: string, options?: HackmdRequestOptions) => Promise<NoteVersionDetail>;
    createNoteVersion: (noteId: string, input: CreateNoteVersionInput) => Promise<CreateNoteVersionResult>;
    updateNoteVersion: (noteId: string, versionId: string, input: UpdateNoteVersionInput) => Promise<NoteVersionSummary>;
    compareNoteVersions: (
      noteId: string,
      base: NoteVersionRef,
      target: NoteVersionRef,
      options?: HackmdRequestOptions,
    ) => Promise<{ unifiedDiff: string }>;
    /**
     * Tells of every change made here to what a HackMD workspace holds, in any window. Saved text comes with
     * `unsavedNotes` instead. Optional for renderer hot reloads against an older preload.
     */
    onDidChange?: (callback: (change: HackmdChange) => void) => () => void;
  };
  /** Optional for renderer hot reloads against an older preload. */
  ai?: {
    listProviders: () => Promise<AiProviderStatus[]>;
    refreshProvider: (providerId: AiProviderId) => Promise<AiProviderStatus>;
    /** Resolves with the whole answer; `onDelta` receives it as it streams. */
    runTurn: (input: AiTurnInput, onDelta: (text: string) => void) => Promise<string>;
    /** Answers a question from the given note passages; streams like `runTurn`. */
    askNotes?: (input: AskNotesInput, onDelta: (text: string) => void) => Promise<string>;
    cancelTurn: (requestId: string) => Promise<void>;
    prewarm?: (providerId: AiProviderId) => Promise<void>;
  };
  /** Optional for renderer hot reloads against an older preload. */
  dictation?: {
    status: () => Promise<DictationStatus>;
    /** Resolves true once installed, or false when cancelled; `onEvent` receives progress. */
    install: (input: DictationInstallInput, onEvent: (event: DictationEvent) => void) => Promise<boolean>;
    /** Records until `stop`, then resolves with the transcript; null when cancelled. */
    start: (input: DictationStartInput, onEvent: (event: DictationEvent) => void) => Promise<string | null>;
    stop: (requestId: string) => Promise<void>;
    cancel: (requestId: string) => Promise<void>;
  };
  /** Optional for renderer hot reloads against an older preload. */
  agentBridge?: {
    getInfo: () => Promise<AgentBridgeInfo>;
    /** Writes HackDesk's skill for Claude Code and for Codex and other agents. */
    installSkill: () => Promise<AgentBridgeInfo>;
    removeSkill: () => Promise<AgentBridgeInfo>;
    /** Restarts the bridge with a new token, so agents holding the old one are cut off. */
    resetAccess: () => Promise<AgentBridgeInfo>;
    /** Links ~/.local/bin/hackdesk to HackDesk's command (macOS, Linux). */
    installCommand?: () => Promise<AgentBridgeInfo>;
    removeCommand?: () => Promise<AgentBridgeInfo>;
  };
  /** Optional for renderer hot reloads against an older preload. */
  noteIndex?: {
    /** Searches note text: every note of a Local Vault, or the HackMD notes opened before. */
    search: (input: NoteSearchInput) => Promise<NoteSearchResponse>;
    /** The passages of the scope's notes that best answer a question. */
    findPassages?: (input: NotePassagesInput) => Promise<NotePassagesResponse>;
    status: () => Promise<NoteIndexStatus>;
    /** Forgets the cached HackMD notes; the Local Vault index stays. */
    clear: () => Promise<NoteIndexStatus>;
    /** Finds the note a link points to from local data only; null when nothing here knows it. */
    resolveLink: (input: ResolveNoteLinkInput) => Promise<NoteLinkTarget | null>;
    /** Notes that link to `target`, from the Local Vault and the HackMD notes opened before. */
    backlinks: (input: NoteBacklinksInput) => Promise<NoteBacklinksResponse>;
  };
  localVault: {
    choose: () => Promise<ChooseLocalVaultResult>;
    /** Lists folders for the in-app picker; no path starts at the home folder. */
    browse: (path?: string) => Promise<LocalDirectoryBrowseResult>;
    /** What choosing a folder would read: its Markdown notes, and whether it is huge. Read-only. */
    measure: (input: LocalVaultChoosePathInput) => Promise<LocalVaultFolderMeasure>;
    /** Chooses a vault from the in-app picker once the person has confirmed it. */
    choosePath: (input: LocalVaultChoosePathInput) => Promise<ChooseLocalVaultResult>;
    /** Switches the active vault, returning the new settings and snapshot. */
    activate: (input: LocalVaultVaultIdInput) => Promise<LocalVaultActivateResult>;
    /** Forgets one vault, falling back when it was active. */
    forget: (input: LocalVaultVaultIdInput) => Promise<LocalVaultForgetResult>;
    /** Creates, renames, deletes, activates or re-scopes a named working set of folders. */
    updateWorkspace: (mutation: LocalWorkspaceMutation) => Promise<LocalWorkspaceMutationResult>;
    createDirectory: (input: LocalVaultCreateDirectoryInput) => Promise<LocalVaultCreateDirectoryResult>;
    disconnect: () => Promise<ElectronSafeSettings>;
    getSnapshot: (input?: LocalVaultFolderTargetInput) => Promise<LocalVaultSnapshot | null>;
    /** Scans one known folder without making it the active vault. */
    getVaultSnapshot: (input: LocalVaultVaultIdInput) => Promise<LocalVaultSnapshot>;
    readNote: (noteId: string) => Promise<LocalDocument>;
    createNote: (input: LocalVaultCreateNoteInput) => Promise<LocalVaultDocumentMutationResult>;
    writeNote: (input: LocalVaultWriteInput) => Promise<LocalVaultDocumentMutationResult>;
    renameNote: (input: LocalVaultRenameNoteInput) => Promise<LocalVaultDocumentMutationResult>;
    moveNote: (input: LocalVaultMoveNoteInput) => Promise<LocalVaultDocumentMutationResult>;
    trashNote: (input: LocalVaultTrashNoteInput) => Promise<LocalVaultSnapshot>;
    revealNote: (input: LocalVaultRevealNoteInput) => Promise<void>;
    importAttachment: (input: LocalVaultImportAttachmentInput) => Promise<LocalVaultAttachmentMutationResult>;
    createFolder: (input: LocalVaultCreateFolderInput) => Promise<LocalVaultFolderMutationResult>;
    renameFolder: (input: LocalVaultRenameFolderInput) => Promise<LocalVaultFolderMutationResult>;
    moveFolder: (input: LocalVaultMoveFolderInput) => Promise<LocalVaultSnapshot>;
    trashFolder: (input: LocalVaultTrashFolderInput) => Promise<LocalVaultSnapshot>;
    revealFolder: (input: LocalVaultRevealFolderInput) => Promise<void>;
    revealRoot: (input?: LocalVaultFolderTargetInput) => Promise<void>;
    onDidChange: (callback: (event: LocalVaultChangeEvent) => void) => () => void;
  };
  shell: {
    openExternal: (url: string) => Promise<void>;
    openHackmdEditor: (note: OpenHackmdEditorInput) => Promise<void>;
  };
  /** The plugins in `~/.hackdesk/plugins`. Optional for renderer hot reloads against an older preload. */
  plugins?: {
    /** What this window should run. */
    open: () => Promise<RunningPlugins>;
    /** This window has run long enough to say that its plugins have started. */
    confirmStarted: () => Promise<void>;
    list: () => Promise<UserPlugins>;
    /** `accepted` is what the user allowed the plugin, when HackDesk had to ask. */
    turnOn: (id: string, accepted?: PluginPermission[]) => Promise<UserPlugins>;
    turnOff: (id: string) => Promise<UserPlugins>;
    reload: (id: string, accepted?: PluginPermission[]) => Promise<UserPlugins>;
    /** Runs the version from before the last change. The plugin's files stay as they are. */
    goBack?: (id: string) => Promise<UserPlugins>;
    /** Moves the plugin's folder to the Trash. */
    remove: (id: string) => Promise<UserPlugins>;
    /** Ends safe mode. */
    start: () => Promise<UserPlugins>;
    openFolder: () => Promise<void>;
    onDidChange: (callback: (running: RunningPlugins) => void) => () => void;
    /** What the user should answer for a coding agent, or null. */
    getQuestion?: () => Promise<PluginQuestion | null>;
    onDidAsk?: (callback: (question: PluginQuestion | null) => void) => () => void;
    answer?: (key: string, allowed: boolean) => Promise<void>;
    log?: (entry: PluginLogEntry) => Promise<void>;
    /** Runs a command of a plugin in its `main.ts`. */
    runInBackground?: (commandId: string, args: unknown) => Promise<unknown>;
    /** What is kept for each plugin: its settings and what it stored. */
    readData?: () => Promise<Record<string, PluginData>>;
    setData?: (update: PluginDataUpdate) => Promise<PluginDataUpdateResult>;
    onDidChangeData?: (callback: (change: PluginDataChange) => void) => () => void;
  };
  /** The notes with unsaved text, which the windows share. Optional for renderer hot reloads against an older preload. */
  unsavedNotes?: {
    send: (request: UnsavedNotesRequest) => Promise<void>;
    /** Saves a note's unsaved text where the note is kept. Every window hears of it through `onMessage`. */
    save: (request: SaveRequest) => Promise<SaveResult>;
    /** Writes them all to disk now. Gives false when one could not be written. */
    flush: () => Promise<boolean>;
    onMessage: (callback: (message: UnsavedNotesMessage) => void) => () => void;
  };
  app: {
    confirm: (options: ConfirmDialogOptions) => Promise<ConfirmDialogResult>;
    exportDebugLogs: () => Promise<string>;
    recordFatalRendererError: (error: FatalRendererError) => Promise<void>;
    writeClipboardText?: (text: string) => Promise<void>;
    /**
     * Tells the user something with a notification of the system. Resolves to false when a window of HackDesk
     * is in front, or the system can't show one: the window then shows it itself.
     */
    notify?: (input: { title: string; body?: string }) => Promise<boolean>;
    saveTextFile: (input: SaveTextFileInput) => Promise<string | null>;
    openTextFile: (input: OpenTextFileInput) => Promise<OpenTextFileResult | null>;
    onCommand: (callback: (command: HackDeskCommandPaletteCommand) => void) => () => void;
    onCloseRequest: (callback: (request: HackDeskCloseRequest) => void) => () => void;
    confirmClose: () => Promise<void>;
    cancelClose: () => Promise<void>;
    /** The window is asking the user about unsaved changes, so the close request is not stuck. */
    holdClose?: () => Promise<void>;
    checkForUpdates: () => Promise<CheckForUpdatesResult>;
    /** Optional for renderer hot reloads against an older preload. */
    newWindow?: (input?: NewWindowInput) => Promise<void>;
    setThemeSurface?: (input: ThemeSurfaceInput) => Promise<void>;
    setWindowTranslucency?: (level: WindowTranslucency) => Promise<void>;
    setMenuShortcutsIgnored?: (ignore: boolean) => Promise<void>;
    getWindowPresentationState?: () => Promise<WindowPresentationState>;
    onWindowPresentationStateChange?: (callback: (state: WindowPresentationState) => void) => () => void;
    /** Linux and Windows: the title bar's own window controls and menu. */
    controlWindow?: (action: WindowControlAction) => Promise<void>;
    /** The menu bar's top-level labels, in order. */
    getMenuBar?: () => Promise<string[]>;
    /** Resolves when the menu closes; false when there was nothing to open. */
    popupMenu?: (input: PopupMenuInput) => Promise<boolean>;
    getQuickCaptureShortcutStatus?: () => Promise<QuickCaptureShortcutStatus>;
    /** Linux AppImage: whether HackDesk is in the applications menu. */
    getDesktopEntryStatus?: () => Promise<DesktopEntryStatus>;
    setDesktopEntryInstalled?: (installed: boolean) => Promise<DesktopEntryStatus>;
    /** Whether a tray icon can bring HackDesk back; false on a Linux panel without a tray. */
    getTrayAvailable?: () => Promise<boolean>;
    /** Whether the system opens HackDesk at login, read from the system each time. */
    getLoginItem?: () => Promise<LoginItemState>;
    setLoginItem?: (openAtLogin: boolean) => Promise<LoginItemState>;
    submitQuickCapture?: (content: string) => Promise<QuickCaptureSubmitResult>;
    hideQuickCapture?: () => Promise<void>;
    resolveQuickCaptureSubmission?: (ack: QuickCaptureSubmissionAck) => Promise<void>;
    resolveAgentRequest?: (ack: AgentRequestAck) => Promise<void>;
    /** Reports what the user did with an agent's proposal. */
    reportAgentProposal?: (decision: AgentProposalDecision) => Promise<void>;
    openPresentation?: (deck: PresentationDeck) => Promise<void>;
  };
};

/** A note to present as slides: the editor's text, including unsaved changes. */
export type PresentationDeck = {
  title: string;
  content: string;
};

/** The deck being presented, and whether its window is in full screen as the slides start. */
export type PresentedDeck = PresentationDeck & { fullScreen: boolean };

/** A workspace a new window boots into. A local scope may name a vault or a named workspace to activate; without either it means the active vault. */
export type NewWindowWorkspaceScope = {
  type: 'local' | 'personal' | 'team';
  label: string;
  teamPath?: string;
  vaultId?: string;
  workspaceId?: string;
};

export type NewWindowInput = {
  workspace?: NewWindowWorkspaceScope;
};

export type HackDeskPresentationAPI = {
  getDeck: () => Promise<PresentedDeck | null>;
  close: () => Promise<void>;
  /** Puts the slides in or out of full screen; resolves to whether they are now full screen. */
  toggleFullScreen: () => Promise<boolean>;
  /** Called when the slides enter or leave full screen, by the button, F, Escape or the window's own control. */
  onFullScreenChange: (listener: (fullScreen: boolean) => void) => () => void;
};

export type HackDeskQuickCaptureAPI = {
  submit: (content: string) => Promise<QuickCaptureSubmitResult>;
  hide: () => Promise<void>;
  getState: () => Promise<QuickCaptureState>;
  setPinned: (pinned: boolean) => Promise<QuickCaptureState>;
  onStateChange: (listener: (state: QuickCaptureState) => void) => () => void;
};

export function getRuntimeEnvironment(): RuntimeEnvironment {
  if (typeof window !== 'undefined' && (window.hackdeskAPI || window.hackdeskQuickCaptureAPI || window.hackdeskPresentationAPI)) {
    return 'electron';
  }

  return 'web';
}

/**
 * Settings as the renderer may rely on them. A main process from an older build (a renderer reload
 * in development, or a test serving its own settings) can send a local-vault section without its
 * lists; this fills them in once, where settings enter the renderer, so `ElectronSafeSettings`
 * holds true for every reader after it. Complete settings come back as the same object.
 */
export function normalizeSafeSettings(settings: ElectronSafeSettings): ElectronSafeSettings {
  const localVault = settings.localVault as Partial<ElectronSafeSettings['localVault']> | undefined;
  if (
    Array.isArray(localVault?.vaults) && Array.isArray(localVault.workspaces)
    && localVault.activeVaultId !== undefined && localVault.activeWorkspaceId !== undefined
  ) {
    return settings;
  }
  return {
    ...settings,
    localVault: {
      vaults: Array.isArray(localVault?.vaults) ? localVault.vaults : [],
      activeVaultId: localVault?.activeVaultId ?? null,
      workspaces: Array.isArray(localVault?.workspaces) ? localVault.workspaces : [],
      activeWorkspaceId: localVault?.activeWorkspaceId ?? null,
    },
  };
}

function withNormalizedSettings<T extends { settings?: ElectronSafeSettings }>(result: T): T {
  if (!result.settings) return result;
  const settings = normalizeSafeSettings(result.settings);
  return settings === result.settings ? result : { ...result, settings };
}

const normalizedApis = new WeakMap<HackDeskElectronAPI, HackDeskElectronAPI>();

/**
 * The API with every call that returns settings passing them through `normalizeSafeSettings`.
 * One wrapper per exposed API, so callers that depend on its identity keep it.
 */
function normalizeSettingsResults(api: HackDeskElectronAPI): HackDeskElectronAPI {
  const cached = normalizedApis.get(api);
  if (cached) return cached;
  const { settings, localVault } = api;
  const wrapped: HackDeskElectronAPI = {
    ...api,
    settings: settings && {
      ...settings,
      get: () => settings.get().then(normalizeSafeSettings),
      update: (update) => settings.update(update).then(normalizeSafeSettings),
      importHackmdCliToken: () => settings.importHackmdCliToken().then(withNormalizedSettings),
    },
    localVault: localVault && {
      ...localVault,
      choose: () => localVault.choose().then(withNormalizedSettings),
      choosePath: (input) => localVault.choosePath(input).then(withNormalizedSettings),
      activate: (input) => localVault.activate(input).then(withNormalizedSettings),
      forget: (input) => localVault.forget(input).then(withNormalizedSettings),
      updateWorkspace: (mutation) => localVault.updateWorkspace(mutation).then(withNormalizedSettings),
      disconnect: () => localVault.disconnect().then(normalizeSafeSettings),
    },
  };
  normalizedApis.set(api, wrapped);
  return wrapped;
}

export function getHackDeskAPI() {
  const api = typeof window === 'undefined' ? undefined : window.hackdeskAPI;
  return api && normalizeSettingsResults(api);
}
