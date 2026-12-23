import { ChangeSet } from '@codemirror/state';

import { LOCAL_VAULT_TEAM_PATH, type LocalDocument } from '@/lib/local-vault';

import type { TextEdit } from '../plugin-api';
import { parseResourceUri } from '../resource-uri';
import { toDocumentText } from './document';
import { getNoteIdentityKey, toDocumentKey } from './document-key';
import type { NotePlaces, SaveRequest, SaveResult, SaveTarget } from './save-notes';
import type { OpenUnsavedText } from './unsaved-notes';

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

/** What this reads from the places notes are kept. */
export type ReadablePlaces = {
  hackmd: Pick<NotePlaces['hackmd'], 'read'>;
  vault: {
    /** The id of the note in a file, or null when there is none. */
    find: (file: { vaultId: string; relativePath: string }) => Promise<string | null>;
    read: (noteId: string) => Promise<LocalDocument>;
  };
};

const CHANGED_MESSAGE = 'The note has changed since it was opened. Open it again.';
/** No window has this workspace, so each one takes in the save as another's. */
const NO_WORKSPACE = 'plugins';

/** Compares as documents do, whatever the lines end with. */
const isSameText = (content: string, text: string) => toDocumentText(content).eq(toDocumentText(text));

export function createNoteOpener({ notes, places: { hackmd, vault }, save }: {
  notes: {
    peek: (draftKey: string) => OpenUnsavedText | null;
    edit: (id: string, version: number, edits: TextEdit[], origin: string) => void;
  };
  places: ReadablePlaces;
  save: (request: SaveRequest) => Promise<SaveResult>;
}) {
  async function find(uri: string): Promise<{ draftKey: string; target: SaveTarget | null }> {
    const ref = parseResourceUri(uri);
    switch (ref?.scheme) {
      case 'hackmd': {
        const note = { id: ref.noteId, teamPath: ref.teamPath };
        return { draftKey: `note:${getNoteIdentityKey(note)}`, target: { kind: 'hackmd', note } };
      }
      case 'vault': {
        const noteId = await vault.find({ vaultId: ref.vaultId, relativePath: ref.path });
        if (noteId === null) break;
        return { draftKey: `note:${getNoteIdentityKey({ id: noteId, teamPath: LOCAL_VAULT_TEAM_PATH })}`, target: { kind: 'vault', noteId } };
      }
      case 'draft':
        return { draftKey: `draft:${ref.draftId}`, target: null };
      case undefined:
    }
    throw new Error(`There is no note at ${uri}.`);
  }

  async function readSaved(uri: string, target: SaveTarget | null) {
    if (target?.kind === 'vault') {
      const { title, content, revision } = await vault.read(target.noteId);
      return { title, content, target, baseRevision: revision };
    }
    if (target?.kind === 'hackmd') {
      const result = await hackmd.read(target.note);
      if (result.source === 'error') throw new Error(result.error);
      const { title, content, etag } = result.data;
      return { title, content, target: { ...target, ...(etag ? { etag } : {}) } };
    }
    // A new note that was saved or discarded has another address or none.
    throw new Error(`There is no note at ${uri}.`);
  }

  const toOpenedText = ({ id, version, title, text }: OpenUnsavedText): OpenedText => ({ title, text, unsaved: { id, version } });

  return {
    async open(uri: string): Promise<OpenedText> {
      const { draftKey, target } = await find(uri);
      const unsaved = notes.peek(draftKey);
      if (unsaved) return toOpenedText(unsaved);
      const { title, content } = await readSaved(uri, target);
      return { title, text: toDocumentText(content).toString(), unsaved: null };
    },

    /** Edits a note as it was `opened`, and gives it as it is then. `origin` says who does it. */
    async edit(uri: string, opened: OpenedText, edits: TextEdit[], origin: string): Promise<OpenedText> {
      const { draftKey, target } = await find(uri);
      const unsaved = notes.peek(draftKey);
      if (unsaved) {
        if (opened.unsaved?.id === unsaved.id) notes.edit(unsaved.id, opened.unsaved.version, edits, origin);
        else if (unsaved.text === opened.text) notes.edit(unsaved.id, unsaved.version, edits, origin);
        else throw new Error(CHANGED_MESSAGE);
        return toOpenedText(notes.peek(draftKey)!);
      }

      const { title, content, target: savedTarget, ...base } = await readSaved(uri, target);
      if (!isSameText(content, opened.text)) throw new Error(CHANGED_MESSAGE);
      const before = toDocumentText(content);
      const after = ChangeSet.of(edits, before.length).apply(before);
      const edited: OpenedText = { title, text: after.toString(), unsaved: null };
      if (after.eq(before)) return edited;
      const result = await save({
        key: toDocumentKey(NO_WORKSPACE, draftKey),
        target: savedTarget,
        own: { text: edited.text, details: { title, baseTitle: title, baseContent: content, ...base } },
        byPlugin: true,
      });
      if (result.status === 'changed') throw new Error(CHANGED_MESSAGE);
      return edited;
    },
  };
}

export type NoteOpener = ReturnType<typeof createNoteOpener>;
