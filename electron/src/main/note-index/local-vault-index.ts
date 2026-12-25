import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import type { WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import type { WorkspaceLists } from '../../../../src/core/providers/note-provider';
import type { NoteStore } from './note-store';

const BATCH_SIZE = 200;

export type ReadNotesForIndex = WorkspaceProvider['readMany'];

/**
 * Brings a vault's search index in line with its lists: reads only notes whose content hash changed,
 * in batches that let the main process breathe, and drops notes that are no longer in them.
 */
export async function indexLocalVault(store: NoteStore, { workspace, notes }: WorkspaceLists, readNotes: ReadNotesForIndex) {
  const known = store.revisions('local', workspace);
  const listed = new Map(notes.map(note => [note.id, note]));
  const changed = notes.filter(note => known.get(note.id) !== note.revision);
  for (let start = 0; start < changed.length; start += BATCH_SIZE) {
    const read = await readNotes(workspace, changed.slice(start, start + BATCH_SIZE));
    store.putNotes(read.map(({ id, text, revision }) => ({
      source: 'local',
      workspace,
      noteId: id,
      title: listed.get(id)!.title,
      content: text,
      revision,
      meta: JSON.stringify({ relativePath: listed.get(id)!.path }),
    })));
    await yieldToEventLoop();
  }
  store.retainNotes('local', workspace, notes.map(note => note.id));
  return { indexed: changed.length };
}
