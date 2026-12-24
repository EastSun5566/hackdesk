import type { NoteSummary } from '@/lib/electron-api';

/**
 * What a note is called in every window and in the main process: the workspace it is open in, and the note
 * there. The same note in another workspace has a text of its own.
 */

/** Names one note: who keeps it, where that has it, and its id there (RFC 0001, Words). */
export type NoteIdentity = Pick<NoteSummary, 'provider' | 'workspace' | 'id'>;

export const toNoteIdentity = ({ provider, workspace, id }: NoteIdentity): NoteIdentity => ({ provider, workspace, id });
export const getNoteIdentityKey = ({ provider, workspace, id }: NoteIdentity) => JSON.stringify([provider, workspace, id]);
export const isSameNote = (one: NoteIdentity, other: NoteIdentity) => getNoteIdentityKey(one) === getNoteIdentityKey(other);

/** The key of a saved note's text. A new note's is `draft:<id>`. */
export const toDraftKey = (note: NoteIdentity) => `note:${getNoteIdentityKey(note)}`;

/** The note a draft key names, or null for a new note. */
export function parseDraftKey(draftKey: string): NoteIdentity | null {
  const [, note] = /^note:(\[.*\])$/s.exec(draftKey) ?? [];
  if (note === undefined) return null;
  const [provider, workspace, id] = JSON.parse(note) as [string, string | null, string];
  return { provider, workspace, id };
}

export const toDocumentKey = (scopeKey: string, draftKey: string) => JSON.stringify([scopeKey, draftKey]);
export const parseDocumentKey = (key: string) => JSON.parse(key) as [scopeKey: string, draftKey: string];

/** The key a new note gets once it is saved. */
export const toSavedNoteKey = (key: string, note: NoteIdentity) => toDocumentKey(parseDocumentKey(key)[0], toDraftKey(note));
