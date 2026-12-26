import { ChangeSet } from '@codemirror/state';

import type { TextEdit } from '../plugin-api';
import { getUriScheme, type NoteProvider, type NoteProviders } from '../providers/note-provider';
import { parseResourceUri } from '../resource-uri';
import { toDocumentText } from './document';
import { toDocumentKey, toDraftKey, type NoteIdentity } from './document-key';
import type { SaveRequest, SaveResult } from './save-notes';
import type { OpenUnsavedText, UnsavedNoteDetails } from './unsaved-notes';

/**
 * Opens and edits any note without a window, for plugins (RFC 0001, Documents). An edit joins the note's
 * unsaved text when it has any. Otherwise it is saved at once, so it leaves nothing for the user to do.
 */

/** A note as it was opened. An edit comes with it, to say which text its positions are in. */
export type OpenedText = {
  title: string;
  text: string;
  /** Which unsaved text it is, or null when it was the saved one. */
  unsaved: { id: string; version: number } | null;
};

/** The note at a URI. A new note is kept nowhere yet. */
type Found = { draftKey: string; kept: { provider: NoteProvider; note: NoteIdentity } | null };

const CHANGED_MESSAGE = 'The note has changed since it was opened. Open it again.';
/** No window has this workspace, so each one takes in the save as another's. */
const NO_WORKSPACE = 'plugins';

/** Compares as documents do, whatever the lines end with. */
const isSameText = (content: string, text: string) => toDocumentText(content).eq(toDocumentText(text));

export function createNoteOpener({ notes, providers, save }: {
  notes: {
    peek: (draftKey: string) => OpenUnsavedText | null;
    edit: (id: string, version: number, edits: TextEdit[], origin: string) => void;
  };
  providers: NoteProviders;
  save: (request: SaveRequest) => Promise<SaveResult>;
}) {
  async function find(uri: string): Promise<Found> {
    const ref = parseResourceUri(uri);
    if (ref?.scheme === 'draft') return { draftKey: `draft:${ref.draftId}`, kept: null };
    const provider = providers.get(getUriScheme(uri));
    const note = await provider?.find(uri);
    if (!provider || !note) throw new Error(`There is no note at ${uri}.`);
    return { draftKey: toDraftKey(note), kept: { provider, note } };
  }

  async function readSaved(uri: string, kept: Found['kept']) {
    // A new note that was saved or discarded has another address or none.
    if (!kept) throw new Error(`There is no note at ${uri}.`);
    const { provider, note } = kept;
    const { title, content, revision } = await provider.read(note);
    return { title, content, target: { note, ...(revision ? { revision } : {}) } };
  }

  const toOpenedText = ({ id, version, title, text }: OpenUnsavedText): OpenedText => ({ title, text, unsaved: { id, version } });

  return {
    /** What there is of a note, for one that goes on to edit it: its unsaved text, and how to read the saved one. */
    async look(uri: string) {
      const { draftKey, kept } = await find(uri);
      return {
        draftKey,
        peek: () => notes.peek(draftKey),
        async read() {
          const { title, content, target: { revision } } = await readSaved(uri, kept);
          const details: UnsavedNoteDetails = { title, baseTitle: title, baseContent: content, ...(revision ? { baseRevision: revision } : {}) };
          return { text: toDocumentText(content).toString(), details };
        },
      };
    },

    async open(uri: string): Promise<OpenedText> {
      const { draftKey, kept } = await find(uri);
      const unsaved = notes.peek(draftKey);
      if (unsaved) return toOpenedText(unsaved);
      const { title, content } = await readSaved(uri, kept);
      return { title, text: toDocumentText(content).toString(), unsaved: null };
    },

    /** Saves a note's unsaved text. Says false when it has none. */
    async save(uri: string): Promise<boolean> {
      const { draftKey, kept } = await find(uri);
      const unsaved = notes.peek(draftKey);
      if (!unsaved) return false;
      if (!kept) throw new Error('A new note has no place yet.');
      const result = await save({ key: unsaved.key, target: { note: kept.note } });
      if (result.status === 'changed') throw new Error('The note has changed where it is kept, so nothing was saved. The user has to compare both in HackDesk.');
      return result.saved !== null;
    },

    /** Edits a note as it was `opened`, and gives it as it is then. `origin` says who does it. */
    async edit(uri: string, opened: OpenedText, edits: TextEdit[], origin: string): Promise<OpenedText> {
      const { draftKey, kept } = await find(uri);
      const unsaved = notes.peek(draftKey);
      if (unsaved) {
        if (opened.unsaved?.id === unsaved.id) notes.edit(unsaved.id, opened.unsaved.version, edits, origin);
        else if (unsaved.text === opened.text) notes.edit(unsaved.id, unsaved.version, edits, origin);
        else throw new Error(CHANGED_MESSAGE);
        return toOpenedText(notes.peek(draftKey)!);
      }

      const { title, content, target } = await readSaved(uri, kept);
      if (!isSameText(content, opened.text)) throw new Error(CHANGED_MESSAGE);
      const before = toDocumentText(content);
      const after = ChangeSet.of(edits, before.length).apply(before);
      const edited: OpenedText = { title, text: after.toString(), unsaved: null };
      if (after.eq(before)) return edited;
      const result = await save({
        key: toDocumentKey(NO_WORKSPACE, draftKey),
        target,
        own: { text: edited.text, details: { title, baseTitle: title, baseContent: content } },
        byPlugin: true,
      });
      if (result.status === 'changed') throw new Error(CHANGED_MESSAGE);
      return edited;
    },
  };
}

export type NoteOpener = ReturnType<typeof createNoteOpener>;
