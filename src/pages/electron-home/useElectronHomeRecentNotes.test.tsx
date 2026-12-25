import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { NoteSummary } from '@/lib/electron-api';
import { ELECTRON_RECENT_NOTES_STORAGE_KEY, readRecentNotes } from '@/lib/electron-recent-notes';

import { useElectronHomeRecentNotes } from './useElectronHomeRecentNotes';

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id' | 'title'>): NoteSummary {
  return {
    content: input.content ?? null,
    createdAtMillis: input.createdAtMillis ?? null,
    description: input.description ?? '',
    folderPaths: input.folderPaths ?? [],
    id: input.id,
    lastChangeUser: input.lastChangeUser ?? null,
    permalink: input.permalink ?? null,
    publishLink: input.publishLink ?? `https://hackmd.io/${input.id}`,
    publishedAtMillis: input.publishedAtMillis ?? null,
    publishType: input.publishType ?? 'edit',
    readPermission: input.readPermission ?? 'owner',
    shortId: input.shortId ?? input.id,
    tags: input.tags ?? [],
    tagsUpdatedAtMillis: input.tagsUpdatedAtMillis ?? null,
    provider: input.provider ?? 'hackmd',
    workspace: input.workspace ?? null,
    title: input.title,
    titleUpdatedAtMillis: input.titleUpdatedAtMillis ?? null,
    updatedAtMillis: input.updatedAtMillis ?? null,
    userPath: input.userPath ?? null,
    writePermission: input.writePermission ?? 'owner',
  };
}

