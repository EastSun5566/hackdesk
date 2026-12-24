import { describe, expect, it } from 'vitest';

import type { NoteSummary } from './electron-api';
import {
  ELECTRON_RECENT_NOTES_LIMIT,
  ELECTRON_RECENT_NOTES_STORAGE_KEY,
  normalizeRecentNotes,
  readRecentNotes,
  recentNoteMatches,
  removeRecentNote,
  upsertRecentNote,
  writeRecentNotes,
} from './electron-recent-notes';

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id'>): NoteSummary {
  return {
    id: input.id,
    title: input.title ?? 'Untitled',
    description: '',
    tags: [],
    updatedAtMillis: 1,
    createdAtMillis: 1,
    publishedAtMillis: null,
    tagsUpdatedAtMillis: null,
    titleUpdatedAtMillis: null,
    content: null,
    publishLink: `https://hackmd.io/${input.id}`,
    shortId: input.shortId ?? input.id,
    permalink: null,
    provider: input.provider ?? 'hackmd',
    workspace: input.workspace ?? null,
    userPath: input.workspace ? null : 'michael',
    publishType: 'edit',
    readPermission: 'guest',
    writePermission: 'owner',
    lastChangeUser: null,
    folderPaths: [],
  };
}

describe('electron recent notes', () => {
  it('normalizes, dedupes, sorts, and limits recent note entries', () => {
    const normalized = normalizeRecentNotes([
      { noteId: 'older', teamPath: null, title: 'Older', shortId: 'older', lastOpenedAtMillis: 1 },
      { noteId: 'newer', teamPath: 'team', title: 'Newer', shortId: 'newer', lastOpenedAtMillis: 3 },
      { noteId: 'older', teamPath: null, title: 'Duplicate', shortId: 'dup', lastOpenedAtMillis: 9 },
      { noteId: '', title: 'Invalid' },
      ...Array.from({ length: ELECTRON_RECENT_NOTES_LIMIT + 2 }, (_, index) => ({
        noteId: `extra-${index}`,
        teamPath: null,
        title: `Extra ${index}`,
        shortId: `extra-${index}`,
        lastOpenedAtMillis: 100 + index,
      })),
    ]);

    expect(normalized).toHaveLength(ELECTRON_RECENT_NOTES_LIMIT);
    expect(normalized[0]).toMatchObject({ noteId: `extra-${ELECTRON_RECENT_NOTES_LIMIT + 1}` });
    expect(normalized.some((entry) => entry.noteId === '')).toBe(false);
  });

  it('reads the notes an earlier version stored, each with its folder or account', () => {
    const more = { title: 'Note', shortId: 'n', lastOpenedAtMillis: 1 };
    expect(normalizeRecentNotes([
      { noteId: 'n', teamPath: '__hackdesk_local_vault__', vaultId: 'a', accountId: 'one', ...more },
      { noteId: 'n', teamPath: '__hackdesk_local_vault__', vaultId: 'b', ...more },
      { noteId: 'n', teamPath: null, vaultId: 'a', accountId: 'one', ...more },
      { noteId: 'n', provider: 'hackmd', workspace: null, accountId: 'one', ...more },
    ])).toEqual([
      { noteId: 'n', provider: 'vault', workspace: null, vaultId: 'a', ...more },
      { noteId: 'n', provider: 'vault', workspace: null, vaultId: 'b', ...more },
      { noteId: 'n', provider: 'hackmd', workspace: null, accountId: 'one', ...more },
    ]);
  });

  it('removes a note of the open folder only', () => {
    const [a, b] = ['a', 'b'].map((localVaultId) => ({ ...note({ id: 'n', title: 'Note', provider: 'vault', workspace: null }), localVaultId }));
    const notes = upsertRecentNote(upsertRecentNote([], a, 1), b, 2);
    expect(removeRecentNote(notes, a, 'a').map(({ vaultId }) => vaultId)).toEqual(['b']);
    expect(removeRecentNote(notes, { ...a, provider: 'hackmd' }, 'a')).toEqual(notes);
  });

  it('stores notes in MRU order and matches personal/team scopes separately', () => {
    const first = upsertRecentNote([], note({ id: 'note-1', title: 'Personal', workspace: null }), 1000);
    const second = upsertRecentNote(first, note({ id: 'note-1', title: 'Team', workspace: 'team' }), 2000);
    const third = upsertRecentNote(second, note({ id: 'note-2', title: '', shortId: '', workspace: null }), 3000);

    expect(third.map((entry) => [entry.noteId, entry.workspace, entry.title, entry.shortId])).toEqual([
      ['note-2', null, 'Untitled', 'note-2'],
      ['note-1', 'team', 'Team', 'note-1'],
      ['note-1', null, 'Personal', 'note-1'],
    ]);
    expect(recentNoteMatches(note({ provider: 'hackmd', workspace: 'team', id: 'note-1' }), third[1])).toBe(true);
    expect(recentNoteMatches(note({ provider: 'hackmd', workspace: null, id: 'note-1' }), third[1])).toBe(false);
  });

  it('reads, writes, and removes recent notes from storage', () => {
    const storage = new Map<string, string>();
    const storageLike = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index: number) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    } as Storage;

    const notes = upsertRecentNote([], note({ id: 'note-1', title: 'Saved' }), 1000);
    writeRecentNotes(storageLike, notes);

    expect(storage.has(ELECTRON_RECENT_NOTES_STORAGE_KEY)).toBe(true);
    expect(readRecentNotes(storageLike)).toEqual(notes);
    expect(removeRecentNote(notes, { provider: 'hackmd', workspace: null, id: 'note-1' })).toEqual([]);
  });
});
