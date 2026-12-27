import type {
  CreateFolderInput,
  CreateNoteVersionInput,
  CreateNoteVersionResult,
  DocumentSummary,
  FolderSummary,
  NoteCommentPage,
  NoteCommentResolutionResult,
  NoteCommentsQuery,
  NoteSummary,
  NoteVersionDetail,
  NoteVersionPage,
  NoteVersionRef,
  NoteVersionsQuery,
  NoteVersionSummary,
  RepositoryValue,
  RestoreTrashResult,
  TrashedNoteSummary,
  UpdateFolderInput,
  UpdateNoteInput,
  UpdateNoteVersionInput,
  UploadNoteImageInput,
  UploadNoteImageResult,
} from '@/lib/electron-api';
import type { LocalVaultSkippedFile } from '@/lib/local-vault';

import type { NoteIdentity } from '../documents/document-key';

/**
 * A place that keeps notes, such as HackMD or the Local Vault (RFC 0001, Words). The core opens and saves every
 * note through this, and knows nothing else of where it is kept.
 */
export type NoteProvider = {
  listNotes: (workspace: string | null, signal?: AbortSignal) => Promise<RepositoryValue<NoteSummary[]>>;
  /** Folders with the same parent are in the order to show them in. */
  listFolders: (workspace: string | null, signal?: AbortSignal) => Promise<RepositoryValue<FolderSummary[]>>;
  /** Everything in a workspace at once, for a provider that also tells what is in it after each change. */
  list?: (workspace: string) => Promise<WorkspaceLists>;
  /** The note at a URI, or null when there is none. */
  find: (uri: string) => Promise<NoteIdentity | null>;
  /** Where a note is, or null when it is gone. */
  getUri: (note: NoteIdentity) => Promise<string | null>;
  read: (note: NoteIdentity) => Promise<NoteText>;
  /**
   * Never writes over a change `base` doesn't have: it gives the changed note, or fails. A note that has this very
   * text already is not in the way, as an earlier save may have been written although its answer never came.
   */
  write: (note: NoteIdentity, input: { title: string; content: string; base: BaseNote }) => Promise<WrittenNote | { changed: DocumentSummary }>;
  create: (place: NewNotePlace, input: NewNote) => Promise<WrittenNote>;
  /** Takes a note to another folder of its workspace, or out of every folder. */
  /** With a title, for a provider with files, it is called that there: moving it back undoes the name a file of the same name gave it. */
  moveNote: (note: NoteIdentity, folder: string | null, title?: string) => Promise<SavedNote>;
  deleteNote: (note: NoteIdentity) => Promise<void>;
  /** Keeps an image for a note, and gives the link to it as the note's text has it. */
  addImage?: (note: NoteIdentity, image: UploadNoteImageInput, signal?: AbortSignal) => Promise<UploadNoteImageResult>;
  createFolder: (workspace: string | null, input: NewFolder) => Promise<{ id: string }>;
  /** Copies a folder on this computer, with all it holds, into a workspace of files. */
  importFolder?: (workspace: string, folder: { path: string; parent: string | null }) => Promise<{ id: string }>;
  /** Gives the folder's id, which a provider can make from its name. */
  updateFolder: (workspace: string | null, folder: string, details: FolderDetails) => Promise<{ id: string }>;
  /** Gives the folder's id, which a provider can make from where it is. */
  moveFolder: (workspace: string | null, folder: string, move: FolderMove) => Promise<{ id: string }>;
  deleteFolder: (workspace: string | null, folder: string) => Promise<void>;
  /** Shows a note's file in the system's file manager. */
  revealNote?: (note: NoteIdentity) => Promise<void>;
  /** Shows a folder there, or the workspace itself for null. */
  revealFolder?: (workspace: string, folder: string | null) => Promise<void>;
  /** Where the files of notes and folders are on this computer. */
  getFiles?: (workspace: string, items: { notes: string[]; folders: string[] }) => Promise<string[]>;
  /** Puts the files of notes and folders on the clipboard, to paste in the system's file manager or another app. */
  copyFiles?: (workspace: string, items: { notes: string[]; folders: string[] }) => Promise<void>;

  // For a provider with `noteSettings` or `sharing`.
  /** A note with its details. When it can't be read, the last one that was comes with why. */
  readDocument?: (note: NoteIdentity, signal?: AbortSignal) => Promise<RepositoryValue<DocumentSummary>>;
  /** Changes only what `details` has. */
  updateDetails?: (note: NoteIdentity, details: NoteDetailsUpdate) => Promise<DocumentSummary>;

  // `webLinks`
  /** The note a link names, which can be in any workspace. */
  resolveLink?: (link: string, signal?: AbortSignal) => Promise<LinkedNote>;

  // `history`
  listHistory?: (limit: number, signal?: AbortSignal) => Promise<RepositoryValue<NoteSummary[]>>;

  // `trash`
  listTrash?: (workspace: string | null, signal?: AbortSignal) => Promise<TrashedNoteSummary[]>;
  /** Some can fail while the others come back. */
  restoreNotes?: (workspace: string | null, ids: string[]) => Promise<RestoreTrashResult>;

  // `versions`
  listVersions?: (note: NoteIdentity, query: NoteVersionsQuery, signal?: AbortSignal) => Promise<NoteVersionPage>;
  getVersion?: (note: NoteIdentity, version: string, signal?: AbortSignal) => Promise<NoteVersionDetail>;
  compareVersions?: (note: NoteIdentity, base: NoteVersionRef, target: NoteVersionRef, signal?: AbortSignal) => Promise<{ unifiedDiff: string }>;
  createVersion?: (note: NoteIdentity, input: CreateNoteVersionInput) => Promise<CreateNoteVersionResult>;
  updateVersion?: (note: NoteIdentity, version: string, input: UpdateNoteVersionInput) => Promise<NoteVersionSummary>;

  // `comments`
  listComments?: (note: NoteIdentity, query: NoteCommentsQuery, signal?: AbortSignal) => Promise<NoteCommentPage>;
  setCommentResolved?: (note: NoteIdentity, comment: string, resolved: boolean) => Promise<NoteCommentResolutionResult>;
};