describe('useElectronHomeRecentNotes', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('shows each HackMD account only the notes it opened', () => {
    const { result, rerender } = renderHook(({ accountId }: { accountId: string | null }) => (
      useElectronHomeRecentNotes(window.localStorage, 'vault-a', accountId)
    ), { initialProps: { accountId: 'acct-a' } });
    act(() => result.current.trackRecentNote(note({ id: 'mine', title: 'Mine' })));
    act(() => result.current.trackRecentNote(note({ id: 'local', title: 'Local', provider: 'vault', workspace: null })));

    rerender({ accountId: 'acct-b' });
    expect(result.current.recentNotes.map((recent) => recent.noteId)).toEqual(['local']);

    rerender({ accountId: 'acct-a' });
    expect(result.current.recentNotes.map((recent) => recent.noteId)).toEqual(['local', 'mine']);
    expect(readRecentNotes(window.localStorage).find((recent) => recent.noteId === 'mine')?.accountId).toBe('acct-a');
  });

  it('shows the notes of a plugin while it is on', () => {
    const box = [{ scheme: 'box', title: 'Box', features: null }];
    const { result, rerender } = renderHook(({ providers }) => (
      useElectronHomeRecentNotes(window.localStorage, 'vault-a', null, providers)
    ), { initialProps: { providers: box } });
    act(() => result.current.trackRecentNote(note({ id: 'boxed', title: 'Boxed', provider: 'box' })));
    const shown = () => result.current.recentNotes.map((recent) => recent.noteId);
    expect(shown()).toEqual(['boxed']);
    const { recentNotes } = result.current;
    rerender({ providers: box });
    expect(result.current.recentNotes).toBe(recentNotes);
    rerender({ providers: [] });
    expect(shown()).toEqual([]);
    rerender({ providers: box });
    expect(shown()).toEqual(['boxed']);
  });

  it('tracks and persists recent notes', () => {
    const { result } = renderHook(() => useElectronHomeRecentNotes());

    act(() => {
      result.current.trackRecentNote(note({ id: 'note-a', title: 'Alpha', shortId: 'a' }));
    });

    expect(result.current.recentNotes).toMatchObject([
      { noteId: 'note-a', shortId: 'a', title: 'Alpha' },
    ]);
    expect(readRecentNotes(window.localStorage)).toMatchObject([
      { noteId: 'note-a', shortId: 'a', title: 'Alpha' },
    ]);
  });

  it('upserts an existing recent note and removes it by identity', () => {
    const { result } = renderHook(() => useElectronHomeRecentNotes());

    act(() => {
      result.current.trackRecentNote(note({ id: 'note-a', title: 'Alpha', workspace: 'team-a' }));
      result.current.trackRecentNote(note({ id: 'note-a', title: 'Renamed Alpha', workspace: 'team-a' }));
    });

    expect(result.current.recentNotes).toHaveLength(1);
    expect(result.current.recentNotes[0]).toMatchObject({
      noteId: 'note-a',
      workspace: 'team-a',
      title: 'Renamed Alpha',
    });

    act(() => {
      result.current.removeRecentNoteEntry({ provider: 'hackmd', workspace: 'team-a', id: 'note-a' });
    });

    expect(result.current.recentNotes).toEqual([]);
    expect(readRecentNotes(window.localStorage)).toEqual([]);
  });

  it('refreshes only existing current-vault metadata without changing timestamps, order or other records', () => {
    const records = [
      { vaultId: 'A', noteId: 'note', provider: 'vault', workspace: null, title: 'Original', shortId: 'Original.md', lastOpenedAtMillis: 30 },
      { vaultId: 'B', noteId: 'note', provider: 'vault', workspace: null, title: 'B', shortId: 'B.md', lastOpenedAtMillis: 20 },
      { noteId: 'remote', provider: 'hackmd', workspace: null, title: 'Remote', shortId: 'remote', lastOpenedAtMillis: 10 },
    ];
    localStorage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify(records));
    const { result } = renderHook(() => useElectronHomeRecentNotes(localStorage, 'A'));
    const moved = { ...note({ id: 'note', title: 'Moved', shortId: 'Folder/Moved.md', provider: 'vault', workspace: null }), localVaultId: 'A' };
    act(() => result.current.syncLocalRecentNotes([moved, { ...moved, id: 'new' }]));
    expect(readRecentNotes(localStorage)).toEqual([
      { ...records[0], title: 'Moved', shortId: 'Folder/Moved.md' }, records[1], records[2],
    ]);
    const otherVaultNote = { ...moved, title: 'Wrong vault', localVaultId: 'B' };
    act(() => result.current.syncLocalRecentNotes([otherVaultNote]));
    expect(result.current.recentNotes[0].title).toBe('Moved');
  });

  it('keeps matching IDs from different vaults separate, hides unknown entries and preserves other vault records', () => {
    localStorage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify([{ noteId: 'unknown', provider: 'vault', workspace: null, title: 'Unknown', shortId: 'unknown', lastOpenedAtMillis: 0 }]));
    const { result, rerender } = renderHook((vaultId: string | null) => useElectronHomeRecentNotes(localStorage, vaultId), { initialProps: 'A' as string | null });
    act(() => { result.current.trackRecentNote(note({ id: 'same-id', provider: 'vault', workspace: null, title: 'A note' })); });
    rerender('B');
    expect(result.current.recentNotes).toEqual([]);
    act(() => { result.current.trackRecentNote(note({ id: 'same-id', provider: 'vault', workspace: null, title: 'B note' })); });
    expect(result.current.recentNotes).toEqual([expect.objectContaining({ vaultId: 'B', title: 'B note' })]);
    act(() => { result.current.removeRecentNoteEntry({ provider: 'vault', workspace: null, id: 'same-id' }); });
    expect(readRecentNotes(localStorage)).toEqual(expect.arrayContaining([expect.objectContaining({ vaultId: 'A' }), expect.objectContaining({ noteId: 'unknown' })]));
    act(() => {
      for (let i = 0; i < 14; i++) result.current.trackRecentNote(note({ id: `B-${i}`, provider: 'vault', workspace: null, title: `B ${i}` }));
    });
    rerender('A');
    expect(result.current.recentNotes).toEqual([expect.objectContaining({ vaultId: 'A', title: 'A note' })]);
    rerender(null);
    expect(result.current.recentNotes).toEqual([]);
  });
});
