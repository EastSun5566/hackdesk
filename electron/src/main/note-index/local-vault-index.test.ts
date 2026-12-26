import { describe, expect, it, vi } from 'vitest';

import type { ListedNote, WorkspaceLists } from '../../../../src/core/providers/note-provider';
import { indexLocalVault, type ReadNotesForIndex } from './local-vault-index';
import { openNoteStore } from './note-store';

function summary(id: string, revision: string): ListedNote {
  return { id, title: id, path: `${id}.md`, folder: null, createdAtMillis: null, updatedAtMillis: null, revision };
}

function lists(notes: ListedNote[]): WorkspaceLists {
  return { workspace: 'vault-1', notes, folders: [], skippedFiles: [] };
}

describe('Local Vault index', () => {
  it('reads only changed notes and drops notes that left the vault', async () => {
    const store = openNoteStore(':memory:');
    const files: Record<string, string> = { a: 'first note text', b: 'second note text' };
    const readNotes = vi.fn<ReadNotesForIndex>(async (_workspace, notes) => notes.map(({ id, revision }) => ({ id, text: files[id]!, revision })));

    await indexLocalVault(store, lists([summary('a', 'h1'), summary('b', 'h1')]), readNotes);
    expect(readNotes.mock.calls[0]![1].map(note => note.id)).toEqual(['a', 'b']);

    files.b = 'second note rewritten';
    await expect(indexLocalVault(store, lists([summary('a', 'h1'), summary('b', 'h2')]), readNotes)).resolves.toEqual({ indexed: 1 });
    expect(readNotes.mock.calls[1]![1].map(note => note.id)).toEqual(['b']);
    expect(store.search({ query: 'rewritten', source: 'local', workspace: 'vault-1' }).matches.map(match => match.noteId)).toEqual(['b']);

    await indexLocalVault(store, lists([summary('b', 'h2')]), readNotes);
    expect(readNotes).toHaveBeenCalledTimes(2);
    expect(store.search({ query: 'first', source: 'local', workspace: 'vault-1' }).indexedCount).toBe(1);
  });

  it('knows where a note is after it moved with the same text', async () => {
    const store = openNoteStore(':memory:');
    const readNotes = vi.fn<ReadNotesForIndex>(async (_workspace, notes) => notes.map(({ id, revision }) => ({ id, text: 'text', revision })));
    await indexLocalVault(store, lists([summary('a', 'h1'), summary('b', 'h1')]), readNotes);
    await expect(indexLocalVault(store, lists([{ ...summary('a', 'h1'), path: 'Old/a.md' }, summary('b', 'h1')]), readNotes)).resolves.toEqual({ indexed: 1 });
    expect(store.getNote('local', 'vault-1', 'a')).toMatchObject({ meta: '{"relativePath":"Old/a.md"}' });
  });

  it('reads a large vault in batches', async () => {
    const store = openNoteStore(':memory:');
    const notes = Array.from({ length: 450 }, (_, index) => summary(`n${index}`, 'h'));
    const readNotes = vi.fn<ReadNotesForIndex>(async (_workspace, batch) => batch.map(({ id }) => ({ id, text: `body ${id}`, revision: 'h' })));
    await indexLocalVault(store, lists(notes), readNotes);
    expect(readNotes.mock.calls.map(call => call[1].length)).toEqual([200, 200, 50]);
    expect(store.status().localNotes).toBe(450);
  });
});
