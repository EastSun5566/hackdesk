import { z } from 'zod';

import type { DocumentSummary, FolderSummary, NoteSummary, RepositoryValue } from '@/lib/electron-api';

import type { NoteIdentity } from '../documents/document-key';
import type { ResourceProvider } from '../plugin-main-api';
import { formatResourceUri, parseResourceUri } from '../resource-uri';
import type { NoteProvider, WrittenNote } from './note-provider';

export type ResourceProviderMethod = keyof ResourceProvider;
/** Calls the plugin, which starts for it. Fails when the plugin does, or doesn't have the method. */
export type CallPlugin = (method: ResourceProviderMethod, args: unknown[]) => Promise<unknown>;

const idSchema = z.string().min(1).max(2_000);
const revisionSchema = z.string().max(2_000).optional();
const listSchema = z.object({
  notes: z.array(z.object({ id: idSchema, title: z.string(), folder: idSchema.nullish(), updatedAt: z.number().nullish() })),
  folders: z.array(z.object({ id: idSchema, name: z.string(), parent: idSchema.nullish() })).default([]),
});
const readSchema = z.object({ title: z.string(), text: z.string(), revision: revisionSchema }).nullable();
const writtenSchema = z.object({ revision: revisionSchema }).nullable();
const createdSchema = z.object({ id: idSchema, revision: revisionSchema });
const folderSchema = z.object({ id: idSchema });

type List = z.infer<typeof listSchema>;
type SavedText = { title: string; text: string; revision?: string };

function toFolderSummary({ id, name, parent }: List['folders'][number]): FolderSummary {
  return { id, name, parentId: parent ?? null, description: null, icon: null, color: null, clientId: null, createdAtMillis: null, updatedAtMillis: null };
}

/** The folders from the top to the one with this id. A folder that is in itself ends it. */
function getFolderPath(folders: List['folders'], id: string | null | undefined) {
  const path: FolderSummary[] = [];
  for (let next = id; next && !path.some((folder) => folder.id === next);) {
    const folder = folders.find((candidate) => candidate.id === next);
    if (!folder) break;
    path.unshift(toFolderSummary(folder));
    next = folder.parent;
  }
  return path;
}

/** The notes a plugin keeps. It has one workspace, null, and answers with little, which is checked and filled in here. */
export function createPluginProvider(scheme: string, callPlugin: CallPlugin): NoteProvider {
  const toNote = (id: string): NoteIdentity => ({ provider: scheme, workspace: null, id });
  const toUri = (id: string) => formatResourceUri({ scheme: 'plugin', provider: scheme, noteId: id });

  /** What is not known of a note is as for a file of the user's own. */
  const toNoteSummary = ({ id, title, updatedAt }: { id: string; title: string; updatedAt?: number | null }, folderPaths: FolderSummary[] = []): NoteSummary => ({
    ...toNote(id), title, folderPaths,
    description: '', tags: [], content: null, shortId: id, permalink: null, publishLink: '', userPath: null, lastChangeUser: null,
    createdAtMillis: null, updatedAtMillis: updatedAt ?? null, publishedAtMillis: null, tagsUpdatedAtMillis: null, titleUpdatedAtMillis: null,
    publishType: 'view', readPermission: 'owner', writePermission: 'owner',
  });
  const toDocument = (id: string, { title, text, revision }: SavedText, summary = toNoteSummary({ id, title })): DocumentSummary => (
    { ...summary, title, content: text, etag: revision ?? null }
  );
  const toWritten = (id: string, saved: SavedText): WrittenNote => (
    { note: toNote(id), uri: toUri(id), title: saved.title, saved: { kind: 'plugin', document: toDocument(id, saved) } }
  );

  async function call<T>(method: ResourceProviderMethod, args: unknown[], schema: z.ZodType<T>): Promise<T> {
    const answer = schema.safeParse(await callPlugin(method, args));
    if (answer.success) return answer.data;
    const [{ path, message }] = answer.error.issues;
    throw new Error(`The plugin's ${method} returned something wrong: ${path.length > 0 ? `${path.join('.')}: ` : ''}${message}`);
  }

  /** A list on its way. The window asks for notes and folders at once, which is one question to the plugin. */
  let listing: Promise<List> | null = null;
  function list() {
    if (listing) return listing;
    const asked = call('list', [], listSchema);
    listing = asked;
    const forget = () => { if (listing === asked) listing = null; };
    asked.then(forget, forget);
    return asked;
  }
  /** After this, a list from before it is no longer right. */
  async function change<T>(method: ResourceProviderMethod, args: unknown[], schema: z.ZodType<T>) {
    try {
      return await call(method, args, schema);
    } finally {
      listing = null;
    }
  }
  const listAs = <T,>(get: (listed: List) => T): Promise<RepositoryValue<T>> => list().then(
    (listed) => ({ source: 'remote', data: get(listed) }),
    (error: Error) => ({ source: 'error', error: error.message }),
  );

  async function read(id: string) {
    const saved = await call('read', [id], readSchema);
    if (!saved) throw new Error(`There is no note at ${toUri(id)}.`);
    return saved;
  }

  return {
    listNotes: () => listAs(({ notes, folders }) => notes.map((note) => toNoteSummary(note, getFolderPath(folders, note.folder)))),
    listFolders: () => listAs(({ folders }) => folders.map(toFolderSummary)),
    async find(uri) {
      const ref = parseResourceUri(uri);
      return ref?.scheme === 'plugin' && ref.provider === scheme ? toNote(ref.noteId) : null;
    },
    getUri: async ({ id }) => toUri(id),
    async read({ id }) {
      const { title, text, revision } = await read(id);
      return { title, content: text, ...(revision === undefined ? {} : { revision }) };
    },
    async write({ id }, { title, content, base }) {
      const write = async (revision?: string) => {
        const written = await change('write', [id, { title, text: content, ...(revision === undefined ? {} : { revision }) }], writtenSchema);
        return written && toWritten(id, { title, text: content, ...written });
      };
      if (typeof base.revision === 'string') {
        const written = await write(base.revision);
        if (written) return written;
      }
      // The note may have changed, and only its text says whether that matters.
      const latest = await read(id);
      if (latest.title === title && latest.text === content) return toWritten(id, latest);
      const isAsBefore = latest.text === base.content || latest.text === content;
      return (isAsBefore && await write(latest.revision)) || { changed: toDocument(id, latest) };
    },
    async create({ folder }, { title, content }) {
      const { id, revision } = await change('create', [{ title, text: content, folder }], createdSchema);
      return toWritten(id, { title, text: content, revision });
    },
    async moveNote({ id }, folder) {
      await change('moveNote', [id, folder], z.unknown());
      const [saved, { notes, folders }] = await Promise.all([read(id), list()]);
      const { updatedAt = null, folder: now = null } = notes.find((note) => note.id === id) ?? {};
      return { kind: 'plugin', document: toDocument(id, saved, toNoteSummary({ id, title: saved.title, updatedAt }, getFolderPath(folders, now))) };
    },
    async deleteNote({ id }) {
      await change('delete', [id], z.unknown());
    },
    createFolder: (_workspace, { name, parent }) => change('createFolder', [{ name, parent }], folderSchema),
    updateFolder: async (_workspace, folder, { name }) => await change('updateFolder', [folder, { name }], folderSchema.nullish()) ?? { id: folder },
    async moveFolder(_workspace, folder, { from, to }) {
      if (from !== to) await change('moveFolder', [folder, to], z.unknown());
    },
    async deleteFolder(_workspace, folder) {
      await change('deleteFolder', [folder], z.unknown());
    },
  };
}
