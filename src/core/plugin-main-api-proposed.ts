import type { RepositoryValue } from '@/lib/electron-api';
import type { MicrophoneOptions, MicrophoneRecording } from '@/lib/microphone';

import type { PluginMainApi } from './plugin-main-api';
import type { ListedNote, NoteProvider, WorkspaceChange, WorkspaceLists } from './providers/note-provider';

export {
  HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE,
  HACKMD_NOTE_NOT_FOUND_MESSAGE,
  HACKMD_NOTE_UNCHECKED_MESSAGE,
  HACKMD_NOTE_VERSION_NOT_NAMED_MESSAGE,
  HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE,
  HACKMD_TEAM_TRASH_FORBIDDEN_MESSAGE,
  LOCAL_NOTE_CHANGED_MESSAGE,
  LOCAL_NOTE_NOT_FOUND_MESSAGE,
} from '@/lib/note-errors';
export {
  cleanCliMessage,
  createLineSplitter,
  createStderrTail,
  onCliGone,
  parseJsonObject,
  parseVersion,
  runCli,
  spawnCli,
  terminate,
} from '@/lib/cli-process';
export { asBoolean, asNullableString, asString, getJsonArray, parseTimestamp, toMillis } from '@/lib/json-values';
export { isMacOS26OrLater } from '@/lib/macos';
export { MICROPHONE_SAMPLE_RATE, type MicrophoneEnd, type MicrophoneOptions, type MicrophoneRecording } from '@/lib/microphone';
export { renameOver } from '@/lib/rename-over';
export { buildSearchPath, pathDelimiter, pathKey, readLoginShellPath } from '@/lib/terminal-path';
export type {
  CreateFolderInput,
  CreateNoteInput,
  DocumentSummary,
  FolderOrder,
  FolderPathSummary,
  FolderSummary,
  NoteComment,
  NoteCommentActor,
  NoteCommentAnchor,
  NotePermissionRole,
  NotePublishType,
  NoteSummary,
  NoteVersionSummary,
  RepositoryValue,
  RestoreTrashFailureReason,
  RestoreTrashResult,
  SimpleUserProfile,
  TrashedNoteSummary,
  UpdateFolderInput,
  UpdateNoteInput,
  UploadNoteImageResult,
} from '@/lib/electron-api';
export type { NoteIdentity } from './documents/document-key';
export type { CommandRun } from './plugin-api';
export { orderFolders, placeFolder } from './providers/folder-order';
export type { BaseNote, FolderMove, LinkedNote, ListedFolder, ListedNote, NoteProvider, WorkspaceChange, WorkspaceLists, WrittenNote } from './providers/note-provider';
export { formatResourceUri, parseResourceUri } from './resource-uri';

/**
 * `@hackdesk/plugin/main/proposed`: API that may still change, so only built-in plugins can use it (RFC 0001,
 * Versioning). Their `main.ts` runs in HackDesk's own process, where no user plugin can end it.
 */

/** A folder the user added in Settings. */
export type SettingsFolder = { id: string; path: string };

/** What a workspace holds after a change. */
type Changed = { lists: WorkspaceLists };
type ChangedNote = Changed & { note: ListedNote; text: string };

/**
 * Notes in several workspaces, each a folder in Settings. The methods are those of a `Provider`, with the
 * workspace, and what files need besides. A note's id is enough to find it in any workspace.
 *
 * A change gives what the workspace holds then, so HackDesk doesn't have to read it again.
 */
export type WorkspaceProvider = {
  /** Reads a workspace, by its own id or its folder's in Settings, and tells of its changes from then on. */
  list: (workspace: string) => Promise<WorkspaceLists>;
  /** The id of a folder's workspace, or null when the folder is gone. */
  getWorkspace: (folder: string) => Promise<string | null>;

  /** Counts what is in a folder the user may add, up to `limit` files and folders. */
  measureFolder: (path: string) => Promise<{ notes: number; exceedsLimit: boolean; limit: number }>;
  /** Reads a folder that is about to be added to Settings. It isn't added when this fails. */
  openFolder: (path: string) => Promise<WorkspaceLists>;
  /** Tells no more of a folder that was removed from Settings. Gives the id of its workspace, or null when it is gone. */
  closeFolder: (path: string) => Promise<string | null>;

  /** The id of the note in a file, or null when there is none. */
  find: (workspace: string, path: string) => Promise<string | null>;
  /** Where a note is, or null when it is gone. */
  locate: (id: string) => Promise<{ workspace: string; path: string } | null>;
  read: (id: string) => Promise<{ title: string; text: string; revision: string }>;
  /** Reads many notes, for search. Leaves out those it can't read. */
  readMany: (workspace: string, notes: readonly ListedNote[]) => Promise<{ id: string; text: string; revision: string }[]>;
  /** Saves a note, and renames it when there is a `title`. Fails when it is no longer at `revision`, unless it has this very text. */
  write: (id: string, note: { title?: string; text: string; revision: string }) => Promise<ChangedNote>;
  create: (workspace: string, note: { title: string; text: string; folder: string | null }) => Promise<ChangedNote>;
  /** Null takes the note out of every folder. */
  /** Called `title` there, or as it is called now. */
  moveNote: (id: string, folder: string | null, title?: string) => Promise<ChangedNote>;
  delete: (id: string) => Promise<Changed>;

  createFolder: (workspace: string, folder: { name: string; parent: string | null }) => Promise<Changed & { id: string }>;
  /** Copies a folder on this computer, with all it holds, into a workspace. */
  importFolder: (workspace: string, folder: { path: string; parent: string | null }) => Promise<Changed & { id: string }>;
  updateFolder: (workspace: string, id: string, folder: { name: string }) => Promise<Changed & { id: string }>;
  moveFolder: (workspace: string, id: string, parent: string | null) => Promise<Changed & { id: string }>;
  deleteFolder: (workspace: string, id: string) => Promise<Changed>;

  /** Keeps an image for a note, and gives the link to it as the note's text has it. */
  addImage: (id: string, image: { fileName: string; mimeType: string; bytes: ArrayBuffer }) => Promise<Changed & { link: string }>;
  /** The image that `link` in a note's text leads to. Fails when the note is no longer at `path`. */
  readImage: (image: { workspace: string; id: string; path: string; link: string }) => Promise<{ bytes: Uint8Array<ArrayBuffer>; mimeType: string }>;

  /** Shows a note's file in the system's file manager. */
  revealNote: (id: string) => Promise<void>;
  /** Shows a folder there, or the workspace itself for null. */
  revealFolder: (workspace: string, folder: string | null) => Promise<void>;
  /** Where the files of notes and folders are on this computer. */
  getFiles: (workspace: string, items: { notes: string[]; folders: string[] }) => Promise<string[]>;
  /** Puts the files of notes and folders on the clipboard. */
  copyFiles: (workspace: string, items: { notes: string[]; folders: string[] }) => Promise<void>;
};

