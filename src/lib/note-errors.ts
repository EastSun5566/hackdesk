// Errors that confirm a note no longer exists, as opposed to a temporary read
// failure. IPC only carries messages, so both sides share these strings.
export const LOCAL_NOTE_NOT_FOUND_MESSAGE = 'Local note was not found.';
export const HACKMD_NOTE_NOT_FOUND_MESSAGE = 'This HackMD note was not found. It may have been deleted, or you may no longer have access.';

const NO_NOTE_AT = 'There is no note at ';
export const getNoNoteMessage = (uri: string) => `${NO_NOTE_AT}${uri}.`;

export function isNoteNotFoundError(message: string | null | undefined) {
  return !!message && [LOCAL_NOTE_NOT_FOUND_MESSAGE, HACKMD_NOTE_NOT_FOUND_MESSAGE, NO_NOTE_AT].some((part) => message.includes(part));
}

/** Electron prefixes errors thrown across IPC; drop that prefix for display. */
export function stripIpcErrorPrefix(message: string) {
  return message.replace(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/, '');
}

// HackMD's API has no conditional write, so a save compares the latest note
// with the draft's base just before writing. A change made between that read
// and the write can still be overwritten.
export const REMOTE_NOTE_CHANGED_MESSAGE = 'This note changed after you started editing, so your draft was not saved.';
export const HACKMD_NOTE_UNCHECKED_MESSAGE = 'Could not check HackMD for newer changes, so your draft was not saved.';
export const LOCAL_NOTE_CHANGED_MESSAGE = 'File changed on disk. Reload it or save a copy before writing.';

// HackMD answers 403 or 404 when a note's versions can't be read, for example
// a team note the API does not expose versions for.
export const HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE = "Version history isn't available for this note.";

// HackMD answers 422 when editing a version that has no name yet.
export const HACKMD_NOTE_VERSION_NOT_NAMED_MESSAGE = 'This version has no name yet.';

export function isNoteVersionsUnavailableError(message: string | null | undefined) {
  return !!message && message.includes(HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE);
}

// HackMD answers 403 or 404 when a note's comments can't be read, for example
// when commenting is turned off for the note.
export const HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE = "Comments aren't available for this note.";

export function isNoteCommentsUnavailableError(message: string | null | undefined) {
  return !!message && message.includes(HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE);
}

// Team trash is visible only to team admins; HackMD answers 403 for everyone else.
export const HACKMD_TEAM_TRASH_FORBIDDEN_MESSAGE = "Only team admins can see this team's trash.";

export function isTeamTrashForbiddenError(message: string | null | undefined) {
  return !!message && message.includes(HACKMD_TEAM_TRASH_FORBIDDEN_MESSAGE);
}

export function isRemoteNoteChangedError(message: string | null | undefined) {
  return !!message && message.includes(REMOTE_NOTE_CHANGED_MESSAGE);
}
