import { ChangeSet, type Text } from '@codemirror/state';

import { toDocumentText } from './document';
import { minimalChange } from './minimal-change';
import { OTHER_WINDOW, shareDocument } from './open-documents';
import { createReplica } from './replica';
import type { SavedText, UnsavedNote, UnsavedNoteDetails, UnsavedNotesMessage, UnsavedNotesRequest } from './unsaved-notes';

/** A note's unsaved text, as the workspace keeps it. */
export type Draft = UnsavedNoteDetails & { content: string };

/** What the copy asks of this window's workspace. */
export type UnsavedNotesHost = {
  /** Shows the unsaved text in the tabs of the note. */
  show: (key: string, draft: Draft) => void;
  /** Another window discarded the text. */
  clear: (key: string, content: string) => void;
  /** Another window saved the note. */
  saved: (saved: SavedText) => void;
};

type Entry = {
  id: string;
  key: string;
  /** The key from before the note was saved, until the workspace uses the new one. */
  formerKey: string | null;
  details: UnsavedNoteDetails;
  /** The details last seen in the workspace, which can be behind. */
  seen: UnsavedNoteDetails;
  /** Changes made here to the details that haven't come back yet. */
  detailsOnTheWay: number;
  windows: number;
  /** Whether a tab here has the note. */
  held: boolean;
  shared: ReturnType<typeof shareDocument>;
  replica: ReturnType<typeof createReplica>;
  replicaId: string;
  unsubscribe: () => void;
};

const MAX_RESTARTS = 5;

const difference = (before: Text, after: Text) => (
  ChangeSet.of(minimalChange(before.toString(), after.toString()), before.length)
);
const splitDraft = ({ content, ...details }: Draft) => ({ content, details });
const sameDetails = (one: UnsavedNoteDetails, other: UnsavedNoteDetails) => (
  one.title === other.title && one.baseTitle === other.baseTitle && one.baseContent === other.baseContent
  && one.baseRevision?.contentHash === other.baseRevision?.contentHash && one.baseRevision?.mtimeMs === other.baseRevision?.mtimeMs
);

/**
 * This window's copy of the notes with unsaved text. An edit shows here at once and is then sent to the main
 * process (`unsaved-notes.ts`), which passes it to the other windows.
 */
