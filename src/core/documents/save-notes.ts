import type { DocumentSummary, RepositoryValue } from '@/lib/electron-api';
import { LOCAL_VAULT_TEAM_PATH, type LocalRevision, type LocalVaultDocumentMutationResult } from '@/lib/local-vault';
import { HACKMD_NOTE_UNCHECKED_MESSAGE, LOCAL_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';

import { parseDocumentKey, toSavedNoteKey, type NoteIdentity } from './document-key';
import { deriveNoteTitle } from './note-title';
import type { NoteToSave, SavedText, UnsavedNoteDetails, UnsavedText } from './unsaved-notes';

/**
 * Saves notes in the main process (RFC 0001, Documents), for every window. One note is saved once at a time.
 * A save that has waited writes the text the note has when its turn comes, so it can't put an older text over
 * a newer one, and the window that asked may close meanwhile.
 */

/** A saved note, as the place that keeps it returned it. */
export type SavedNote =
  | { kind: 'hackmd'; document: DocumentSummary }
  | { kind: 'vault' } & LocalVaultDocumentMutationResult;

/** The saved note to write, or where to make a new one. */
export type SaveTarget =
  /** `etag` is of the copy the text started from. With it, HackMD needn't send a note that hasn't changed. */
  | { kind: 'hackmd'; note: NoteIdentity; etag?: string }
  | { kind: 'vault'; noteId: string }
  | { kind: 'new-in-hackmd'; teamPath: string | null; parentFolderId?: string }
  /** Names its folder: the active one is that of the window which last opened one. */
  | { kind: 'new-in-vault'; vaultId: string; parentPath: string | null };

export type SaveRequest = {
  key: string;
  target: SaveTarget;
  /** The text, from a window that doesn't share it. */
  own?: { text: string; details: UnsavedNoteDetails };
  /** Plugins don't hear of it: one that edits a note after each save would never end. */
  byPlugin?: true;
};

export type SaveResult =
  /** `saved` is null when there was nothing to write any more. */
  | { status: 'saved'; saved: SavedText | null }
  /** Someone changed the note on HackMD since, and nothing was written. */
  | { status: 'changed'; latest: DocumentSummary };

/** Where notes are kept. */
export type NotePlaces = {
  hackmd: {
    read: (note: NoteIdentity) => Promise<RepositoryValue<DocumentSummary>>;
    /** Null when the note is still the one `etag` names. */
    readIfChanged: (note: NoteIdentity, etag: string) => Promise<DocumentSummary | null>;
    write: (note: NoteIdentity, input: { title: string; content: string }) => Promise<DocumentSummary>;
    create: (teamPath: string | null, input: { title: string; content: string; parentFolderId?: string }) => Promise<DocumentSummary>;
  };
  vault: {
    /** Fails when the file is no longer `expectedRevision`, unless it has this very text. */
    write: (input: { noteId: string; title?: string; content: string; expectedRevision: LocalRevision }) => Promise<LocalVaultDocumentMutationResult>;
    create: (input: { title: string; content: string; vaultId: string; parentPath: string | null }) => Promise<LocalVaultDocumentMutationResult>;
  };
};

/** What plugins do as notes are saved. Neither may fail. */
export type SaveEvents = {
  /** Comes before the text is read. `look` gives the note as it is each time. */
  willSave: (request: Pick<SaveRequest, 'key' | 'target'>, look: () => NoteToSave | null) => Promise<void>;
  didSave: (saved: SavedText) => void;
};

const messageOf = (error: unknown) => (error instanceof Error ? ` ${error.message}` : '');

function identityOf(saved: SavedNote): NoteIdentity {
  return saved.kind === 'vault' ? { id: saved.document.id, teamPath: LOCAL_VAULT_TEAM_PATH } : saved.document;
}

export function createNoteSaver({ notes, places: { hackmd, vault }, events }: {
  notes: {
    find: (key: string) => UnsavedText | null;
    look: (key: string) => NoteToSave | null;
    saved: (id: string | null, saved: SavedText) => void;
  };
  places: NotePlaces;
  events?: SaveEvents;
}) {
  /** By note, whichever workspace saves it. */
  const queues = new Map<string, Promise<unknown>>();
  /** The new notes that have been saved. A window can ask again before it knows. */
  const made = new Map<string, { key: string; target: SaveTarget }>();

  /** Never writes over a newer note. HackMD has no write with a condition, so this comes just before it. */
  async function findChanged(note: NoteIdentity, etag: string | undefined, { text, details }: UnsavedText) {
    let latest: DocumentSummary | null;
    if (etag) {
      latest = await hackmd.readIfChanged(note, etag).catch((error: unknown) => {
        throw new Error(`${HACKMD_NOTE_UNCHECKED_MESSAGE}${messageOf(error)}`);
      });
    } else {
      const result = await hackmd.read(note);
      if (result.source !== 'remote') throw new Error(`${HACKMD_NOTE_UNCHECKED_MESSAGE}${result.source === 'error' ? ` ${result.error}` : ''}`);
      latest = result.data;
    }
    // An earlier save may have been written although its answer never came.
    return latest && latest.content !== details.baseContent && latest.content !== text ? latest : null;
  }

  async function write(target: SaveTarget, unsaved: UnsavedText): Promise<SavedNote | { changed: DocumentSummary }> {
    const { text, details } = unsaved;
    const title = details.title.trim() || 'Untitled';
    switch (target.kind) {
      case 'hackmd': {
        const changed = await findChanged(target.note, target.etag, unsaved);
        if (changed) return { changed };
        const document = await hackmd.write(target.note, { title, content: text });
        return { kind: 'hackmd', document: { ...document, content: document.content ?? text } };
      }
      case 'vault': {
        if (!details.baseRevision) throw new Error(LOCAL_NOTE_CHANGED_MESSAGE);
        const isRenamed = details.baseTitle !== undefined && title !== details.baseTitle;
        return { kind: 'vault', ...await vault.write({
          noteId: target.noteId, ...(isRenamed ? { title } : {}), content: text, expectedRevision: details.baseRevision,
        }) };
      }
      case 'new-in-hackmd': {
        const { teamPath, parentFolderId } = target;
        const document = await hackmd.create(teamPath, {
          title: deriveNoteTitle(details.title, text), content: text, ...(parentFolderId ? { parentFolderId } : {}),
        });
        return { kind: 'hackmd', document: { ...document, content: document.content ?? text } };
      }
      case 'new-in-vault': {
        const { vaultId, parentPath } = target;
        return { kind: 'vault', ...await vault.create({ title: deriveNoteTitle(details.title, text), content: text, vaultId, parentPath }) };
      }
    }
  }

  async function saveNow({ key, target, own, byPlugin }: SaveRequest): Promise<SaveResult> {
    const already = made.get(key);
    if (already) return save({ key: already.key, target: already.target, own });
    // A window's own text is not for plugins: the window would not hear of what they change.
    if (events && !own && notes.find(key)) await events.willSave({ key, target }, () => notes.look(key));
    const unsaved = own ? { id: null, ...own } : notes.find(key);
    if (!unsaved) return { status: 'saved', saved: null };

    const result = await write(target, unsaved);
    if ('changed' in result) return { status: 'changed', latest: result.changed };

    const isNew = target.kind === 'new-in-hackmd' || target.kind === 'new-in-vault';
    const nextKey = isNew ? toSavedNoteKey(key, identityOf(result)) : key;
    if (isNew) {
      made.set(key, { key: nextKey, target: result.kind === 'vault'
        ? { kind: 'vault', noteId: result.document.id }
        : { kind: 'hackmd', note: { id: result.document.id, teamPath: result.document.teamPath ?? null } } });
    }
    const title = isNew ? result.document.title.trim() || 'Untitled' : unsaved.details.title;
    const saved: SavedText = {
      key,
      nextKey,
      title: unsaved.details.title,
      text: unsaved.text,
      details: { title, baseTitle: title, baseContent: unsaved.text, ...(result.kind === 'vault' ? { baseRevision: result.document.revision } : {}) },
      note: result,
    };
    notes.saved(unsaved.id, saved);
    if (!byPlugin) events?.didSave(saved);
    return { status: 'saved', saved };
  }

  function save(request: SaveRequest): Promise<SaveResult> {
    const note = parseDocumentKey(request.key)[1];
    const last = queues.get(note) ?? Promise.resolve();
    const next = last.then(() => saveNow(request));
    const settled = next.catch(() => undefined).then(() => {
      if (queues.get(note) === settled) queues.delete(note);
    });
    queues.set(note, settled);
    return next;
  }

  return {
    save,
    /** Waits for the saves that are running, or gives null when there are none. */
    finish: (): Promise<unknown> | null => (queues.size > 0 ? Promise.all(queues.values()) : null),
  };
}
