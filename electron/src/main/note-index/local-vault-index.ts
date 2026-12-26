import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import type { WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import type { WorkspaceLists } from '../../../../src/core/providers/note-provider';
import type { NoteStore } from './note-store';

const BATCH_SIZE = 200;

export type ReadNotesForIndex = WorkspaceProvider['readMany'];

/**
 * Brings a vault's search index in line with its lists: reads only notes whose content hash, title or path changed,
 * in batches that let the main process breathe, and drops notes that are no longer in them.
 */
export async function indexLocalVault(store: NoteStore, { workspace, notes }: WorkspaceLists, readNotes: ReadNotesForIndex) {
  const known = store.revisions('local', workspace);
  const places = new Map(store.listNotes('local', workspace).map(({ noteId, title, meta }) => [noteId, `${title}\n${meta}`]));
  const toMeta = (path: string) => JSON.stringify({ relativePath: path });
  const listed = new Map(notes.map(note => [note.id, note]));
  const changed = notes.filter(note => known.get(note.id) !== note.revision || places.get(note.id) !== `${note.title}\n${toMeta(note.path)}`);
  for (let start = 0; start < changed.length; start += BATCH_SIZE) {
    const read = await readNotes(workspace, changed.slice(start, start + BATCH_SIZE));
    store.putNotes(read.map(({ id, text, revision }) => ({
      source: 'local',
      workspace,
      noteId: id,
      title: listed.get(id)!.title,
      content: text,
      revision,
      meta: toMeta(listed.get(id)!.path),
    })));
    await yieldToEventLoop();
  }
  store.retainNotes('local', workspace, notes.map(note => note.id));
  return { indexed: changed.length };
}