export function createUnsavedNotesCopy({ windowId, send, host }: {
  windowId: string;
  send: (request: UnsavedNotesRequest) => void;
  host: UnsavedNotesHost;
}) {
  const entries = new Map<string, Entry>();
  /** The notes this window has open, each with its unsaved text if it has any. */
  let shown: ReadonlyMap<string, Draft | undefined> = new Map();
  /**
   * What was last saved or discarded of each note. The workspace can still have it as unsaved text for a
   * moment, which must not make it unsaved again.
   */
  const settled = new Map<string, { title: string; text: string }>();
  let started = false;
  let restarts = 0;

  const find = (key: string) => [...entries.values()].find((entry) => entry.key === key || entry.formerKey === key);
  const textOf = (entry: Entry) => entry.shared.document.text.toString();
  const isShown = (entry: Entry) => shown.has(entry.key) || (entry.formerKey !== null && shown.has(entry.formerKey));
  const show = (entry: Entry) => host.show(entry.key, { ...entry.details, content: textOf(entry) });

  function forget(entry: Entry) {
    entries.delete(entry.id);
    entry.unsubscribe();
    entry.shared.stop();
  }

  /** The entry's text is no longer wanted. */
  function drop(entry: Entry) {
    settle(entry.key, entry.details.title, textOf(entry));
    entry.unsubscribe();
    entry.shared.reset();
    forget(entry);
  }

  function restart() {
    if (!started) return;
    started = false;
    for (const entry of [...entries.values()]) forget(entry);
    restarts += 1;
    // Starting over didn't help, so this window goes on alone.
    if (restarts > MAX_RESTARTS) return;
    send({ type: 'start', windowId });
  }

  function add({ id, key, text, version, details, windows }: UnsavedNote, held: boolean): Entry {
    const shared = shareDocument(key, text, () => show(entry));
    const { document } = shared;
    // Not the window's id: an edit from before the window left the note and came back is not this replica's.
    const replicaId = crypto.randomUUID();
    const replica = createReplica({
      id: replicaId,
      version,
      origin: 'editor',
      send: (edit) => send({ type: 'edit', id, replicaId, version: edit.version, changes: edit.changes.toJSON() as unknown, origin: edit.origin }),
      apply: (changes) => document.edit(changes, OTHER_WINDOW),
    });
    const unsubscribe = document.onDidChange(({ changes, origin }) => {
      if (origin !== OTHER_WINDOW) replica.edit(changes);
    });
    const entry: Entry = {
      id, key, formerKey: null, details, seen: details, detailsOnTheWay: 0, windows, held, shared, replica, replicaId, unsubscribe,
    };
    entries.set(id, entry);
    return entry;
  }

  /** The note got unsaved text here. */
  function open(key: string, draft: Draft) {
    const { content, details } = splitDraft(draft);
    const id = crypto.randomUUID();
    const entry = add({ id, key, text: content, version: 0, details, windows: 1 }, true);
    send({ type: 'open', id, key, text: textOf(entry), details });
  }

  /**
   * Takes over the unsaved text of a note from the main process. What was typed here since `base`, which is
   * what the text here started from, is moved onto it.
   */
  function join(note: UnsavedNote, base?: Text) {
    const key = note.key;
    const entry = add(note, false);
    const { document, held } = entry.shared;
    const theirs = toDocumentText(note.text);
    if (!document.text.eq(theirs)) {
      const from = base ?? toDocumentText(held);
      const ours = difference(from, document.text);
      const change = difference(from, theirs);
      document.edit(change.map(ours, true), OTHER_WINDOW);
      entry.replica.edit(ours.map(change));
    }
    if (shown.has(key)) hold(entry, shown.get(key));
  }

  function hold(entry: Entry, draft: Draft | undefined) {
    entry.held = true;
    // What a tab here was restored with can be older than what the other windows have.
    if (draft) {
      entry.shared.catchUp(draft.content);
      entry.seen = splitDraft(draft).details;
    }
    send({ type: 'hold', id: entry.id });
    show(entry);
  }

  function settle(key: string, title: string, text: string) {
    settled.set(key, { title, text: toDocumentText(text).toString() });
  }

  /** Follows what the workspace has now. */
  function follow() {
    if (!started) return;
    for (const [key, draft] of shown) {
      const entry = find(key);
      if (!entry) {
        const last = settled.get(key);
        const isSettled = last && draft?.title === last.title && toDocumentText(draft.content).toString() === last.text;
        if (draft && !isSettled) open(key, draft);
      } else if (!entry.held) {
        hold(entry, draft);
      } else if (draft) {
        const { content, details } = splitDraft(draft);
        entry.shared.takeContent(content);
        if (sameDetails(details, entry.seen)) continue;
        entry.seen = details;
        if (sameDetails(details, entry.details)) continue;
        entry.details = details;
        entry.detailsOnTheWay += 1;
        send({ type: 'details', id: entry.id, details });
      }
    }
    for (const entry of [...entries.values()]) {
      if (shown.has(entry.key)) entry.formerKey = null;
      if (!entry.held || isShown(entry)) continue;
      entry.held = false;
      send({ type: 'leave', id: entry.id });
    }
  }

  function rename(entry: Entry, nextKey: string) {
    if (entry.key === nextKey) return;
    entry.formerKey = entry.key;
    entry.key = nextKey;
    entry.shared.rename(nextKey);
  }

  function handle(message: UnsavedNotesMessage) {
    switch (message.type) {
      case 'all':
        started = true;
        for (const note of message.notes) if (!entries.has(note.id)) join(note);
        follow();
        return;
      case 'opened': {
        const { note } = message;
        if (entries.has(note.id)) return;
        // Both windows started typing at the same time, and the other one was first.
        const own = find(note.key);
        if (!own?.held) {
          if (own) forget(own);
          join(note);
          return;
        }
        entries.delete(own.id);
        own.unsubscribe();
        join(note, toDocumentText(own.details.baseContent ?? ''));
        return;
      }
      case 'edited':
        entries.get(message.id)?.replica.receive({
          version: message.version, changes: ChangeSet.fromJSON(message.changes), origin: message.origin, replicaId: message.replicaId,
        });
        return;
      case 'details': {
        const entry = entries.get(message.id);
        if (!entry) return;
        if (message.windowId === windowId) {
          entry.detailsOnTheWay -= 1;
        } else if (entry.detailsOnTheWay === 0) {
          entry.details = message.details;
          show(entry);
        }
        return;
      }
      case 'windows': {
        const entry = entries.get(message.id);
        if (entry) entry.windows = message.windows;
        return;
      }
      case 'closed': {
        const entry = entries.get(message.id);
        if (!entry) return;
        const text = textOf(entry);
        if (entry.replica.pending) {
          forget(entry);
          follow();
          return;
        }
        drop(entry);
        host.clear(entry.key, text);
        return;
      }
      case 'saved': {
        const { saved, rest } = message;
        const entry = message.id === null ? undefined : entries.get(message.id);
        settle(saved.key, saved.title, saved.text);
        settle(saved.nextKey, saved.details.title, saved.text);
        if (entry) rename(entry, saved.nextKey);
        if (message.windowId !== windowId) host.saved(saved);
        if (!entry) return;
        if (rest) {
          entry.details = rest;
          if (entry.held) show(entry);
        } else {
          forget(entry);
          // What was typed here meanwhile gets a new start, once the workspace has based it on the saved text.
          if (message.windowId === windowId) follow();
        }
        return;
      }
    }
  }

  return {
    start: () => send({ type: 'start', windowId }),

    stop() {
      started = false;
      for (const entry of [...entries.values()]) {
        if (entry.held) send({ type: 'leave', id: entry.id });
        forget(entry);
      }
    },

    receive(message: UnsavedNotesMessage) {
      if (!started && message.type !== 'all') return;
      try {
        handle(message);
      } catch (error) {
        console.error('This window lost track of the unsaved notes and starts over:', error);
        restart();
      }
    },

    /** The main process refused a request, so it may not have what this window has. */
    restart,

    /** Call with the notes this window has open, each with its unsaved text, whenever they change. */
    update(next: ReadonlyMap<string, Draft | undefined>) {
      shown = next;
      follow();
    },

    /** The workspace no longer wants the note's unsaved text. */
    discard(key: string) {
      const entry = find(key);
      if (!entry) return;
      send({ type: 'discard', id: entry.id, replicaId: entry.replicaId, version: entry.replica.version });
      drop(entry);
    },

    /** This window saved the note. */
    saved(saved: SavedText) {
      if (!started) return;
      const entry = find(saved.key);
      settle(saved.key, saved.title, saved.text);
      settle(saved.nextKey, saved.details.title, saved.text);
      if (entry) rename(entry, saved.nextKey);
      send({ type: 'saved', id: entry?.id ?? null, saved });
    },

    /** Whether another window has the note open too, so closing it here loses nothing. */
    isOpenElsewhere(key: string) {
      const entry = find(key);
      return entry !== undefined && entry.windows > (entry.held ? 1 : 0);
    },
  };
}
