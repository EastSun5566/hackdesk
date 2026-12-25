import {
  asBoolean,
  asNullableString,
  asString,
  getJsonArray,
  parseTimestamp,
  toMillis,
  type CreateFolderInput,
  type CreateNoteInput,
  type DocumentSummary,
  type FolderOrder,
  type FolderPathSummary,
  type FolderSummary,
  type NoteComment,
  type NoteCommentActor,
  type NoteCommentAnchor,
  type NotePermissionRole,
  type NotePublishType,
  type NoteSummary,
  type NoteVersionSummary,
  type RestoreTrashFailureReason,
  type RestoreTrashResult,
  type SimpleUserProfile,
  type TrashedNoteSummary,
  type UpdateFolderInput,
  type UploadNoteImageResult,
} from '@hackdesk/plugin/main/proposed';

type FolderPathDto = {
  id?: unknown;
  name?: unknown;
  icon?: unknown;
  color?: unknown;
  parentId?: unknown;
  clientId?: unknown;
};

export type FolderDto = {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  icon?: unknown;
  color?: unknown;
  parentFolderId?: unknown;
  parentId?: unknown;
  clientId?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type SimpleUserProfileDto = {
  name?: unknown;
  userPath?: unknown;
  photo?: unknown;
  biography?: unknown;
};

export type NoteDto = {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  tags?: unknown;
  lastChangedAt?: unknown;
  updatedAt?: unknown;
  createdAt?: unknown;
  publishedAt?: unknown;
  tagsUpdatedAt?: unknown;
  titleUpdatedAt?: unknown;
  lastChangeUser?: unknown;
  content?: unknown;
  publishLink?: unknown;
  shortId?: unknown;
  permalink?: unknown;
  teamPath?: unknown;
  userPath?: unknown;
  publishType?: unknown;
  readPermission?: unknown;
  writePermission?: unknown;
  folderPaths?: unknown;
};

export type NoteVersionDto = {
  id?: unknown;
  name?: unknown;
  name_source?: unknown;
  description?: unknown;
  created_at?: unknown;
  created_by?: unknown;
  content_available?: unknown;
  content?: unknown;
};

function toPermission(value: unknown): NotePermissionRole {
  return value === 'owner' || value === 'signed_in' || value === 'guest' ? value : 'owner';
}

function toPublishType(value: unknown): NotePublishType {
  return value === 'edit' || value === 'view' || value === 'slide' || value === 'book'
    ? value
    : 'edit';
}

export function normalizeHackmdResponse(value: unknown): unknown {
  if (value && typeof value === 'object' && 'note' in value) {
    return value.note;
  }

  if (value && typeof value === 'object' && 'folder' in value) {
    return value.folder;
  }

  return value;
}

export function mapFolderPath(dto: FolderPathDto): FolderPathSummary {
  return {
    id: asString(dto.id),
    name: asString(dto.name, 'Folder'),
    icon: asNullableString(dto.icon),
    color: asNullableString(dto.color),
    parentId: asNullableString(dto.parentId),
    clientId: asNullableString(dto.clientId),
  };
}

export function mapFolder(dto: FolderDto): FolderSummary {
  return {
    id: asString(dto.id),
    name: asString(dto.name, 'Folder'),
    description: asNullableString(dto.description),
    icon: asNullableString(dto.icon),
    color: asNullableString(dto.color),
    parentId: asNullableString(dto.parentFolderId ?? dto.parentId),
    clientId: asNullableString(dto.clientId),
    createdAtMillis: toMillis(dto.createdAt),
    updatedAtMillis: toMillis(dto.updatedAt),
  };
}

export function mapSimpleUserProfile(dto: SimpleUserProfileDto): SimpleUserProfile {
  const username = asString(dto.userPath);

  return {
    name: asString(dto.name, username || 'Unknown User'),
    username,
    photo: asNullableString(dto.photo),
    biography: asNullableString(dto.biography),
  };
}

export function mapNote(dto: NoteDto): NoteSummary {
  const id = asString(dto.id);
  const shortId = asString(dto.shortId, id);
  const lastChangeUser = dto.lastChangeUser && typeof dto.lastChangeUser === 'object'
    ? mapSimpleUserProfile(dto.lastChangeUser as SimpleUserProfileDto)
    : null;

  return {
    id,
    title: asString(dto.title, 'Untitled'),
    description: asString(dto.description),
    tags: getJsonArray(dto.tags).filter((tag): tag is string => typeof tag === 'string'),
    updatedAtMillis: toMillis(dto.lastChangedAt ?? dto.updatedAt),
    createdAtMillis: toMillis(dto.createdAt),
    publishedAtMillis: toMillis(dto.publishedAt),
    tagsUpdatedAtMillis: toMillis(dto.tagsUpdatedAt),
    titleUpdatedAtMillis: toMillis(dto.titleUpdatedAt),
    content: typeof dto.content === 'string' ? dto.content : null,
    publishLink: asString(dto.publishLink),
    shortId,
    permalink: asNullableString(dto.permalink),
    provider: 'hackmd',
    workspace: asNullableString(dto.teamPath),
    userPath: asNullableString(dto.userPath),
    publishType: toPublishType(dto.publishType),
    readPermission: toPermission(dto.readPermission),
    writePermission: toPermission(dto.writePermission),
    lastChangeUser,
    folderPaths: getJsonArray(dto.folderPaths).map((folderPath) => mapFolderPath(folderPath as FolderPathDto)),
  };
}

export function mapDocument(dto: NoteDto, etag: string | null = null): DocumentSummary {
  const note = mapNote(dto);

  return {
    ...note,
    content: note.content ?? '',
    etag,
  };
}

export function mapNoteVersion(dto: NoteVersionDto): NoteVersionSummary {
  const author = dto.created_by && typeof dto.created_by === 'object'
    ? dto.created_by as { user_id?: unknown; display_name?: unknown; photo?: unknown }
    : null;

  return {
    id: asString(dto.id),
    name: asString(dto.name),
    nameSource: dto.name_source === 'user' ? 'user' : 'system',
    description: asNullableString(dto.description),
    createdAtMillis: parseTimestamp(dto.created_at),
    createdBy: author
      ? { userId: asString(author.user_id), displayName: asString(author.display_name, 'Unknown User'), photo: asNullableString(author.photo) }
      : null,
    contentAvailable: asBoolean(dto.content_available),
  };
}

type CommentDto = Record<string, unknown>;

const COMMENT_ACTOR_KINDS: ReadonlySet<NoteCommentActor['kind']> = new Set(['user', 'guest', 'team', 'deleted_user']);

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function toCommentStatus(value: unknown) {
  return value === 'open' || value === 'hidden' ? value : null;
}

function mapCommentAnchor(value: unknown): NoteCommentAnchor | null {
  const anchor = asRecord(value);
  const { offset, length } = anchor ?? {};
  return Number.isInteger(offset) && Number.isInteger(length) && (offset as number) >= 0 && (length as number) >= 0
    ? { offset: offset as number, length: length as number }
    : null;
}

export function mapNoteComment(dto: CommentDto): NoteComment {
  const actor = asRecord(dto.actor);
  const kind = COMMENT_ACTOR_KINDS.has(actor?.kind as NoteCommentActor['kind']) ? actor!.kind as NoteCommentActor['kind'] : 'user';
  const state = asRecord(dto.commentState);
  const threadState = asRecord(dto.threadState);

  return {
    id: asString(dto.id),
    threadId: asString(dto.threadId),
    actor: { kind, displayName: asNullableString(actor?.displayName) },
    body: typeof dto.body === 'string' ? dto.body : '',
    status: toCommentStatus(state?.status) ?? 'open',
    statusReason: asNullableString(state?.reason),
    isThreadHead: asBoolean(dto.isThreadHead),
    threadStatus: toCommentStatus(threadState?.status),
    threadStatusReason: asNullableString(threadState?.reason),
    anchor: mapCommentAnchor(dto.anchor),
    currentAnchor: mapCommentAnchor(dto.currentAnchor),
    excerpt: typeof dto.excerpt === 'string' && dto.excerpt ? dto.excerpt : null,
    createdAtMillis: parseTimestamp(dto.createdAt),
    updatedAtMillis: parseTimestamp(dto.updatedAt),
  };
}

export type TrashNoteDto = {
  id?: unknown;
  title?: unknown;
  tags?: unknown;
  deletedAt?: unknown;
  permanentDeletedAt?: unknown;
};

export function mapTrashedNote(dto: TrashNoteDto): TrashedNoteSummary {
  return {
    id: asString(dto.id),
    title: asString(dto.title),
    tags: getJsonArray(dto.tags).filter((tag): tag is string => typeof tag === 'string'),
    deletedAtMillis: parseTimestamp(dto.deletedAt),
    permanentDeleteAtMillis: parseTimestamp(dto.permanentDeletedAt),
  };
}

const RESTORE_FAILURE_REASONS: ReadonlySet<RestoreTrashFailureReason> = new Set(['NOT_FOUND', 'PERMISSION_DENIED', 'INTERNAL_ERROR']);

/** Reads one outcome per requested id. An id HackMD leaves out counts as a failure. */
export function mapRestoreTrashResult(noteIds: string[], body: unknown): RestoreTrashResult {
  const outcomes = body && typeof body === 'object' ? body as Record<string, unknown> : {};

  return Object.fromEntries(noteIds.map((noteId) => {
    const outcome = Object.hasOwn(outcomes, noteId) ? outcomes[noteId] as { status?: unknown; reason?: unknown } | null : null;
    if (outcome?.status === 'success') return [noteId, { status: 'success' }];
    const reason = RESTORE_FAILURE_REASONS.has(outcome?.reason as RestoreTrashFailureReason)
      ? outcome!.reason as RestoreTrashFailureReason
      : 'UNKNOWN';
    return [noteId, { status: 'failure', reason }];
  }));
}

export function toPositiveInteger(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

export function sortNotes(notes: NoteSummary[]) {
  return [...notes].sort((left, right) => (right.updatedAtMillis ?? 0) - (left.updatedAtMillis ?? 0));
}

export function sortFolders(folders: FolderSummary[]) {
  return [...folders].sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));
}

