import { ChangeSet } from '@codemirror/state';

import type { LocalRevision } from '@/lib/local-vault';

import { createDocument, toDocumentText } from './document';
import { parseDocumentKey } from './document-key';
import type { TextEdit } from '../plugin-api';
import type { SavedNote } from '../providers/note-provider';

/**
 * The notes with unsaved text, which every window shares (RFC 0001, Documents). The main process has the
 * text itself, and each window a copy (`unsaved-notes-copy.ts`). A note is here from its first edit until
 * it is saved, its text is discarded, or its last tab is closed. A window that closes or crashes leaves its
 * notes here, and they are kept on disk, so they are there the next time. A saved note needs nothing from
 * here: each window reads it from its file or HackMD.
 */

/** What a note's unsaved text comes with. */
export type UnsavedNoteDetails = {
  title: string;
  /** The saved note the text started from. A new note has none. */
  baseTitle?: string;
  baseContent?: string;
  baseRevision?: LocalRevision;
};

export type UnsavedNote = {
  /** A new one each time the note gets unsaved text, so an edit that comes late can't reach a later text. */
  id: string;
  /** Names the note in every window. */
  key: string;
  text: string;
  version: number;
  details: UnsavedNoteDetails;
  /** How many windows have the note open. */
  windows: number;
};

/** What is kept of a note while HackDesk doesn't run. */
export type KeptNote = Pick<UnsavedNote, 'id' | 'key' | 'text' | 'details'>;

export type SavedText = {
  key: string;
  /** What the note is called from now on: a new note gets another key once it is saved. */
  nextKey: string;
  /** What was written. */
  title: string;
  text: string;
  /** What text typed since is based on. */
  details: UnsavedNoteDetails;
  note: SavedNote;
};

/** What there is to save of a note. */
export type UnsavedText = {
  /** Null when it is not a note the main process has. */
  id: string | null;
  text: string;
  details: UnsavedNoteDetails;
};

/** The unsaved text of a note, for one who opens it. `version` is for an edit made in this text. */
export type OpenUnsavedText = { id: string; version: number; title: string; text: string };

/** A note as it is before a save, to change it. */
export type NoteToSave = {
  title: string;
  text: string;
  /** Positions are in `text`. `origin` says who does it. */
  edit: (edits: TextEdit[], origin: string) => void;
};

export type UnsavedNotesRequest =
  | { type: 'start'; windowId: string }
  | { type: 'open'; id: string; key: string; text: string; details: UnsavedNoteDetails }
  | { type: 'edit'; id: string; replicaId: string; version: number; changes: unknown; origin: string }
  | { type: 'details'; id: string; details: UnsavedNoteDetails }
  | { type: 'hold'; id: string }
  | { type: 'leave'; id: string }
  /** The text is no longer wanted. `version` is the last one the window's replica heard of. */
  | { type: 'discard'; id: string; replicaId: string; version: number };

export type UnsavedNotesMessage =
  | { type: 'all'; notes: UnsavedNote[] }
  | { type: 'opened'; note: UnsavedNote }
  | { type: 'edited'; id: string; version: number; changes: unknown; origin: string; replicaId: string | null }
  | { type: 'details'; id: string; details: UnsavedNoteDetails; windowId: string }
  | { type: 'windows'; id: string; windows: number }
  | { type: 'closed'; id: string }
  /** The notes, by key, that could not be written to disk. */
  | { type: 'not-kept'; keys: string[] }
  /** `rest` is what the note's text is based on now, or null when all of it was saved. */
  | { type: 'saved'; id: string | null; saved: SavedText; rest: UnsavedNoteDetails | null };

type Entry = {
  id: string;
  key: string;
  details: UnsavedNoteDetails;
  document: ReturnType<typeof createDocument>;
  windows: Set<string>;
  /** The last version each replica's edits made. */
  editedBy: Map<string, number>;
};

/** Whether a note's text is worth keeping: not when it is the saved text, nor for a new note without any. */
function isWorthKeeping({ details: { title, baseTitle, baseContent }, document: { text } }: Entry) {
  if (baseTitle !== undefined || baseContent !== undefined) return title !== baseTitle || !text.eq(toDocumentText(baseContent ?? ''));
  return text.toString().trim() !== '' || !['', 'Untitled'].includes(title.trim());
}

/**
 * `send` takes a message to one window, or with null to every window that started. `onDidChange` hears of each
 * note whose text or details changed, or that is gone.
 */
