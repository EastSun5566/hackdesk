import { createHackmdProvider, type HackmdNotes } from '../../plugins/hackdesk.hackmd/provider';
import { callProvider } from '@/core/providers/note-provider';
import type {
  CreateNoteInput,
  CreateNoteVersionInput,
  CreateNoteVersionResult,
  DocumentSummary,
  HackDeskElectronAPI,
  NoteCommentPage,
  NoteCommentResolutionResult,
  NoteCommentsQuery,
  NoteSummary,
  NoteVersionDetail,
  NoteVersionPage,
  NoteVersionRef,
  NoteVersionsQuery,
  NoteVersionSummary,
  RepositoryValue,
  RestoreTrashResult,
  TrashedNoteSummary,
  UpdateNoteInput,
  UpdateNoteVersionInput,
  UploadNoteImageInput,
  UploadNoteImageResult,
} from '@/lib/electron-api';

/** What HackMD is asked for, a function for each request. */
export type FakeHackmd = {
  listHistory: (limit: number) => Promise<RepositoryValue<NoteSummary[]>>;
  getNote: (noteId: string, teamPath: string | null) => Promise<RepositoryValue<DocumentSummary>>;
  getNoteIfChanged: (noteId: string, teamPath: string | null, etag: string) => Promise<DocumentSummary | null>;
  resolveNote: (ref: string) => Promise<{ noteId: string; teamPath: string | null; title: string; shortId: string }>;
  createNote: (input: CreateNoteInput) => Promise<DocumentSummary>;
  createTeamNote: (teamPath: string, input: CreateNoteInput) => Promise<DocumentSummary>;
  updateNote: (noteId: string, input: UpdateNoteInput) => Promise<DocumentSummary>;
  updateTeamNote: (teamPath: string, noteId: string, input: UpdateNoteInput) => Promise<DocumentSummary>;
  listTrash: (teamPath: string | null) => Promise<TrashedNoteSummary[]>;
  restoreNotes: (noteIds: string[]) => Promise<RestoreTrashResult>;
  listNoteComments: (noteId: string, query: NoteCommentsQuery) => Promise<NoteCommentPage>;
  setNoteCommentResolved: (noteId: string, commentId: string, resolved: boolean) => Promise<NoteCommentResolutionResult>;
  uploadNoteImage: (noteId: string, input: UploadNoteImageInput) => Promise<UploadNoteImageResult>;
  listNoteVersions: (noteId: string, query: NoteVersionsQuery) => Promise<NoteVersionPage>;
  getNoteVersion: (noteId: string, versionId: string) => Promise<NoteVersionDetail>;
  createNoteVersion: (noteId: string, input: CreateNoteVersionInput) => Promise<CreateNoteVersionResult>;
  updateNoteVersion: (noteId: string, versionId: string, input: UpdateNoteVersionInput) => Promise<NoteVersionSummary>;
  compareNoteVersions: (noteId: string, base: NoteVersionRef, target: NoteVersionRef) => Promise<{ unifiedDiff: string }>;
};

/** The provider of a HackMD that answers with `hackmd`, a function because a test can replace it. */
export const createFakeHackmdProvider = (hackmd: () => FakeHackmd) => createHackmdProvider({
  listHistory: (limit) => hackmd().listHistory(limit),
  read: ({ id, workspace }) => hackmd().getNote(id, workspace),
  readIfChanged: ({ id, workspace }, etag) => hackmd().getNoteIfChanged(id, workspace, etag),
  async resolveLink(link) {
    const { noteId, teamPath, ...found } = await hackmd().resolveNote(link);
    return { ...found, note: { provider: 'hackmd', workspace: teamPath, id: noteId } };
  },
  update: ({ id, workspace }, input) => (workspace ? hackmd().updateTeamNote(workspace, id, input) : hackmd().updateNote(id, input)),
  create: (teamPath, input) => (teamPath ? hackmd().createTeamNote(teamPath, input) : hackmd().createNote(input)),
  listTrash: (teamPath) => hackmd().listTrash(teamPath),
  restore: (ids) => hackmd().restoreNotes(ids),
  listComments: ({ id }, query) => hackmd().listNoteComments(id, query),
  setCommentResolved: ({ id }, comment, resolved) => hackmd().setNoteCommentResolved(id, comment, resolved),
  addImage: ({ id }, image) => hackmd().uploadNoteImage(id, image),
  listVersions: ({ id }, query) => hackmd().listNoteVersions(id, query),
  getVersion: ({ id }, version) => hackmd().getNoteVersion(id, version),
  createVersion: ({ id }, input) => hackmd().createNoteVersion(id, input),
  updateVersion: ({ id }, version, input) => hackmd().updateNoteVersion(id, version, input),
  compareVersions: ({ id }, base, target) => hackmd().compareNoteVersions(id, base, target),
} as Partial<HackmdNotes> as HackmdNotes);

/** `api.providers.call` of a main process that has only this HackMD. */
export function callFakeHackmd(hackmd: Partial<FakeHackmd>) {
  const providers = new Map([['hackmd', createFakeHackmdProvider(() => hackmd as FakeHackmd)]]);
  return ((scheme, method, ...args) => callProvider(providers, { scheme, method, args })) as HackDeskElectronAPI['providers']['call'];
}