export type NoteDetailsUpdate = Omit<UpdateNoteInput, 'content'>;

/** A provider keeps what it can of the details. */
export type NewNote = Pick<NoteDetailsUpdate, 'description' | 'tags' | 'readPermission' | 'writePermission'> & { title: string; content: string };

export type LinkedNote = { note: NoteIdentity; title: string; shortId: string };

/** What a workspace holds. It is small, as every window gets it after each change. */
export type WorkspaceLists = {
  workspace: string;
  notes: ListedNote[];
  folders: ListedFolder[];
  /** Files that could not be listed. */
  skippedFiles: LocalVaultSkippedFile[];
};

/** `folder` is the id of the folder it is in, or null. `path` is where it is in the workspace. */
export type ListedNote = {
  id: string;
  title: string;
  path: string;
  folder: string | null;
  createdAtMillis: number | null;
  updatedAtMillis: number | null;
  revision: string;
};

export type ListedFolder = {
  id: string;
  name: string;
  parent: string | null;
  createdAtMillis: number | null;
  updatedAtMillis: number | null;
};

/** A change made here to what a workspace holds, from a provider without `list`. Saved text is told with the unsaved notes instead. */
export type WorkspaceChange = {
  workspace: string | null;
  /** The note as it is now, when it was made, renamed or moved. */
  note?: DocumentSummary;
  /** What has to be read again. */
  lists?: ('notes' | 'folders' | 'trash')[];
  noteIds?: string[];
};

/** What a window asks of a provider directly. Unsaved text is saved through `save-notes.ts`. */
export type WorkspaceMethod = Exclude<keyof NoteProvider, 'find' | 'getUri'>;
type WithoutSignal<Args extends unknown[]> = Required<Args> extends [...infer Rest, AbortSignal] ? Rest : Args;
/** A window can't send a signal. It gives its call an id to cancel it by. */
export type WorkspaceMethodArgs<Method extends WorkspaceMethod> = WithoutSignal<Parameters<Required<NoteProvider>[Method]>>;
export type WorkspaceMethodResult<Method extends WorkspaceMethod> = Awaited<ReturnType<Required<NoteProvider>[Method]>>;

/** A provider keeps what it can of these, and at least the name. */
export type FolderDetails = Omit<UpdateFolderInput, 'parentFolderId'> & { name: string };
export type NewFolder = Omit<CreateFolderInput, 'parentFolderId'> & { parent: string | null };

/** Where a folder goes, not how all the others are then: they may have changed since this window read them. */
export type FolderMove = {
  /** The folder it is in now, and the one it goes to. Null is the top. */
  from: string | null;
  to: string | null;
  /**
   * The folders in `to` once it is there, in order, for a provider with `folderOrder`. Without them only the folder
   * it is in changes.
   */
  siblings?: string[];
};

/** By the scheme of their URIs. Those of plugins come and go. */
export type NoteProviders = Pick<ReadonlyMap<string, NoteProvider>, 'get'>;

/** A saved note. `revision` says which version of it this is, and only its provider reads that. */
export type NoteText = { title: string; content: string; revision?: string };

/** The saved note a text started from. */
export type BaseNote = Partial<NoteText>;

/** Where a new note goes. Only its provider reads these: null is its main workspace, and no folder. */
export type NewNotePlace = { workspace: string | null; folder: string | null };

export type WrittenNote = {
  note: NoteIdentity;
  uri: string;
  title: string;
  /** For providers that need it with the next write. */
  revision?: string;
  /** What the windows get of it. */
  saved: SavedNote;
};

/** A saved note, as the place that keeps it returned it. */
export type SavedNote = { kind: 'hackmd' | 'plugin' | 'vault'; document: DocumentSummary };

export const getUriScheme = (uri: string) => /^([a-z]+):\/\//.exec(uri)?.[1] ?? '';

/** What a window asked for, once its arguments are checked. */
export type ProviderCall = { scheme: string; method: WorkspaceMethod; args: unknown[] };

export function requireProvider(providers: NoteProviders, scheme: string) {
  const provider = providers.get(scheme);
  if (!provider) throw new Error(`No plugin that is on has notes at ${scheme}://.`);
  return provider;
}

export async function callProvider(providers: NoteProviders, { scheme, method, args }: ProviderCall, signal?: AbortSignal): Promise<unknown> {
  const run = requireProvider(providers, scheme)[method] as ((...args: unknown[]) => Promise<unknown>) | undefined;
  if (!run) throw new Error(method === 'addImage' ? 'These notes can’t keep images.' : `The notes at ${scheme}:// don't have ${method}.`);
  return signal ? run(...args, signal) : run(...args);
}