export function createUnsavedNotes(send: (windowId: string | null, message: UnsavedNotesMessage) => void, onDidChange: (id: string) => void = () => undefined) {
  const entries = new Map<string, Entry>();
  let notKept: string[] = [];

  const describe = ({ id, key, details, document, windows }: Entry): UnsavedNote => ({
    id, key, details, text: document.text.toString(), version: document.version, windows: windows.size,
  });
  const byKey = (key: string) => [...entries.values()].find((entry) => entry.key === key);

  function add({ id, key, text, details }: KeptNote, windows: string[]) {
    const document = createDocument(text);
    const entry: Entry = { id, key, details, document, windows: new Set(windows), editedBy: new Map() };
    document.onDidChange(({ version, changes, origin, replicaId }) => {
      if (replicaId) entry.editedBy.set(replicaId, version);
      send(null, { type: 'edited', id, version, changes: changes.toJSON(), origin, replicaId });
      onDidChange(id);
    });
    entries.set(id, entry);
    return entry;
  }

  function open(windowId: string, note: KeptNote) {
    // Two windows started at the same time. The second one hears of the first and joins it.
    if (byKey(note.key)) return;
    send(null, { type: 'opened', note: describe(add(note, [windowId])) });
    onDidChange(note.id);
  }

  function close({ id }: Entry) {
    entries.delete(id);
    send(null, { type: 'closed', id });
    onDidChange(id);
  }

  /** What to keep of the note, or null when it is gone or not worth keeping. */
  function read(id: string): Omit<KeptNote, 'id'> | null {
    const entry = entries.get(id);
    return entry && isWorthKeeping(entry) ? { key: entry.key, text: entry.document.text.toString(), details: entry.details } : null;
  }

  function leave(entry: Entry, windowId: string) {
    if (!entry.windows.delete(windowId)) return;
    if (entry.windows.size === 0) close(entry);
    else send(null, { type: 'windows', id: entry.id, windows: entry.windows.size });
  }

  /** The window closed or started over, so it no longer has any note open. Their unsaved text stays. */
  function closeWindow(windowId: string) {
    for (const entry of [...entries.values()]) {
      if (!entry.windows.delete(windowId)) continue;
      if (entry.windows.size === 0 && !isWorthKeeping(entry)) close(entry);
      else send(null, { type: 'windows', id: entry.id, windows: entry.windows.size });
    }
  }

  /** What there is to save of a note, or null when it is the saved one. A new note can be saved without any text. */
  function find(key: string): UnsavedText | null {
    const entry = byKey(key);
    if (!entry) return null;
    const { id, details, document: { text } } = entry;
    const isSavedText = details.baseContent !== undefined && text.eq(toDocumentText(details.baseContent));
    if (isSavedText && details.title === details.baseTitle) return null;
    // A document joins its lines with \n. Renaming a note must not change the ones it was saved with.
    return { id, details, text: isSavedText ? details.baseContent! : text.toString() };
  }

  /** A note as every window has it now, or null when it has no unsaved text. */
  function look(key: string): NoteToSave | null {
    const entry = byKey(key);
    if (!entry) return null;
    const { details: { title }, document } = entry;
    const { text, version } = document;
    return { title, text: text.toString(), edit: (edits, origin) => document.edit(edits, origin, version) };
  }

  /** The unsaved text of a note in any workspace, or null when it has none. With several, the one started last. */
  function peek(draftKey: string): OpenUnsavedText | null {
    const entry = [...entries.values()].reverse().find(({ key }) => parseDocumentKey(key)[1] === draftKey);
    return entry ? { id: entry.id, version: entry.document.version, title: entry.details.title, text: entry.document.text.toString() } : null;
  }

  /** The note was written. What was typed since stays unsaved. `id` is the text that was read for it. */
  function settle(id: string | null, saved: SavedText) {
    const entry = (id === null ? undefined : entries.get(id)) ?? byKey(saved.key);
    let rest: UnsavedNoteDetails | null = null;
    if (entry) {
      const { title } = entry.details;
      if (title === saved.title && entry.document.text.eq(toDocumentText(saved.text))) {
        entries.delete(entry.id);
      } else {
        // Text that wasn't read for this save has another base, so its own save finds that the note has changed.
        rest = id === null ? entry.details : { ...saved.details, title: title === saved.title ? saved.details.title : title };
        entry.key = saved.nextKey;
        entry.details = rest;
      }
      onDidChange(entry.id);
    }
    send(null, { type: 'saved', id: entry?.id ?? null, saved, rest });
  }

  return {
    closeWindow,
    read,
    find,
    look,
    peek,
    /** Edits a note's unsaved text. Positions are in the text at `version`. */
    edit: (id: string, version: number, edits: TextEdit[], origin: string) => entries.get(id)?.document.edit(edits, origin, version),
    saved: settle,

    /** Takes in what was kept from the last time. */
    restore(notes: KeptNote[]) {
      for (const note of notes) add(note, []);
    },

    /** Tells the windows which notes could not be written to disk. */
    setNotKept(ids: string[]) {
      notKept = ids.flatMap((id) => entries.get(id)?.key ?? []);
      send(null, { type: 'not-kept', keys: notKept });
    },

    receive(windowId: string, request: UnsavedNotesRequest) {
      if (request.type === 'start') {
        send(windowId, { type: 'all', notes: [...entries.values()].map(describe) });
        if (notKept.length > 0) send(windowId, { type: 'not-kept', keys: notKept });
        return;
      }
      if (request.type === 'open') {
        open(windowId, request);
        return;
      }

      // The note may have been saved or discarded while the request was on its way. The window hears of that.
      const entry = entries.get(request.id);
      if (!entry) return;
      switch (request.type) {
        case 'edit':
          entry.document.receive({ replicaId: request.replicaId, version: request.version, changes: ChangeSet.fromJSON(request.changes), origin: request.origin });
          return;
        case 'details':
          entry.details = request.details;
          onDidChange(entry.id);
          send(null, { type: 'details', id: entry.id, details: request.details, windowId });
          return;
        case 'hold':
          entry.windows.add(windowId);
          send(null, { type: 'windows', id: entry.id, windows: entry.windows.size });
          return;
        case 'leave':
          leave(entry, windowId);
          return;
        case 'discard': {
          // Never throws away what the window hadn't seen. It gets the note back instead.
          const others = Math.max(0, ...[...entry.editedBy].filter(([replicaId]) => replicaId !== request.replicaId).map(([, version]) => version));
          if (others > request.version) send(windowId, { type: 'opened', note: describe(entry) });
          else close(entry);
          return;
        }
      }
    },
  };
}
