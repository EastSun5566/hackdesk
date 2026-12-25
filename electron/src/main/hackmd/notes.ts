import type { HackmdNotes } from '../../../../src/core/providers/hackmd-provider';
import type { CreateFolderInput, DocumentSummary, UpdateFolderInput, UpdateNoteInput } from '../../../../src/lib/electron-api';
import {
  HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE,
  HACKMD_NOTE_NOT_FOUND_MESSAGE,
  HACKMD_NOTE_VERSION_NOT_NAMED_MESSAGE,
  HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE,
  HACKMD_TEAM_TRASH_FORBIDDEN_MESSAGE,
} from '../../../../src/lib/note-errors';
import type { HackmdCache } from './cache';
import {
  asRecord,
  createEmptyDocument,
  createEmptyFolder,
  mapDocument,
  mapFolder,
  mapImageUploadResponse,
  mapNote,
  mapNoteComment,
  mapNoteVersion,
  mapRestoreTrashResult,
  mapTrashedNote,
  normalizeFolderOrder,
  normalizeHackmdResponse,
  sortFolders,
  sortNotes,
  toPositiveInteger,
  type FolderDto,
  type NoteDto,
  type NoteVersionDto,
  type TrashNoteDto,
} from './mapping';
import type { HackmdRequest, HackmdRequestError, HackmdRequestInit } from './request';
import { asBoolean, asNullableString, getJsonArray } from './values';

const COMMENT_PAGE_SIZE = 100;
const EMPTY_NOTE_MESSAGE = 'HackMD returned an empty note.';
const VERSIONS_UNAVAILABLE = { 403: HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE, 404: HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE };
const COMMENTS_UNAVAILABLE = { 403: HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE, 404: HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE };
// A 404 confirms the note is gone for this account, unlike a timeout or server error.
const NOTE_NOT_FOUND = { 404: HACKMD_NOTE_NOT_FOUND_MESSAGE };

/** Says what an answer from HackMD means for what was asked, where its own reason doesn't. */
const explain = (messages: Record<number, string>) => (error: HackmdRequestError): never => {
  const message = messages[error.status ?? 0];
  throw message ? new Error(message) : error;
};

const encodePathSegment = (value: string) => encodeURIComponent(value.trim());
const withQuery = (path: string, query: Record<string, string>) => {
  const search = new URLSearchParams(query).toString();
  return search ? `${path}?${search}` : path;
};

/** A workspace's part of the API. A team's has the same paths as My Workspace, under the team's own. */
const pathIn = (teamPath: string | null, path: string) => (teamPath ? `/teams/${encodePathSegment(teamPath)}${path}` : path);
const notePath = (id: string, teamPath: string | null = null) => pathIn(teamPath, `/notes/${encodePathSegment(id)}`);
const folderPath = (id: string, teamPath: string | null) => pathIn(teamPath, `/folders/${encodePathSegment(id)}`);

/** These name what is on the user's disk, so they stay as they are. */
const keyIn = (teamPath: string | null, key: string) => (teamPath ? `team:${teamPath}:${key}` : key);
const isOneOf = (...keys: string[]) => (key: string) => keys.includes(key);
/** What a change to a workspace's notes makes stale: their list, the notes themselves and every page of the history. */
const isOfNotes = (teamPath: string | null, ...ids: string[]) => {
  const isListOrNote = isOneOf(keyIn(teamPath, 'notes'), ...ids.map((id) => keyIn(teamPath, `note:${id}`)));
  return (key: string) => isListOrNote(key) || key.startsWith('history:');
};

