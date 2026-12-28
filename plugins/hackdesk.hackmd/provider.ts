import {
  HACKMD_NOTE_UNCHECKED_MESSAGE,
  formatResourceUri,
  orderFolders,
  parseResourceUri,
  placeFolder,
  type BaseNote,
  type CreateFolderInput,
  type CreateNoteInput,
  type DocumentSummary,
  type FolderMove,
  type FolderOrder,
  type FolderSummary,
  type LinkedNote,
  type NoteIdentity,
  type NoteProvider,
  type NoteSummary,
  type RepositoryValue,
  type RestoreTrashResult,
  type UpdateFolderInput,
  type UpdateNoteInput,
  type WorkspaceChange,
  type WrittenNote,
} from '@hackdesk/plugin/main/proposed';

/** What HackMD is asked for in the same way by the UI. */
type AskedAsIs = Required<Pick<NoteProvider,
  'listHistory' | 'listTrash' | 'listVersions' | 'getVersion' | 'compareVersions' | 'createVersion' | 'updateVersion' | 'listComments' | 'setCommentResolved' | 'addImage'>>;

/** What HackMD is asked for. */
export type HackmdNotes = AskedAsIs & {
  listNotes: (teamPath: string | null, signal?: AbortSignal) => Promise<RepositoryValue<NoteSummary[]>>;
  /** By name. */
  listFolders: (teamPath: string | null, signal?: AbortSignal) => Promise<RepositoryValue<FolderSummary[]>>;
  read: (note: NoteIdentity, signal?: AbortSignal) => Promise<RepositoryValue<DocumentSummary>>;
  /** Null when the note is still the one `etag` names. */
  readIfChanged: (note: NoteIdentity, etag: string) => Promise<DocumentSummary | null>;
  update: (note: NoteIdentity, input: UpdateNoteInput) => Promise<DocumentSummary>;
  create: (teamPath: string | null, input: CreateNoteInput) => Promise<DocumentSummary>;
  remove: (note: NoteIdentity) => Promise<void>;
  /** From the trash of any workspace. */
  restore: (ids: string[]) => Promise<RestoreTrashResult>;
  resolveLink: (link: string, signal?: AbortSignal) => Promise<LinkedNote>;
  createFolder: (teamPath: string | null, input: CreateFolderInput) => Promise<{ id: string }>;
  updateFolder: (teamPath: string | null, folderId: string, input: UpdateFolderInput) => Promise<{ id: string }>;
  removeFolder: (teamPath: string | null, folderId: string) => Promise<void>;
  readFolderOrder: (teamPath: string | null, signal?: AbortSignal) => Promise<RepositoryValue<FolderOrder>>;
  writeFolderOrder: (teamPath: string | null, order: FolderOrder) => Promise<void>;
};

const messageOf = (error: unknown) => (error instanceof Error ? ` ${error.message}` : '');

const toUri = ({ id, workspace }: NoteIdentity) => formatResourceUri({ scheme: 'hackmd', noteId: id, teamPath: workspace });

function toWritten(document: DocumentSummary, content: string): WrittenNote {
  const note: NoteIdentity = { provider: 'hackmd', workspace: document.workspace, id: document.id };
  return {
    note,
    uri: toUri(note),
    title: document.title,
    saved: { kind: 'hackmd', document: { ...document, content: document.content ?? content } },
  };
}

/**
 * HackMD's notes. A workspace is a team's path, or null for My Workspace. A revision is a note's ETag. `tell` hears
 * of each change once it is made. It hears of no failed one: without a connection, reading again would only empty the lists.
 */
export function createHackmdProvider(hackmd: HackmdNotes, tell: (change: WorkspaceChange) => void = () => undefined): NoteProvider {
  async function telling<T>(request: Promise<T>, change: WorkspaceChange) {
    const result = await request;
    tell(change);
    return result;
  }

  async function update(note: NoteIdentity, input: UpdateNoteInput) {
    const document = await hackmd.update(note, input);
    tell({ workspace: note.workspace, note: document });
    return document;
  }

  const updateFolder = (workspace: string | null, folder: string, input: UpdateFolderInput) => (
    telling(hackmd.updateFolder(workspace, folder, input), { workspace, lists: ['folders'] })
  );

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
    if (move.from !== move.to) await updateFolder(workspace, folder, { parentFolderId: move.to });
    if (!move.siblings) return { id: folder };
    // HackMD takes the order of every folder at once, so it is read just before.
    const order = await hackmd.readFolderOrder(workspace);
    if (order.source !== 'remote') throw new Error(order.source === 'error' ? order.error : 'HackMD did not give the order of the folders.');
    await telling(hackmd.writeFolderOrder(workspace, placeFolder(order.data, folder, move)), { workspace, lists: ['folders'] });
    return { id: folder };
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
      return ref?.scheme === 'hackmd' ? { provider: 'hackmd', workspace: ref.teamPath, id: ref.noteId } : null;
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
      return changed ? { changed } : toWritten(await hackmd.update(note, { title, content }), content);
    },
    async create({ workspace, folder }, input) {
      const written = toWritten(await hackmd.create(workspace, { ...input, ...(folder ? { parentFolderId: folder } : {}) }), input.content);
      tell({ workspace, note: written.saved.document });
      return written;
    },
    moveNote: async (note, folder) => ({ kind: 'hackmd', document: await update(note, { parentFolderId: folder }) }),
    deleteNote: (note) => telling(hackmd.remove(note), { workspace: note.workspace, lists: ['notes', 'trash'], noteIds: [note.id] }),
    createFolder: (workspace, { parent, ...details }) => (
      telling(hackmd.createFolder(workspace, { ...details, ...(parent ? { parentFolderId: parent } : {}) }), { workspace, lists: ['folders'] })
    ),
    updateFolder,
    moveFolder(workspace, folder, move) {
      const moved = (lastMoves.get(workspace) ?? Promise.resolve()).then(() => moveFolder(workspace, folder, move));
      lastMoves.set(workspace, moved.catch(() => undefined));
      return moved;
    },
    // Its notes move out of it.
    deleteFolder: (workspace, folder) => telling(hackmd.removeFolder(workspace, folder), { workspace, lists: ['notes', 'folders'] }),
    readDocument: (note, signal) => hackmd.read(note, signal),
    updateDetails: update,
    resolveLink: (link, signal) => hackmd.resolveLink(link, signal),
    async restoreNotes(workspace, ids) {
      const result = await hackmd.restore(ids);
      const noteIds = Object.keys(result).filter((id) => result[id].status === 'success');
      if (noteIds.length > 0) tell({ workspace, lists: ['notes', 'trash'], noteIds });
      return result;
    },
    addImage: hackmd.addImage,
    listHistory: hackmd.listHistory,
    listTrash: hackmd.listTrash,
    listVersions: hackmd.listVersions,
    getVersion: hackmd.getVersion,
    compareVersions: hackmd.compareVersions,
    createVersion: hackmd.createVersion,
    updateVersion: hackmd.updateVersion,
    listComments: hackmd.listComments,
    setCommentResolved: hackmd.setCommentResolved,
  };
}