export type HackmdRequestInit = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON, unless it is a form. */
  body?: object;
  /** Answers 304, without data, when this is still the note's ETag. */
  ifNoneMatch?: string;
  signal?: AbortSignal;
};

export type HackmdResponse<T> = { status: number; etag: string | null; data: T | undefined };

/** What a request fails with. `status` and `body` are HackMD's answer, if it gave one. */
export type HackmdRequestError = Error & { status?: number; body?: unknown; timeout?: boolean };

/**
 * Sends a request to HackMD as the signed-in account. `path` is one on the HackMD API, with its query. The token is
 * added by HackDesk and nowhere else, so what asks never sees it.
 */
export type HackmdRequest = <T>(path: string, init?: HackmdRequestInit) => Promise<HackmdResponse<T>>;

/** What HackMD answered last, for when it can't be reached. It is on the disk too, by these keys, and empty for another account. */
export type HackmdCache = {
  /** Gives what `promise` gives and keeps it, or when that fails, why, with the last one under this key. */
  load: <T>(key: string, promise: Promise<T>) => Promise<RepositoryValue<T>>;
  /** Keeps something read or written outside `load`, such as a saved note, unless a newer version of the note was. */
  remember: (key: string, data: unknown) => void;
  /** Forgets what a change makes stale, and what is being read meanwhile. */
  invalidate: (matches: (key: string) => boolean) => void;
};

/** A process that `processes.start` started. Both sides send what `structuredClone` can copy. */
export type PluginProcess<Sent = unknown, Received = unknown> = {
  postMessage: (message: Sent) => void;
  on: {
    (event: 'message', listener: (message: Received) => void): unknown;
    (event: 'exit', listener: (code: number) => void): unknown;
  };
  kill: () => boolean;
};

export type ProposedMainApi = {
  app: {
    version: string;
    /** False for a development build. */
    isPackaged: boolean;
    /** `~/.hackdesk`. */
    dataFolder: string;
    /** Where Electron keeps this app's data, for files the user has no use for. */
    userDataFolder: string;
    /** The path of a program or library that comes with HackDesk, or null when this build has none. */
    findHelper: (name: string) => string | null;
    /** The languages in the system's settings, the preferred one first. */
    getPreferredLanguages: () => string[];
  };
  /** For `hackdesk.hackmd` alone. Other plugins get an error. */
  hackmd: { request: HackmdRequest; cache: HackmdCache };
  /** Fetches the way the system's proxy settings say. */
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  microphone: {
    /** Records the default microphone in HackDesk's front window. Only do this when the user asks for it. */
    record: (options: MicrophoneOptions) => MicrophoneRecording;
  };
  processes: {
    /** Runs a script of HackDesk's build, or one at a path, in a process of its own. A crash there can't end HackDesk. */
    start: <Sent, Received>(script: string, options: { name: string; env?: Record<string, string> }) => PluginProcess<Sent, Received>;
  };
  files: {
    /** Moves a file or folder to the system's trash. */
    trash: (path: string) => Promise<void>;
    /** Shows a file or folder where it is, in the system's file manager. */
    show: (path: string) => void;
    /** Puts files and folders on the clipboard, to paste there or in another app. */
    copy: (paths: string[]) => Promise<void>;
    /** Opens a folder there. */
    open: (path: string) => Promise<void>;
  };
  folders: {
    /** The folders in Settings, the open one first. */
    list: () => Promise<SettingsFolder[]>;
  };
  /** Writes to HackDesk's log. */
  log: (message: string, error?: unknown) => void;
  providers: {
    /** Gives HackDesk the notes of a scheme this plugin's `plugin.json` declares. Call `changed` when something else changed them. */
    register: (scheme: string, provider: WorkspaceProvider) => { changed: (lists: WorkspaceLists) => void };
    /** The same for notes in the workspaces of an account, with all a provider can have. Call `changed` after each change it makes. */
    registerNotes: (scheme: string, provider: NoteProvider) => { changed: (change: WorkspaceChange) => void };
  };
};

/**
 * What the `main.ts` of a built-in plugin gets. `activate` runs before what plugins store has been read, so `storage`
 * has it from when a command runs.
 */
export type BuiltInMainApi = Pick<PluginMainApi, 'onStop' | 'storage'> & {
  commands: Pick<PluginMainApi['commands'], 'handle'>;
  proposed: ProposedMainApi;
};

/** `definePlugin` of `@hackdesk/plugin/main`, for a built-in plugin. `activate` runs as HackDesk starts. */
export function definePlugin(activate: (hd: BuiltInMainApi) => void) {
  return activate;
}
