import type { CreateFolderInput, DocumentSummary, FolderSummary, NoteSummary, RepositoryValue, UpdateFolderInput, UploadNoteImageInput, UploadNoteImageResult } from '@/lib/electron-api';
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
  create: (place: NewNotePlace, input: { title: string; content: string }) => Promise<WrittenNote>;
  /** Takes a note to another folder of its workspace, or out of every folder. */
  moveNote: (note: NoteIdentity, folder: string | null) => Promise<SavedNote>;
  deleteNote: (note: NoteIdentity) => Promise<void>;
  /** Keeps an image for a note, and gives the link to it as the note's text has it. */
  addImage?: (note: NoteIdentity, image: UploadNoteImageInput) => Promise<UploadNoteImageResult>;
  createFolder: (workspace: string | null, input: NewFolder) => Promise<{ id: string }>;
  /** Gives the folder's id, which a provider can make from its name. */
  updateFolder: (workspace: string | null, folder: string, details: FolderDetails) => Promise<{ id: string }>;
  moveFolder: (workspace: string | null, folder: string, move: FolderMove) => Promise<void>;
  deleteFolder: (workspace: string | null, folder: string) => Promise<void>;
  /** Shows a note's file in the system's file manager. */
  revealNote?: (note: NoteIdentity) => Promise<void>;
  /** Shows a folder there, or the workspace itself for null. */
  revealFolder?: (workspace: string, folder: string | null) => Promise<void>;
};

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

/** What a window asks of a provider directly. Unsaved text is saved through `save-notes.ts`. */
export type WorkspaceMethod = 'list' | 'revealNote' | 'revealFolder' | 'read' | 'write' | 'create' | 'moveNote' | 'deleteNote' | 'addImage' | 'createFolder' | 'updateFolder' | 'moveFolder' | 'deleteFolder';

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

export async function callProvider(providers: NoteProviders, { scheme, method, args }: ProviderCall): Promise<unknown> {
  const run = requireProvider(providers, scheme)[method] as ((...args: unknown[]) => Promise<unknown>) | undefined;
  if (!run) throw new Error(method === 'addImage' ? 'These notes can’t keep images.' : `The notes at ${scheme}:// don't have ${method}.`);
  return run(...args);
}
