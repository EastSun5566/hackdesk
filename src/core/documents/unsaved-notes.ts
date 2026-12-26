import { ChangeSet, type ChangeSpec } from '@codemirror/state';

import { AGENT, createAgentEdits, type AgentEdit } from './agent-edits';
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
  baseRevision?: string;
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
export type KeptNote = Pick<UnsavedNote, 'id' | 'key' | 'text' | 'details'> & {
  /** What agents changed in it. `opened` when it was opened for an agent, and not by the user. */
  agent?: { edits: AgentEdit[]; opened: boolean };
};

/** Who an agent's edit is for. */
export type AgentEditTarget = {
  /** The window where Undo takes it back, if the note is open there. */
  windowId: string | null;
  /** The note was opened for this. */
  opened: boolean;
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
export type OpenUnsavedText = { id: string; key: string; version: number; title: string; text: string };

/** A note as it is before a save, to change it. */
export type NoteToSave = {
  title: string;
  text: string;
  /** Positions are in `text`. `origin` says who does it. */
  edit: (edits: TextEdit[], origin: string) => void;
};

/** A note without and with what agents changed. */
export type AgentComparison = { before: string; after: string };

export type UnsavedNotesRequest =
  | { type: 'start'; windowId: string }
  | { type: 'open'; id: string; key: string; text: string; details: UnsavedNoteDetails }
  | { type: 'edit'; id: string; replicaId: string; version: number; changes: unknown; origin: string }
  | { type: 'details'; id: string; details: UnsavedNoteDetails }
  | { type: 'hold'; id: string }
  | { type: 'leave'; id: string }
  /** The text is no longer wanted. `version` is the last one the window's replica heard of. */
  | { type: 'discard'; id: string; replicaId: string; version: number };

type UnsavedNoteEdited = {
  type: 'edited'; id: string; version: number; changes: unknown; origin: string; replicaId: string | null;
  /** The one window where Undo takes this back. Without it, that is the window it was typed in. */
  undoIn?: string;
};

export type UnsavedNotesMessage =
  | { type: 'all'; notes: UnsavedNote[] }
  /** `edited` is an agent's edit, for which the note got unsaved text. */
  | { type: 'opened'; note: UnsavedNote; edited?: UnsavedNoteEdited }
  | UnsavedNoteEdited
  | { type: 'details'; id: string; details: UnsavedNoteDetails; windowId: string }
  | { type: 'windows'; id: string; windows: number }
  | { type: 'closed'; id: string }
  /** The notes, by key, that could not be written to disk. */
  | { type: 'not-kept'; keys: string[] }
  /** The notes, by key, that have edits by an agent the user hasn't saved, undone or kept. */
  | { type: 'agent-edited'; keys: string[] }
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
  agent: ReturnType<typeof createAgentEdits>;
  /** What agents changed since a save read the text, which is all that is left once that save is done. */
  agentSinceRead: ReturnType<typeof createAgentEdits> | null;
  /** Whether it was opened for an agent. */
  openedForAgent: boolean;
  /** The window where Undo takes back what agents did. */
  undoIn: string | null;
};

