import type { DocumentSummary } from '@/lib/electron-api';

import type { PluginDocument } from '../plugin-api';
import type { NewNotePlace, NoteProviders, Revision, WrittenNote } from '../providers/note-provider';
import { formatResourceUri } from '../resource-uri';
import { parseDocumentKey, toSavedNoteKey, type NoteIdentity } from './document-key';
import { deriveNoteTitle } from './note-title';
import type { NoteToSave, SavedText, UnsavedNoteDetails, UnsavedText } from './unsaved-notes';

/**
 * Saves notes in the main process (RFC 0001, Documents), for every window. One note is saved once at a time.
 * A save that has waited writes the text the note has when its turn comes, so it can't put an older text over
 * a newer one, and the window that asked may close meanwhile.
 */

/** The saved note to write, or where to make a new one. `scheme` says which provider keeps it. */
export type SaveTarget = { scheme: string } & (
  /** `revision` is of the copy the text started from, unless the text says so itself. */
  | { note: NoteIdentity; revision?: Revision }
  | NewNotePlace
);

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
  /** Someone changed the note where it is kept, and nothing was written. */
  | { status: 'changed'; latest: DocumentSummary };

/** What plugins do as notes are saved. Neither may fail. */
export type SaveEvents = {
  /** Comes before the text is read. `getUri` says where the note is, or null, and `look` gives it as it is each time. */
  willSave: (getUri: () => Promise<string | null>, look: () => NoteToSave | null) => Promise<void>;
  didSave: (note: PluginDocument) => void;
};

export function createNoteSaver({ notes, providers, events }: {
  notes: {
    find: (key: string) => UnsavedText | null;
    look: (key: string) => NoteToSave | null;
    saved: (id: string | null, saved: SavedText) => void;
  };
  providers: NoteProviders;
  events?: SaveEvents;
}) {
  /** By note, whichever workspace saves it. */
  const queues = new Map<string, Promise<unknown>>();
  /** The new notes that have been saved. A window can ask again before it knows. */
  const made = new Map<string, { key: string; target: SaveTarget }>();

  function getProvider({ scheme }: SaveTarget) {
    const provider = providers.get(scheme);
    if (!provider) throw new Error(`HackDesk has nowhere to save notes at ${scheme}://.`);
    return provider;
  }

  async function getUri(key: string, target: SaveTarget) {
    return 'note' in target
      ? getProvider(target).getUri(target.note)
      : formatResourceUri({ scheme: 'draft', draftId: parseDocumentKey(key)[1].replace(/^draft:/, '') });
  }

  async function write(target: SaveTarget, { text, details }: UnsavedText): Promise<WrittenNote | { changed: DocumentSummary }> {
    const provider = getProvider(target);
    if (!('note' in target)) return provider.create(target, { title: deriveNoteTitle(details.title, text), content: text });
    return provider.write(target.note, {
      title: details.title.trim() || 'Untitled',
      content: text,
      base: { title: details.baseTitle, content: details.baseContent, revision: details.baseRevision ?? target.revision },
    });
  }

  async function saveNow({ key, target, own, byPlugin }: SaveRequest): Promise<SaveResult> {
    const already = made.get(key);
    if (already) return save({ key: already.key, target: already.target, own });
    // A window's own text is not for plugins: the window would not hear of what they change.
    if (events && !own && notes.find(key)) await events.willSave(() => getUri(key, target), () => notes.look(key));
    const unsaved = own ? { id: null, ...own } : notes.find(key);
    if (!unsaved) return { status: 'saved', saved: null };

    const result = await write(target, unsaved);
    if ('changed' in result) return { status: 'changed', latest: result.changed };

    const isNew = !('note' in target);
    const nextKey = isNew ? toSavedNoteKey(key, result.note) : key;
    if (isNew) made.set(key, { key: nextKey, target: { scheme: target.scheme, note: result.note } });
    const title = isNew ? result.title.trim() || 'Untitled' : unsaved.details.title;
    const saved: SavedText = {
      key,
      nextKey,
      title: unsaved.details.title,
      text: unsaved.text,
      details: { title, baseTitle: title, baseContent: unsaved.text, ...(result.revision ? { baseRevision: result.revision } : {}) },
      note: result.saved,
    };
    notes.saved(unsaved.id, saved);
    if (!byPlugin) events?.didSave({ uri: result.uri, title, text: unsaved.text });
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
