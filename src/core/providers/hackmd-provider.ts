import type { CreateFolderInput, DocumentSummary, FolderOrder, FolderSummary, NoteSummary, RepositoryValue, UpdateFolderInput } from '@/lib/electron-api';
import { HACKMD_NOTE_UNCHECKED_MESSAGE } from '@/lib/note-errors';

import type { NoteIdentity } from '../documents/document-key';
import { formatResourceUri, parseResourceUri } from '../resource-uri';
import { orderFolders, placeFolder } from './folder-order';
import type { BaseNote, FolderMove, NoteProvider, WrittenNote } from './note-provider';

/** What HackMD is asked for. */
export type HackmdNotes = {
  listNotes: (teamPath: string | null, signal?: AbortSignal) => Promise<RepositoryValue<NoteSummary[]>>;
  /** By name. */
  listFolders: (teamPath: string | null, signal?: AbortSignal) => Promise<RepositoryValue<FolderSummary[]>>;
  read: (note: NoteIdentity) => Promise<RepositoryValue<DocumentSummary>>;
  /** Null when the note is still the one `etag` names. */
  readIfChanged: (note: NoteIdentity, etag: string) => Promise<DocumentSummary | null>;
  write: (note: NoteIdentity, input: { title: string; content: string }) => Promise<DocumentSummary>;
  create: (teamPath: string | null, input: { title: string; content: string; parentFolderId?: string }) => Promise<DocumentSummary>;
  move: (note: NoteIdentity, parentFolderId: string | null) => Promise<DocumentSummary>;
  remove: (note: NoteIdentity) => Promise<void>;
  createFolder: (teamPath: string | null, input: CreateFolderInput) => Promise<{ id: string }>;
  updateFolder: (teamPath: string | null, folderId: string, input: UpdateFolderInput) => Promise<{ id: string }>;
  removeFolder: (teamPath: string | null, folderId: string) => Promise<void>;
  readFolderOrder: (teamPath: string | null, signal?: AbortSignal) => Promise<RepositoryValue<FolderOrder>>;
  writeFolderOrder: (teamPath: string | null, order: FolderOrder) => Promise<void>;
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

  async function moveFolder(workspace: string | null, folder: string, move: FolderMove) {
    if (move.from !== move.to) await hackmd.updateFolder(workspace, folder, { parentFolderId: move.to });
    if (!move.siblings) return;
    // HackMD takes the order of every folder at once, so it is read just before.
    const order = await hackmd.readFolderOrder(workspace);
    if (order.source !== 'remote') throw new Error(order.source === 'error' ? order.error : 'HackMD did not give the order of the folders.');
    await hackmd.writeFolderOrder(workspace, placeFolder(order.data, folder, move));
  }
  /** Each workspace's last move. The next one waits for it, or it would write over its order. */
  const lastMoves = new Map<string | null, Promise<unknown>>();

  return {
    listNotes: (workspace, signal) => hackmd.listNotes(workspace, signal),
    async listFolders(workspace, signal) {
      const [folders, order] = await Promise.all([hackmd.listFolders(workspace, signal), hackmd.readFolderOrder(workspace, signal)]);
      if (!folders.data) return folders;
      const data = orderFolders(folders.data, order.data ?? {});
      // Without a new order the folders still show, with why.
      return folders.source !== 'error' && order.source === 'error' ? { ...order, data } : { ...folders, data };
    },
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
    moveNote: async (note, folder) => ({ kind: 'hackmd', document: await hackmd.move(note, folder) }),
    deleteNote: (note) => hackmd.remove(note),
    createFolder: (workspace, { parent, ...details }) => hackmd.createFolder(workspace, { ...details, ...(parent ? { parentFolderId: parent } : {}) }),
    updateFolder: (workspace, folder, details) => hackmd.updateFolder(workspace, folder, details),
    moveFolder(workspace, folder, move) {
      const moved = (lastMoves.get(workspace) ?? Promise.resolve()).then(() => moveFolder(workspace, folder, move));
      lastMoves.set(workspace, moved.catch(() => undefined));
      return moved;
    },
    deleteFolder: (workspace, folder) => hackmd.removeFolder(workspace, folder),
  };
}
