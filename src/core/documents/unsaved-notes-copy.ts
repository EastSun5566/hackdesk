import { ChangeSet, type Text } from '@codemirror/state';

import { AGENT } from './agent-edits';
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
  /** The note was saved, here or in another window. */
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
  /** The text the main process has, as far as this window has heard. */
  theirs: Text;
  replica: ReturnType<typeof createReplica>;
  replicaId: string;
  unsubscribe: () => void;
};

const MAX_RESTARTS_A_MINUTE = 5;

const difference = (before: Text, after: Text) => (
  ChangeSet.of(minimalChange(before.toString(), after.toString()), before.length)
);
const splitDraft = ({ content, ...details }: Draft) => ({ content, details });
const sameDetails = (one: UnsavedNoteDetails, other: UnsavedNoteDetails) => (
  one.title === other.title && one.baseTitle === other.baseTitle && one.baseContent === other.baseContent
  && one.baseRevision === other.baseRevision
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
  /** `starting` until the main process has answered with all the notes, and `off` when nothing is shared. */
  let state: 'off' | 'starting' | 'on' = 'off';
  /** Who waits until everything typed in a note has been sent. `draft` is the text of one that is not open yet. */
  const waiters: { key: string; draft: Draft | null; ready: () => void }[] = [];
  let restarts: number[] = [];
  /** The unsaved text each note first had here, from before the first answer. What differs from it was typed since. */
  const first = new Map<string, string | undefined>();

  const find = (key: string) => [...entries.values()].find((entry) => entry.key === key || entry.formerKey === key);
  const textOf = (entry: Entry) => entry.shared.document.text.toString();
  const isShown = (entry: Entry) => shown.has(entry.key) || (entry.formerKey !== null && shown.has(entry.formerKey));
  const show = (entry: Entry) => host.show(entry.key, { ...entry.details, content: textOf(entry) });

  function release() {
    if (state === 'starting') return;
    for (const waiter of waiters.splice(0)) {
      const { key, draft, ready } = waiter;
      if (state === 'on' && draft && !find(key) && !isSettled(key, draft)) {
        open(key, draft, shown.has(key));
        show(find(key)!);
      }
      if (find(key)?.replica.isWaiting) waiters.push(waiter);
      else ready();
    }
  }

  function forget(entry: Entry) {
    entries.delete(entry.id);
    if (state === 'starting') first.set(entry.key, entry.details.baseContent);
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

  function start() {
    state = 'starting';
    send({ type: 'start', windowId });
  }

  /** The notes stay as they are until the main process answers, so what is typed meanwhile isn't lost. */
  function restart() {
    if (state !== 'on') return;
    const now = Date.now();
    restarts = [...restarts.filter((time) => now - time < 60_000), now];
    if (restarts.length <= MAX_RESTARTS_A_MINUTE) {
      for (const [key, draft] of shown) if (!find(key)) first.set(key, draft?.content);
      start();
      return;
    }
    // Starting over doesn't help.
    stop();
  }

  function stop() {
    state = 'off';
    for (const entry of [...entries.values()]) forget(entry);
    release();
  }

  /** Follows the note's text in the main process from `version` on. */
  function connect(id: string, version: number, { document }: Entry['shared']) {
    // Not the window's id: an edit from before the window left the note and came back is not this replica's.
    const replicaId = crypto.randomUUID();
    const replica = createReplica({
      id: replicaId,
      version,
      origin: 'editor',
      send: (edit) => {
        // While starting over, the edits wait for the answer, which gives the text they go on.
        if (state !== 'on') return;
        send({ type: 'edit', id, replicaId, version: edit.version, changes: edit.changes.toJSON() as unknown, origin: edit.origin });
        release();
      },
      apply: (changes, origin) => document.edit(changes, origin === AGENT ? AGENT : OTHER_WINDOW),
    });
    const unsubscribe = document.onDidChange(({ changes, origin }) => {
      if (origin !== OTHER_WINDOW && origin !== AGENT) replica.edit(changes);
    });
    return { replica, replicaId, unsubscribe };
  }

  function add({ id, key, text, version, details, windows }: UnsavedNote, held: boolean): Entry {
    const shared = shareDocument(key, text, () => show(entry));
    const entry: Entry = {
      id, key, formerKey: null, details, seen: details, detailsOnTheWay: 0, windows, held, shared, theirs: toDocumentText(text),
      ...connect(id, version, shared),
    };
    entries.set(id, entry);
    return entry;
  }

  /** Moves what was typed here since `base` onto the text the main process has. */
  function mergeOnto({ shared: { document }, replica, theirs }: Entry, base: Text) {
    if (document.text.eq(theirs)) return;
    const ours = difference(base, document.text);
    const change = difference(base, theirs);
    document.edit(change.map(ours, true), OTHER_WINDOW);
    replica.edit(ours.map(change));
  }

  /** Goes on with a note after starting over. */
  function resume(entry: Entry, note: UnsavedNote) {
    const { theirs: base, replica: { pending } } = entry;
    entry.unsubscribe();
    Object.assign(entry, connect(note.id, note.version, entry.shared));
    entry.theirs = toDocumentText(note.text);
    entry.windows = note.windows;
    if (!base.eq(entry.theirs)) mergeOnto(entry, base);
    else if (pending) entry.replica.edit(pending);
    if (entry.detailsOnTheWay > 0 || sameDetails(entry.details, note.details)) return;
    entry.details = note.details;
    if (entry.held) show(entry);
  }

  /** The note got unsaved text here. */
  function open(key: string, draft: Draft, held = true) {
    const { content, details } = splitDraft(draft);
    const id = crypto.randomUUID();
    const entry = add({ id, key, text: content, version: 0, details, windows: 1 }, held);
    // An editor here can be ahead of the workspace.
    entry.theirs = entry.shared.document.text;
    send({ type: 'open', id, key, text: textOf(entry), details });
  }

  /**
   * Takes over the unsaved text of a note from the main process. What was typed here since `base`, which is
   * what the text here started from, is moved onto it.
   */
  function join(note: UnsavedNote, base?: Text) {
    const entry = add(note, false);
    mergeOnto(entry, base ?? toDocumentText(entry.shared.held));
    if (shown.has(note.key)) hold(entry, shown.get(note.key));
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

  function setDetails(entry: Entry, details: UnsavedNoteDetails) {
    entry.details = details;
    entry.detailsOnTheWay += 1;
    send({ type: 'details', id: entry.id, details });
  }

  function isSettled(key: string, { title, content }: Draft) {
    const last = settled.get(key);
    return last !== undefined && title === last.title && toDocumentText(content).toString() === last.text;
  }

  /** Follows what the workspace has now. */
  function follow() {
    if (state === 'off') return;
    for (const [key, draft] of shown) {
      const entry = find(key);
      if (!entry && state === 'starting') {
        // The answer may have the note.
        if (!first.has(key)) first.set(key, draft?.content);
      } else if (!entry) {
        if (draft && !isSettled(key, draft)) open(key, draft);
      } else if (!entry.held) {
        hold(entry, draft);
      } else if (draft) {
        const { content, details } = splitDraft(draft);
        entry.shared.takeContent(content);
        if (sameDetails(details, entry.seen)) continue;
        entry.seen = details;
        if (!sameDetails(details, entry.details)) setDetails(entry, details);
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
      case 'not-kept':
      case 'agent-edited':
        // For whoever shows them. The text here stays as it is.
        return;
      case 'all':
        if (state === 'on') return;
        state = 'on';
        for (const entry of [...entries.values()]) if (!message.notes.some(({ id }) => id === entry.id)) forget(entry);
        for (const note of message.notes) {
          const entry = entries.get(note.id);
          if (entry) {
            resume(entry, note);
          } else {
            const base = first.get(note.key) ?? shown.get(note.key)?.baseContent;
            join(note, base === undefined ? undefined : toDocumentText(base));
          }
        }
        first.clear();
        follow();
        return;
      case 'opened': {
        const { note, edited } = message;
        // While starting over, the answer has it.
        if (state !== 'on' || entries.has(note.id)) return;
        // Both windows started typing at the same time, and the other one was first.
        const own = find(note.key);
        if (!own?.held) {
          if (own) forget(own);
          join(note);
        } else {
          entries.delete(own.id);
          own.unsubscribe();
          join(note, toDocumentText(own.details.baseContent ?? ''));
        }
        if (edited) handle(edited);
        return;
      }
      case 'edited': {
        const entry = entries.get(message.id);
        if (!entry) return;
        const changes = ChangeSet.fromJSON(message.changes);
        // Undo takes an agent's edit back here, or in another window, but never in two.
        const origin = message.undoIn === windowId ? AGENT : OTHER_WINDOW;
        entry.replica.receive({ version: message.version, changes, origin, replicaId: message.replicaId });
        entry.theirs = changes.apply(entry.theirs);
        return;
      }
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
        host.saved(saved);
        if (!entry) return;
        if (rest) {
          entry.details = rest;
          if (entry.held) show(entry);
        } else {
          // What was typed here meanwhile gets a new start, once the workspace has based it on the saved text.
          forget(entry);
        }
        return;
      }
    }
  }

  return {
    windowId,

    start,

    /** The window goes on alone. */
    stop,

    /** Whether the main process has the unsaved text of this window. */
    get isSharing() {
      return state !== 'off';
    },

    /** Whether it has it now. Not so while starting over after something went wrong. */
    get isInSync() {
      return state === 'on';
    },

    /** The notes with unsaved text, and how many windows have each one open. */
    list: () => [...entries.values()].map((entry) => ({ key: entry.key, draft: { ...entry.details, content: textOf(entry) }, windows: entry.windows })),

    /** Takes in a new note before a tab shows it. */
    open: (key: string, draft: Draft) => open(key, draft, false),

    receive(message: UnsavedNotesMessage) {
      if (state === 'off') return;
      try {
        handle(message);
        release();
      } catch (error) {
        // While starting over, the answer puts it right.
        if (state === 'starting') return;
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

    /**
     * Sees to it that the main process has everything typed so far, and then calls `ready`. Asks for a save only
     * then: edits wait for each other on their way. `draft` is what a tab has of the note, for one that is not
     * open yet. Of one that is, a tab can be a moment behind. `newTitle` is one the note is to be saved with.
     */
    sendAll(key: string, draft: Draft, newTitle: string | undefined, ready: () => void) {
      const entry = find(key);
      if (entry && newTitle !== undefined && newTitle !== entry.details.title) {
        setDetails(entry, { ...entry.details, title: newTitle });
        // One that can't be saved stays in the tab.
        show(entry);
      }
      waiters.push({ key, draft: entry ? null : draft, ready });
      release();
    },

    /** Whether another window has the note open too, so closing it here loses nothing. */
    isOpenElsewhere(key: string) {
      const entry = find(key);
      return entry !== undefined && entry.windows > (entry.held ? 1 : 0);
    },
  };
}
