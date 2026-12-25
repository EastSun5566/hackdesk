import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { toast } from '@/components/ui/toast';

import { setPluginProviders } from '@/core/providers/features';
import type { NoteSummary, TeamSummary } from '@/lib/electron-api';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import { useOpenNoteTarget, type UseOpenNoteTargetOptions } from './useOpenNoteTarget';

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
    folderPaths: input.folderPaths ?? [],
    lastChangeUser: null,
    permalink: null,
    publishLink: `https://hackmd.io/${input.id}`,
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: input.shortId ?? input.id,
    tags: input.tags ?? [],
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

function team(overrides: Partial<TeamSummary> = {}): TeamSummary {
  return {
    createdAtMillis: null,
    description: null,
    id: 'team-1',
    logo: null,
    name: 'Team One',
    ownerId: null,
    path: 'team-one',
    upgraded: false,
    visibility: 'private',
    ...overrides,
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

function createOptions(overrides: Partial<UseOpenNoteTargetOptions> = {}): UseOpenNoteTargetOptions {
  const tree = buildHackmdFolderTree([
    note({ id: 'note-1', title: 'Loaded note' }),
  ]);

  return {
    listedNotes: [],
    expandNavigator: vi.fn(),
    focusNavigator: vi.fn(),
    isWorkspaceFetching: false,
    isWorkspaceLoading: false,
    requestSelectNote: vi.fn(async () => true),
    removeRecentNoteEntry: vi.fn(),
    revealNoteEntry: vi.fn(async () => true),
    scope: { type: 'personal', label: 'My Workspace' },
    setWorkspaceScope: vi.fn(),
    teams: [team()],
    tree,
    ...overrides,
  };
}

describe('useOpenNoteTarget', () => {
  it('opens a listed Local Vault note of another folder than the open one', () => {
    const other = note({ id: 'b.md', title: 'B', provider: 'vault', workspace: null });
    const options = createOptions({ localVaultId: 'vault-a', listedNotes: [other] });
    const { result } = renderHook(() => useOpenNoteTarget(options));

    act(() => { result.current.openNoteTarget(recent({ noteId: 'b.md', provider: 'vault', workspace: null, vaultId: 'vault-b' })); });
    expect(options.requestSelectNote).toHaveBeenCalledExactlyOnceWith(other, expect.objectContaining({ trackRecent: true }));

    expect(options.expandNavigator).not.toHaveBeenCalled();
    act(() => { result.current.openNoteTarget(recent({ noteId: 'b.md', provider: 'vault', workspace: null, vaultId: 'vault-b' }), { reveal: true }); });
    expect(options.requestSelectNote).toHaveBeenCalledTimes(2);
    expect(options.expandNavigator).toHaveBeenCalledOnce();

    act(() => { result.current.openNoteTarget(recent({ noteId: 'closed.md', provider: 'vault', workspace: null, vaultId: 'vault-c' })); });
    expect(options.requestSelectNote).toHaveBeenCalledTimes(2);
  });

  it('queues a note of a plugin before its workspace opens, and opens a link in it directly', () => {
    const box = { type: 'plugin', label: 'Box', provider: 'box' } as const;
    setPluginProviders([{ scheme: 'box', title: 'Box', features: null }]);
    const entry = recent({ noteId: 'a', provider: 'box' });
    const options = createOptions();
    const { result } = renderHook(() => useOpenNoteTarget(options));
    act(() => result.current.openNoteTarget(entry));
    expect(options.setWorkspaceScope).toHaveBeenCalledWith(box);
    expect(options.requestSelectNote).not.toHaveBeenCalled();

    const inBox = createOptions({ scope: box });
    const { result: opened } = renderHook(() => useOpenNoteTarget(inBox));
    act(() => opened.current.openNoteTarget(entry));
    expect(inBox.requestSelectNote).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', provider: 'box' }), expect.anything());
    expect(inBox.setWorkspaceScope).not.toHaveBeenCalled();
    setPluginProviders([]);
  });

  it('goes to the workspace of a note to reveal it, and shows the sidebar', () => {
    const options = createOptions();
    const { result } = renderHook(() => useOpenNoteTarget(options));
    act(() => result.current.openNoteTarget(recent({ noteId: 'team-note', workspace: 'team-one' }), { reveal: true }));
    expect(options.setWorkspaceScope).toHaveBeenCalledWith({ label: 'Team One', teamPath: 'team-one', type: 'team' });
    expect(options.requestSelectNote).not.toHaveBeenCalled();

    act(() => result.current.openNoteTarget(recent(), { reveal: true }));
    expect(options.revealNoteEntry).toHaveBeenLastCalledWith(options.tree.allNotes[0], { expandNavigator: true });
  });

  it('opens a note to reveal that no workspace lists directly, but not a Local Vault note that is gone', () => {
    const options = createOptions();
    const { result } = renderHook(() => useOpenNoteTarget(options));
    act(() => result.current.openNoteTarget(recent({ noteId: 'someone-else', title: 'Shared plan' }), { reveal: true }));
    expect(options.requestSelectNote).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'someone-else', title: 'Shared plan', workspace: null }),
      { focusEditor: true, trackRecent: true },
    );
    expect(options.removeRecentNoteEntry).not.toHaveBeenCalled();

    const vault = createOptions({ localVaultId: 'vault-a', scope: { type: 'local', label: 'Local Vault', vaultId: 'vault-a' } });
    const { result: local } = renderHook(() => useOpenNoteTarget(vault));
    act(() => local.current.openNoteTarget(recent({ noteId: 'gone.md', provider: 'vault', vaultId: 'vault-a', title: 'Gone' }), { reveal: true }));
    expect(vault.requestSelectNote).not.toHaveBeenCalled();
    expect(vault.removeRecentNoteEntry).toHaveBeenCalledWith({ provider: 'vault', workspace: null, id: 'gone.md' });
    expect(toast.info).toHaveBeenCalledWith('“Gone” is no longer available in this workspace.');
  });

  it('opens a note that its workspace doesn\'t list once that has loaded', () => {
    const team = { type: 'team', label: 'Team One', teamPath: 'team-one' } as const;
    const options = createOptions({ scope: team });
    const { result, rerender } = renderHook((props: UseOpenNoteTargetOptions) => useOpenNoteTarget(props), { initialProps: options });
    act(() => result.current.openNoteTarget(recent({ noteId: 'someone-else' }), { reveal: true }));
    expect(options.setWorkspaceScope).toHaveBeenCalledWith({ type: 'personal', label: 'My Workspace' });
    rerender({ ...options, scope: { type: 'personal', label: 'My Workspace' }, isWorkspaceLoading: true });
    expect(options.requestSelectNote).not.toHaveBeenCalled();
    rerender({ ...options, scope: { type: 'personal', label: 'My Workspace' } });
    expect(options.requestSelectNote).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'someone-else' }), expect.anything());
    expect(options.removeRecentNoteEntry).not.toHaveBeenCalled();
  });

  it('queues a team recent note before switching scope', () => {
    const options = createOptions();
    const { result } = renderHook(() => useOpenNoteTarget(options));

    act(() => {
      result.current.openNoteTarget(recent({
        noteId: 'team-note',
        provider: 'hackmd',
        workspace: 'team-one',
        title: 'Team note',
      }), { reveal: true });
    });

    expect(options.setWorkspaceScope).toHaveBeenCalledWith({
      label: 'Team One',
      teamPath: 'team-one',
      type: 'team',
    });
    expect(toast.info).toHaveBeenCalledWith('Loading Team One before opening “Team note”.');
    expect(options.focusNavigator).toHaveBeenCalledOnce();
  });

  it('opens a linked HackMD note that no loaded list has directly, and a loaded one from its workspace', () => {
    const options = createOptions();
    const { result } = renderHook(() => useOpenNoteTarget(options));

    act(() => result.current.openNoteTarget(recent({ noteId: 'someone-else', shortId: 'abc', title: 'Shared plan' })));
    expect(options.requestSelectNote).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'someone-else', shortId: 'abc', title: 'Shared plan', workspace: null }),
      { focusEditor: true, trackRecent: true },
    );
    expect(options.setWorkspaceScope).not.toHaveBeenCalled();

    // A link (or a book chapter) keeps a hidden sidebar hidden; Quick Open shows where the note is.
    act(() => result.current.openNoteTarget(recent()));
    expect(options.revealNoteEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({ note: expect.objectContaining({ id: 'note-1' }) }),
      { expandNavigator: false },
    );
    act(() => result.current.openNoteTarget(recent(), { reveal: true }));
    expect(options.revealNoteEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({ note: expect.objectContaining({ id: 'note-1' }) }),
      { expandNavigator: true },
    );
  });
});
