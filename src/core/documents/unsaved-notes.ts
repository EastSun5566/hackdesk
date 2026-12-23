import { ChangeSet } from '@codemirror/state';

import type { LocalRevision } from '@/lib/local-vault';

import { createDocument, toDocumentText } from './document';

/**
 * The notes with unsaved text, which every window shares (RFC 0001, Documents). The main process has the
 * text itself, and each window a copy (`unsaved-notes-copy.ts`). A note is here from its first edit until
 * it is saved, its text is discarded, or no window has it open. A saved note needs nothing from here:
 * each window reads it from its file or HackMD.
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

export type SavedText = {
  key: string;
  /** What the note is called from now on: a new note gets another key once it is saved. */
  nextKey: string;
  /** What was written. */
  title: string;
  text: string;
  /** What text typed since is based on. */
  details: UnsavedNoteDetails;
  /** For the windows, which know what a saved note is. */
  note: unknown;
};

export type UnsavedNotesRequest =
  | { type: 'start'; windowId: string }
  | { type: 'open'; id: string; key: string; text: string; details: UnsavedNoteDetails }
  | { type: 'edit'; id: string; replicaId: string; version: number; changes: unknown; origin: string }
  | { type: 'details'; id: string; details: UnsavedNoteDetails }
  | { type: 'hold'; id: string }
  | { type: 'leave'; id: string }
  /** The text is no longer wanted. `version` is the last one the window's replica heard of. */
  | { type: 'discard'; id: string; replicaId: string; version: number }
  /** `id` is null when the window has no unsaved text of the note. */
  | { type: 'saved'; id: string | null; saved: SavedText };

export type UnsavedNotesMessage =
  | { type: 'all'; notes: UnsavedNote[] }
  | { type: 'opened'; note: UnsavedNote }
  | { type: 'edited'; id: string; version: number; changes: unknown; origin: string; replicaId: string | null }
  | { type: 'details'; id: string; details: UnsavedNoteDetails; windowId: string }
  | { type: 'windows'; id: string; windows: number }
  | { type: 'closed'; id: string }
  /** `rest` is what the note's text is based on now, or null when all of it was saved. */
  | { type: 'saved'; id: string | null; saved: SavedText; rest: UnsavedNoteDetails | null; windowId: string };

type Entry = {
  id: string;
  key: string;
  details: UnsavedNoteDetails;
  document: ReturnType<typeof createDocument>;
  windows: Set<string>;
  /** The last version each replica's edits made. */
  editedBy: Map<string, number>;
};

/** `send` takes a message to one window, or with null to every window that started. */
export function createUnsavedNotes(send: (windowId: string | null, message: UnsavedNotesMessage) => void) {
  const entries = new Map<string, Entry>();

  const describe = ({ id, key, details, document, windows }: Entry): UnsavedNote => ({
    id, key, details, text: document.text.toString(), version: document.version, windows: windows.size,
  });
  const byKey = (key: string) => [...entries.values()].find((entry) => entry.key === key);

  function open(windowId: string, { id, key, text, details }: { id: string; key: string; text: string; details: UnsavedNoteDetails }) {
    // Two windows started at the same time. The second one hears of the first and joins it.
    if (byKey(key)) return;
    const document = createDocument(text);
    const entry: Entry = { id, key, details, document, windows: new Set([windowId]), editedBy: new Map() };
    document.onDidChange(({ version, changes, origin, replicaId }) => {
      if (replicaId) entry.editedBy.set(replicaId, version);
      send(null, { type: 'edited', id, version, changes: changes.toJSON(), origin, replicaId });
    });
    entries.set(id, entry);
    send(null, { type: 'opened', note: describe(entry) });
  }

  function close({ id }: Entry) {
    entries.delete(id);
    send(null, { type: 'closed', id });
  }

  function leave(entry: Entry, windowId: string) {
    if (!entry.windows.delete(windowId)) return;
    if (entry.windows.size === 0) close(entry);
    else send(null, { type: 'windows', id: entry.id, windows: entry.windows.size });
  }

  /** The window closed or started over, so it no longer has any note open. */
  function closeWindow(windowId: string) {
    for (const entry of [...entries.values()]) leave(entry, windowId);
  }

  function save(windowId: string, id: string | null, saved: SavedText) {
    const entry = (id === null ? undefined : entries.get(id)) ?? byKey(saved.key);
    let rest: UnsavedNoteDetails | null = null;
    if (entry) {
      const { title } = entry.details;
      if (title === saved.title && entry.document.text.eq(toDocumentText(saved.text))) {
        entries.delete(entry.id);
      } else {
        rest = { ...saved.details, title: title === saved.title ? saved.details.title : title };
        entry.key = saved.nextKey;
        entry.details = rest;
      }
    }
    send(null, { type: 'saved', id: entry?.id ?? null, saved, rest, windowId });
  }

  return {
    closeWindow,

    receive(windowId: string, request: UnsavedNotesRequest) {
      if (request.type === 'start') {
        send(windowId, { type: 'all', notes: [...entries.values()].map(describe) });
        return;
      }
      if (request.type === 'open') {
        open(windowId, request);
        return;
      }
      if (request.type === 'saved') {
        save(windowId, request.id, request.saved);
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
