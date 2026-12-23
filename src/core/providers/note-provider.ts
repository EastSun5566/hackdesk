import type { DocumentSummary } from '@/lib/electron-api';
import type { LocalRevision, LocalVaultDocumentMutationResult } from '@/lib/local-vault';

import type { NoteIdentity } from '../documents/document-key';

/**
 * A place that keeps notes, such as HackMD or the Local Vault (RFC 0001, Words). The core opens and saves every
 * note through this, and knows nothing else of where it is kept.
 */
export type NoteProvider = {
  /** The note at a URI, or null when there is none. */
  find: (uri: string) => Promise<NoteIdentity | null>;
  /** Where a note is, or null when it is gone. */
  getUri: (note: NoteIdentity) => Promise<string | null>;
  read: (note: NoteIdentity) => Promise<{ title: string; content: string; revision?: Revision }>;
  /**
   * Never writes over a change `base` doesn't have: it gives the changed note, or fails. A note that has this very
   * text already is not in the way, as an earlier save may have been written although its answer never came.
   */
  write: (note: NoteIdentity, input: { title: string; content: string; base: BaseNote }) => Promise<WrittenNote | { changed: DocumentSummary }>;
  create: (place: NewNotePlace, input: { title: string; content: string }) => Promise<WrittenNote>;
};

/** By the scheme of their URIs. */
export type NoteProviders = ReadonlyMap<string, NoteProvider>;

/** Says which version of a note it is. Only its provider reads it. */
export type Revision = string | LocalRevision;

/** The saved note a text started from. */
export type BaseNote = { title?: string; content?: string; revision?: Revision };

/** Where a new note goes. Only its provider reads these: null is its main workspace, and no folder. */
export type NewNotePlace = { workspace: string | null; folder: string | null };

export type WrittenNote = {
  note: NoteIdentity;
  uri: string;
  title: string;
  /** For providers that need it with the next write. */
  revision?: LocalRevision;
  /** What the windows get of it. */
  saved: SavedNote;
};

/** A saved note, as the place that keeps it returned it. */
export type SavedNote =
  | { kind: 'hackmd'; document: DocumentSummary }
  | { kind: 'vault' } & LocalVaultDocumentMutationResult;

export const getUriScheme = (uri: string) => /^([a-z]+):\/\//.exec(uri)?.[1] ?? '';
