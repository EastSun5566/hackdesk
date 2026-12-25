import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/components/ui/toast';

import type { NoteSummary } from '@/lib/electron-api';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import { usePendingRecentNoteRestore } from './usePendingRecentNoteRestore';

vi.mock('@/components/ui/toast', () => ({
  toast: {
    info: vi.fn(),
  },
}));

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id' | 'title'>): NoteSummary {
  return {
    content: input.content ?? null,
    createdAtMillis: null,
    description: '',
    folderPaths: [],
    lastChangeUser: null,
    permalink: null,
    publishLink: `https://hackmd.io/${input.id}`,
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: input.shortId ?? input.id,
    tags: [],
    tagsUpdatedAtMillis: null,
    provider: input.provider ?? 'hackmd',
    workspace: input.workspace ?? null,
    titleUpdatedAtMillis: null,
    updatedAtMillis: input.updatedAtMillis ?? null,
    userPath: null,
    writePermission: 'owner',
    ...input,
  };
}

function recent(overrides: Partial<ElectronRecentNote> = {}): ElectronRecentNote {
  return {
    lastOpenedAtMillis: 1,
    noteId: 'note-1',
    shortId: 'note-1',
    provider: 'hackmd',
    workspace: null,
    title: 'Recent note',
    ...overrides,
  };
}

describe('usePendingRecentNoteRestore', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reveals a pending recent note once its target scope is loaded', async () => {
    const loadedTree = buildHackmdFolderTree([note({ id: 'note-1', title: 'Loaded note' })]);
    const revealNoteEntry = vi.fn(async () => true);

    const { result } = renderHook(() => usePendingRecentNoteRestore({
      isWorkspaceFetching: false,
      isWorkspaceLoading: false,
      removeRecentNoteEntry: vi.fn(),
      revealNoteEntry,
      scope: { type: 'personal', label: 'My Workspace' },
      tree: loadedTree,
    }));

    act(() => {
      result.current.queuePendingRecentNote(recent());
    });

    await waitFor(() => {
      expect(revealNoteEntry).toHaveBeenCalledWith(loadedTree.allNotes[0]);
    });
    expect(result.current.getPendingRecentNote()).toBeNull();
  });

  it('removes a missing pending recent note from the current scope', async () => {
    const removeRecentNoteEntry = vi.fn();

    const { result } = renderHook(() => usePendingRecentNoteRestore({
      isWorkspaceFetching: false,
      isWorkspaceLoading: false,
      removeRecentNoteEntry,
      revealNoteEntry: vi.fn(async () => true),
      scope: { type: 'personal', label: 'My Workspace' },
      tree: buildHackmdFolderTree([]),
    }));

    act(() => {
      result.current.queuePendingRecentNote(recent({ noteId: 'missing', title: 'Missing note' }));
    });

    await waitFor(() => {
      expect(removeRecentNoteEntry).toHaveBeenCalledWith({ provider: 'hackmd', workspace: null, id: 'missing' });
    });
    expect(toast.info).toHaveBeenCalledWith('“Missing note” is no longer available in this workspace.');
    expect(result.current.getPendingRecentNote()).toBeNull();
  });

  it('waits until the pending note target team scope is active and loaded', () => {
    const revealNoteEntry = vi.fn(async () => true);

    const { result } = renderHook(() => usePendingRecentNoteRestore({
      isWorkspaceFetching: false,
      isWorkspaceLoading: false,
      removeRecentNoteEntry: vi.fn(),
      revealNoteEntry,
      scope: { type: 'personal', label: 'My Workspace' },
      tree: buildHackmdFolderTree([note({ id: 'team-note', title: 'Team note', workspace: 'team-one' })]),
    }));

    act(() => {
      result.current.queuePendingRecentNote(recent({ noteId: 'team-note', workspace: 'team-one' }));
    });

    expect(revealNoteEntry).not.toHaveBeenCalled();
    expect(result.current.getPendingRecentNote()?.noteId).toBe('team-note');
  });

  it('waits for the Local Vault snapshot before restoring a local recent note', async () => {
    const localRecent = recent({ noteId: 'local-note', vaultId: 'vault-a', provider: 'vault', workspace: null });
    const loadedTree = buildHackmdFolderTree([note({
      id: 'local-note',
      title: 'Local note',
      provider: 'vault', workspace: null,
    })]);
    const revealNoteEntry = vi.fn(async () => true);
    const removeRecentNoteEntry = vi.fn();
    const { result, rerender } = renderHook(({ isWorkspaceLoading, tree }) => usePendingRecentNoteRestore({
      isWorkspaceFetching: false,
      isWorkspaceLoading,
      removeRecentNoteEntry,
      revealNoteEntry,
      scope: { type: 'local', label: 'Local Vault', vaultId: 'vault-a' },
      tree,
    }), {
      initialProps: { isWorkspaceLoading: true, tree: buildHackmdFolderTree([]) },
    });

    act(() => {
      result.current.queuePendingRecentNote(localRecent);
    });

    expect(result.current.getPendingRecentNote()).toEqual(localRecent);
    expect(removeRecentNoteEntry).not.toHaveBeenCalled();

    rerender({ isWorkspaceLoading: false, tree: loadedTree });

    await waitFor(() => expect(revealNoteEntry).toHaveBeenCalledWith(loadedTree.allNotes[0]));
    expect(removeRecentNoteEntry).not.toHaveBeenCalled();
    expect(result.current.getPendingRecentNote()).toBeNull();
  });

  it('restores a recent note from retained workspace data after a refresh error', async () => {
    const loadedTree = buildHackmdFolderTree([note({
      id: 'local-note',
      title: 'Local note',
      provider: 'vault', workspace: null,
    })]);
    const revealNoteEntry = vi.fn(async () => true);
    const removeRecentNoteEntry = vi.fn();
    const { result } = renderHook(() => usePendingRecentNoteRestore({
      isWorkspaceFetching: false,
      isWorkspaceLoading: true,
      removeRecentNoteEntry,
      revealNoteEntry,
      scope: { type: 'local', label: 'Local Vault', vaultId: 'vault-a' },
      tree: loadedTree,
    }));

    act(() => {
      result.current.queuePendingRecentNote(recent({
        vaultId: 'vault-a',
        noteId: 'local-note',
        provider: 'vault', workspace: null,
      }));
    });

    await waitFor(() => expect(revealNoteEntry).toHaveBeenCalledWith(loadedTree.allNotes[0]));
    expect(removeRecentNoteEntry).not.toHaveBeenCalled();
    expect(result.current.getPendingRecentNote()).toBeNull();
  });
});
