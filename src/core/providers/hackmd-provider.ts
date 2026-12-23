import type { DocumentSummary, RepositoryValue } from '@/lib/electron-api';
import { HACKMD_NOTE_UNCHECKED_MESSAGE } from '@/lib/note-errors';

import type { NoteIdentity } from '../documents/document-key';
import { formatResourceUri, parseResourceUri } from '../resource-uri';
import type { BaseNote, NoteProvider, WrittenNote } from './note-provider';

/** What HackMD is asked for. */
export type HackmdNotes = {
  read: (note: NoteIdentity) => Promise<RepositoryValue<DocumentSummary>>;
  /** Null when the note is still the one `etag` names. */
  readIfChanged: (note: NoteIdentity, etag: string) => Promise<DocumentSummary | null>;
  write: (note: NoteIdentity, input: { title: string; content: string }) => Promise<DocumentSummary>;
  create: (teamPath: string | null, input: { title: string; content: string; parentFolderId?: string }) => Promise<DocumentSummary>;
};

const messageOf = (error: unknown) => (error instanceof Error ? ` ${error.message}` : '');

const toUri = ({ id, teamPath }: NoteIdentity) => formatResourceUri({ scheme: 'hackmd', noteId: id, teamPath: teamPath ?? null });

function toWritten(document: DocumentSummary, content: string): WrittenNote {
  const { id, title } = document;
  const teamPath = document.teamPath ?? null;
  return {
    note: { id, teamPath },
    uri: toUri({ id, teamPath }),
    title,
    saved: { kind: 'hackmd', document: { ...document, content: document.content ?? content } },
  };
}

/** HackMD's notes. A workspace is a team's path, or null for My Workspace. A revision is a note's ETag. */
export function createHackmdProvider(hackmd: HackmdNotes): NoteProvider {
  /** HackMD has no write with a condition, so this comes just before it. */
  async function findChanged(note: NoteIdentity, content: string, base: BaseNote) {
    let latest: DocumentSummary | null;
    // With the ETag, HackMD needn't send a note that hasn't changed.
    if (typeof base.revision === 'string') {
      latest = await hackmd.readIfChanged(note, base.revision).catch((error: unknown) => {
        throw new Error(`${HACKMD_NOTE_UNCHECKED_MESSAGE}${messageOf(error)}`);
      });
    } else {
      const result = await hackmd.read(note);
      if (result.source !== 'remote') throw new Error(`${HACKMD_NOTE_UNCHECKED_MESSAGE}${result.source === 'error' ? ` ${result.error}` : ''}`);
      latest = result.data;
    }
    return latest && latest.content !== base.content && latest.content !== content ? latest : null;
  }

  return {
    async find(uri) {
      const ref = parseResourceUri(uri);
      return ref?.scheme === 'hackmd' ? { id: ref.noteId, teamPath: ref.teamPath } : null;
    },
    getUri: async (note) => toUri(note),
    async read(note) {
      const result = await hackmd.read(note);
      if (result.source === 'error') throw new Error(result.error);
      const { title, content, etag } = result.data;
      return { title, content, ...(etag ? { revision: etag } : {}) };
    },
    async write(note, { title, content, base }) {
      const changed = await findChanged(note, content, base);
      return changed ? { changed } : toWritten(await hackmd.write(note, { title, content }), content);
    },
    async create({ workspace, folder }, { title, content }) {
      return toWritten(await hackmd.create(workspace, { title, content, ...(folder ? { parentFolderId: folder } : {}) }), content);
    },
  };
}