export function createEmptyDocument(input: CreateNoteInput): DocumentSummary {
  const now = Date.now();

  return {
    id: '',
    title: input.title?.trim() || 'Untitled',
    description: input.description ?? '',
    tags: input.tags ?? [],
    updatedAtMillis: now,
    createdAtMillis: null,
    publishedAtMillis: null,
    tagsUpdatedAtMillis: null,
    titleUpdatedAtMillis: null,
    content: input.content ?? '',
    publishLink: '',
    shortId: '',
    permalink: null,
    provider: 'hackmd',
    workspace: null,
    userPath: null,
    publishType: 'edit',
    readPermission: input.readPermission ?? 'owner',
    writePermission: input.writePermission ?? 'owner',
    lastChangeUser: null,
    folderPaths: [],
  };
}

export function createEmptyFolder(input: CreateFolderInput | UpdateFolderInput, folderId = ''): FolderSummary {
  const now = Date.now();

  return {
    id: folderId,
    name: input.name?.trim() || 'Folder',
    description: input.description ?? null,
    icon: input.icon ?? null,
    color: input.color ?? null,
    parentId: input.parentFolderId ?? null,
    clientId: null,
    createdAtMillis: now,
    updatedAtMillis: now,
  };
}

export function normalizeFolderOrder(value: unknown): FolderOrder {
  if (!value || typeof value !== 'object') {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).map(([parentId, folderIds]) => [
      parentId,
      Array.isArray(folderIds) ? folderIds.filter((folderId): folderId is string => typeof folderId === 'string') : [],
    ]),
  );
}

export function mapImageUploadResponse(response: { data?: unknown } | undefined): UploadNoteImageResult {
  const data = asRecord(response?.data) ?? {};
  const link = asString(data.link);

  if (!link) {
    throw new Error('HackMD did not return an uploaded image link.');
  }

  return { link };
}