/** The notes of the signed-in account: what HackMD's API is asked, and what is kept of its answers for reading offline. */
export function createHackmdNotes(request: HackmdRequest, cache: Pick<HackmdCache, 'load' | 'remember' | 'invalidate'>): HackmdNotes {
  /**
   * Invalidates before and after a write. The second pass drops responses for
   * reads that started while the write was in flight and may predate it.
   */
  async function writing<T>(isStale: (key: string) => boolean, write: () => Promise<T>) {
    cache.invalidate(isStale);
    try {
      return await write();
    } finally {
      cache.invalidate(isStale);
    }
  }

  /** Keeps a note just written or read again for offline reading; runs after the write's invalidation. */
  const remember = (teamPath: string | null) => (document: DocumentSummary) => {
    if (document.id) cache.remember(keyIn(teamPath ?? document.workspace, `note:${document.id}`), document);
    return document;
  };

  /** Null only for a 304. Any other answer without a note fails, so the check before a save fails too. */
  async function readIfChanged(path: string, init: HackmdRequestInit) {
    const { status, etag, data } = await request<NoteDto>(path, init);
    if (status === 304) return null;
    if (!data) throw new Error(EMPTY_NOTE_MESSAGE);
    return mapDocument(normalizeHackmdResponse(data) as NoteDto, etag);
  }

  async function read(path: string, signal?: AbortSignal) {
    const document = await readIfChanged(path, { signal });
    if (!document) throw new Error(EMPTY_NOTE_MESSAGE);
    return document;
  }

  /** HackMD can take a change without giving the note back. Then it is read. */
  async function update(path: string, input: UpdateNoteInput) {
    const { data } = await request<NoteDto>(path, { method: 'PATCH', body: input });
    return data ? mapDocument(normalizeHackmdResponse(data) as NoteDto) : read(path);
  }

  const writeFolder = (teamPath: string | null, method: 'POST' | 'PATCH', input: CreateFolderInput | UpdateFolderInput, id?: string) => (
    writing(isOneOf(keyIn(teamPath, 'folders')), async () => {
      const { data } = await request<FolderDto>(id ? folderPath(id, teamPath) : pathIn(teamPath, '/folders'), { method, body: input });
      return data ? mapFolder(normalizeHackmdResponse(data) as FolderDto) : createEmptyFolder(input, id);
    })
  );

  const getVersion: HackmdNotes['getVersion'] = async ({ id }, versionId, signal) => {
    const { data } = await request<NoteVersionDto>(`${notePath(id)}/versions/${encodePathSegment(versionId)}`, { signal })
      .catch(explain(VERSIONS_UNAVAILABLE));
    const version = mapNoteVersion(data ?? {});
    return { ...version, content: version.contentAvailable && typeof data?.content === 'string' ? data.content : null };
  };

  return {
    listNotes: (teamPath, signal) => cache.load(
      keyIn(teamPath, 'notes'),
      request<NoteDto[]>(pathIn(teamPath, '/notes'), { signal }).then(({ data }) => sortNotes(data!.map(mapNote))),
    ),

    listHistory: (limit = 20, signal) => cache.load(
      `history:${limit}`,
      request<NoteDto[]>(withQuery('/history', { limit: String(limit) }), { signal }).then(({ data }) => sortNotes(data!.map(mapNote))),
    ),

    // A 404 still returns the last copy, so the missing-note recovery can keep it; the next list
    // refresh drops it from the disk cache.
    read: ({ id, workspace }, signal) => cache.load(
      keyIn(workspace, `note:${id}`),
      read(notePath(id, workspace), signal).catch(explain(NOTE_NOT_FOUND)),
    ),

    async readIfChanged({ id, workspace }, etag) {
      const document = await readIfChanged(notePath(id, workspace), { ifNoneMatch: etag }).catch(explain(NOTE_NOT_FOUND));
      return document && remember(workspace)(document);
    },

    /**
     * Finds the note a link names. HackMD's `/notes/{noteId}` also accepts a short ID,
     * `@owner/permalink` or a full note URL. Costs one API call, so it runs only when a link is opened.
     */
    async resolveLink(link, signal) {
      const { id, workspace, title, shortId } = mapNote((await request<NoteDto>(notePath(link), { signal })).data!);
      return { note: { provider: 'hackmd', workspace, id }, title, shortId };
    },

    create: (teamPath, input) => writing(isOfNotes(teamPath), async () => {
      const { data } = await request<NoteDto>(pathIn(teamPath, '/notes'), { method: 'POST', body: input });
      return data ? mapDocument(normalizeHackmdResponse(data) as NoteDto) : createEmptyDocument(input);
    }).then(remember(teamPath)),

    update: ({ id, workspace }, input) => (
      writing(isOfNotes(workspace, id), () => update(notePath(id, workspace), input)).then(remember(workspace))
    ),

    remove: ({ id, workspace }) => writing(isOfNotes(workspace, id), async () => {
      await request(notePath(id, workspace), { method: 'DELETE' });
    }),

    /** Not cached: the trash only makes sense online. */
    async listTrash(teamPath, signal) {
      const { data } = await request<TrashNoteDto[]>(pathIn(teamPath, '/trash'), { signal })
        .catch(explain(teamPath ? { 403: HACKMD_TEAM_TRASH_FORBIDDEN_MESSAGE } : {}));
      return getJsonArray(data)
        .map((note) => mapTrashedNote(note as TrashNoteDto))
        .sort((left, right) => (right.deletedAtMillis ?? 0) - (left.deletedAtMillis ?? 0));
    },

    /** Restores the notes in one request. HackMD answers 207 when only some succeed. */
    restore: (noteIds) => writing(isOfNotes(null, ...noteIds), async () => (
      mapRestoreTrashResult(noteIds, (await request('/trash/batch-restore', { method: 'PUT', body: { noteIds } })).data)
    )),

    listFolders: (teamPath, signal) => cache.load(
      keyIn(teamPath, 'folders'),
      request<FolderDto[]>(pathIn(teamPath, '/folders'), { signal }).then(({ data }) => sortFolders(data!.map(mapFolder))),
    ),

    createFolder: (teamPath, input) => writeFolder(teamPath, 'POST', input),
    updateFolder: (teamPath, id, input) => writeFolder(teamPath, 'PATCH', input, id),

    removeFolder: (teamPath, id) => writing(isOneOf(keyIn(teamPath, 'folders'), keyIn(teamPath, 'notes')), async () => {
      await request(folderPath(id, teamPath), { method: 'DELETE' });
    }),

    readFolderOrder: (teamPath, signal) => cache.load(
      keyIn(teamPath, 'folderOrder'),
      request(pathIn(teamPath, '/folders/folder-order'), { signal }).then(({ data }) => normalizeFolderOrder(data)),
    ),

    writeFolderOrder: (teamPath, order) => writing(isOneOf(keyIn(teamPath, 'folderOrder'), keyIn(teamPath, 'folders')), async () => {
      await request(pathIn(teamPath, '/folders/folder-order'), { method: 'PUT', body: { order } });
    }),

    async listVersions({ id }, query, signal) {
      const { data } = await request<{ data?: unknown; meta?: { page?: unknown; total_pages?: unknown; total?: unknown } }>(
        withQuery(`${notePath(id)}/versions`, {
          ...(query.namedOnly ? { named_only: 'true' } : {}),
          ...(query.page ? { page: String(query.page) } : {}),
          ...(query.limit ? { limit: String(query.limit) } : {}),
        }),
        { signal },
      ).catch(explain(VERSIONS_UNAVAILABLE));
      const page = toPositiveInteger(data?.meta?.page, query.page ?? 1);

      return {
        versions: getJsonArray(data?.data).map((version) => mapNoteVersion(version as NoteVersionDto)),
        page,
        totalPages: toPositiveInteger(data?.meta?.total_pages, page),
        total: typeof data?.meta?.total === 'number' ? data.meta.total : 0,
      };
    },

    getVersion,

    async compareVersions({ id }, base, target, signal) {
      const { data } = await request<{ unified_diff?: unknown }>(withQuery(`${notePath(id)}/versions/compare`, { base, target }), { signal })
        .catch(explain(VERSIONS_UNAVAILABLE));
      return { unifiedDiff: typeof data?.unified_diff === 'string' ? data.unified_diff : '' };
    },

    /** Names the note's current content as a version. */
    async createVersion({ id }, { base = 'note_content', name, description }) {
      try {
        const { data } = await request<NoteVersionDto>(`${notePath(id)}/versions`, {
          method: 'POST',
          body: { base, name, ...(description ? { description } : {}) },
        });
        return { status: 'created', version: mapNoteVersion(data ?? {}) };
      } catch (error) {
        const { status, body } = error as HackmdRequestError;
        const conflict = status === 409 ? asRecord(body) : null;
        if (conflict?.error_code === 'no_content_change') {
          return { status: 'no_content_change', latestVersionId: asNullableString(conflict.latest_version_id) };
        }
        if (conflict?.error_code === 'version_already_named') {
          return { status: 'version_already_named', latestVersionId: asNullableString(conflict.version_id) };
        }
        return explain(VERSIONS_UNAVAILABLE)(error as HackmdRequestError);
      }
    },

    /** Renames or redescribes a named version. */
    async updateVersion(note, versionId, { name, description }) {
      const { data } = await request<NoteVersionDto>(`${notePath(note.id)}/versions`, {
        method: 'PATCH',
        body: { base: `version:${versionId}`, name, description },
      }).catch(explain({ ...VERSIONS_UNAVAILABLE, 422: HACKMD_NOTE_VERSION_NOT_NAMED_MESSAGE }));
      const version = mapNoteVersion(data ?? {});
      // Without an id the answer can't describe the version, so read it back.
      return version.id ? version : getVersion(note, versionId);
    },

    /** Lists comments and replies, oldest first. Not cached: comments are only useful online. */
    async listComments({ id }, { page = 1 }, signal) {
      const { data } = await request<{ comments?: unknown; pagination?: { page?: unknown; hasNext?: unknown } }>(
        withQuery(`${notePath(id)}/comments`, { page: String(page), limit: String(COMMENT_PAGE_SIZE), sort: 'asc' }),
        { signal },
      ).catch(explain(COMMENTS_UNAVAILABLE));

      return {
        comments: getJsonArray(data?.comments).map((comment) => mapNoteComment(asRecord(comment) ?? {})),
        page: toPositiveInteger(data?.pagination?.page, page),
        hasNext: asBoolean(data?.pagination?.hasNext),
      };
    },

    /** Resolves or reopens a comment thread. */
    async setCommentResolved({ id }, commentId, resolved) {
      try {
        await request(`${notePath(id)}/comments/${encodePathSegment(commentId)}/resolution`, { method: resolved ? 'PUT' : 'DELETE' });
        return { status: 'updated' };
      } catch (error) {
        if ((error as HackmdRequestError).status === 409) return { status: 'conflict' };
        return explain({ 403: "You can't resolve comments on this note." })(error as HackmdRequestError);
      }
    },

    async addImage({ id }, { bytes, mimeType, fileName }, signal) {
      const form = new FormData();
      form.append('image', new Blob([bytes], { type: mimeType || 'application/octet-stream' }), fileName || 'image');
      const { data } = await request<{ data?: unknown }>(`${notePath(id)}/images`, { method: 'POST', body: form, signal })
        .catch((error: HackmdRequestError) => {
          if (error.timeout) throw new Error('Image upload timed out. It may have reached HackMD. Check the note before trying again.');
          throw error;
        });
      return mapImageUploadResponse(data);
    },
  };
}