/** Edits the main process makes itself are nobody's replica's. */
const MAIN = '';
/** The origin of taking back what agents did. */
const AGENT_UNDO = 'agent-undo';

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
  let agentEdited: string[] = [];

  const describe = ({ id, key, details, document, windows }: Entry): UnsavedNote => ({
    id, key, details, text: document.text.toString(), version: document.version, windows: windows.size,
  });
  const byKey = (key: string) => [...entries.values()].find((entry) => entry.key === key);

  /** Tells the windows which notes agents edited, when that changed. */
  function tellAgentEdited() {
    const keys = [...entries.values()].filter(({ agent }) => agent.edits.length > 0).map(({ key }) => key);
    if (keys.length === agentEdited.length && keys.every((key, index) => key === agentEdited[index])) return;
    agentEdited = keys;
    send(null, { type: 'agent-edited', keys });
  }

  function add({ id, key, text, details, agent }: KeptNote, windows: string[], tell = (message: UnsavedNoteEdited) => send(null, message)) {
    const document = createDocument(text);
    const entry: Entry = {
      id, key, details, document, windows: new Set(windows), editedBy: new Map(),
      agent: createAgentEdits(agent?.edits), agentSinceRead: null, openedForAgent: agent?.opened ?? false, undoIn: null,
    };
    let before = document.text;
    document.onDidChange(({ version, changes, origin, replicaId }) => {
      entry.agent.follow(before, changes, origin);
      entry.agentSinceRead?.follow(before, changes, origin);
      before = document.text;
      entry.editedBy.set(replicaId ?? MAIN, version);
      const undoIn = origin === AGENT || origin === AGENT_UNDO ? entry.undoIn : null;
      tell({ type: 'edited', id, version, changes: changes.toJSON(), origin, replicaId, ...(undoIn === null ? {} : { undoIn }) });
      tellAgentEdited();
      onDidChange(id);
    });
    entries.set(id, entry);
    return entry;
  }

  /** The window where Undo takes back what agents did: always the same one, or two of them could put a text back twice. */
  function chooseUndoWindow({ undoIn, windows }: Entry, asked: string | null) {
    if (undoIn !== null && windows.has(undoIn)) return undoIn;
    return asked !== null && (windows.has(asked) || windows.size === 0) ? asked : [...windows][0] ?? null;
  }

  function editForAgent(entry: Entry, edits: ChangeSpec, { windowId, opened }: AgentEditTarget) {
    entry.undoIn = chooseUndoWindow(entry, windowId);
    entry.openedForAgent ||= opened;
    entry.document.edit(edits, AGENT);
  }

  function forgetAgent(entry: Entry) {
    entry.agent.clear();
    entry.agentSinceRead?.clear();
    entry.openedForAgent = false;
    entry.undoIn = null;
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
    tellAgentEdited();
    onDidChange(id);
  }

  /** What to keep of the note, or null when it is gone or not worth keeping. */
  function read(id: string): Omit<KeptNote, 'id'> | null {
    const entry = entries.get(id);
    if (!entry || !isWorthKeeping(entry)) return null;
    const { key, document, details, agent: { edits }, openedForAgent } = entry;
    return { key, text: document.text.toString(), details, ...(edits.length > 0 ? { agent: { edits: [...edits], opened: openedForAgent } } : {}) };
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

  /** For a save: what there is to save of a note, or null when it is the saved one. A new note can be saved without any text. */
  function find(key: string): UnsavedText | null {
    const entry = byKey(key);
    if (!entry) return null;
    entry.agentSinceRead = createAgentEdits();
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
    return entry ? { id: entry.id, key: entry.key, version: entry.document.version, title: entry.details.title, text: entry.document.text.toString() } : null;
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
        const isAnother = entry.id !== id && saved.key === saved.nextKey;
        rest = id === null || isAnother ? entry.details : { ...saved.details, title: title === saved.title ? saved.details.title : title };
        entry.key = saved.nextKey;
        entry.details = rest;
        if (entry.id === id && entry.agentSinceRead) {
          entry.agent = entry.agentSinceRead;
          entry.agentSinceRead = null;
          entry.openedForAgent = false;
        }
      }
      onDidChange(entry.id);
    }
    send(null, { type: 'saved', id: entry?.id ?? null, saved, rest });
    tellAgentEdited();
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

    /** Gives a note unsaved text with an agent's edits of `text`. It must have none yet. */
    startForAgent({ key, text, details }: Omit<KeptNote, 'id' | 'agent'>, edits: ChangeSpec, target: AgentEditTarget) {
      if (byKey(key)) throw new Error('The note has unsaved text.');
      // Both at once: a window that showed the text without the edit would take it for the saved one.
      let first: UnsavedNoteEdited | null = null;
      let isTold = false;
      const entry = add({ id: crypto.randomUUID(), key, text, details }, [], (message) => {
        if (isTold) send(null, message);
        else first = message;
      });
      const note = describe(entry);
      editForAgent(entry, edits, target);
      isTold = true;
      send(null, { type: 'opened', note, ...(first ? { edited: first } : {}) });
    },

    /** Edits a note's unsaved text for an agent. Positions are in the text as it is now. */
    editForAgent(id: string, edits: ChangeSpec, target: AgentEditTarget) {
      const entry = entries.get(id);
      if (!entry) throw new Error('The note has no unsaved text.');
      editForAgent(entry, edits, target);
    },

    /** How many notes that were opened for an agent wait for the user. */
    countOpenedForAgent: () => [...entries.values()].filter(({ agent, openedForAgent }) => openedForAgent && agent.edits.length > 0).length,

    /** A note without and with what agents changed, or null when they changed nothing. */
    compareAgentEdits(key: string): AgentComparison | null {
      const entry = byKey(key);
      if (!entry || entry.agent.edits.length === 0) return null;
      const { document: { text }, agent } = entry;
      return { before: ChangeSet.of(agent.undo(), text.length).apply(text).toString(), after: text.toString() };
    },

    /** Takes back what agents changed. Says whether some of it stays, because the user changed it since. */
    undoAgentEdits(key: string, windowId: string | null): { isPartlyChanged: boolean } {
      const entry = byKey(key);
      if (!entry) return { isPartlyChanged: false };
      const { isPartlyChanged } = entry.agent;
      entry.undoIn = chooseUndoWindow(entry, windowId);
      entry.document.edit(entry.agent.undo(), AGENT_UNDO);
      forgetAgent(entry);
      tellAgentEdited();
      onDidChange(entry.id);
      return { isPartlyChanged };
    },

    /** The user is fine with what agents changed. */
    dismissAgentEdits(key: string) {
      const entry = byKey(key);
      if (!entry) return;
      forgetAgent(entry);
      tellAgentEdited();
      onDidChange(entry.id);
    },

    /** Takes in what was kept from the last time. */
    restore(notes: KeptNote[]) {
      for (const note of notes) add(note, []);
      agentEdited = [...entries.values()].filter(({ agent }) => agent.edits.length > 0).map(({ key }) => key);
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
        if (agentEdited.length > 0) send(windowId, { type: 'agent-edited', keys: agentEdited });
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
