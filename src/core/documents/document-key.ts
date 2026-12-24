import type { NoteSummary } from '@/lib/electron-api';

/**
 * What a note is called in every window and in the main process: the workspace it is open in, and the note
 * there. The same note in another workspace has a text of its own.
 */

export type NoteIdentity = Pick<NoteSummary, 'id' | 'workspace'>;

export const getNoteIdentityKey = (note: NoteIdentity) => `${note.workspace ?? 'personal'}:${note.id}`;

/** `draftKey` is `note:<identity>` for a saved note and `draft:<id>` for a new one. */
export const toDocumentKey = (scopeKey: string, draftKey: string) => JSON.stringify([scopeKey, draftKey]);
export const parseDocumentKey = (key: string) => JSON.parse(key) as [scopeKey: string, draftKey: string];

/** The key a new note gets once it is saved. */
export const toSavedNoteKey = (key: string, note: NoteIdentity) => toDocumentKey(parseDocumentKey(key)[0], `note:${getNoteIdentityKey(note)}`);
