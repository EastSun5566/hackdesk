import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { toast } from '@/components/ui/toast';

import type { NoteSummary, TeamSummary } from '@/lib/electron-api';
import type { QuickOpenFolderResult } from '@/lib/electron-quick-open';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import { useWorkbenchQuickOpen, type WorkbenchQuickOpenOptions } from './useWorkbenchQuickOpen';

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

function createOptions(overrides: Partial<WorkbenchQuickOpenOptions> = {}): WorkbenchQuickOpenOptions {
  const tree = buildHackmdFolderTree([
    note({ id: 'note-1', title: 'Loaded note' }),
  ]);

  return {
    localVaultId: 'vault-a',
    expandNavigator: vi.fn(),
    focusNavigator: vi.fn(),
    isWorkspaceFetching: false,
    isWorkspaceLoading: false,
    clearPendingRecentNote: vi.fn(),
    queuePendingRecentNote: vi.fn(),
    removeRecentNoteEntry: vi.fn(),
    revealFolderIds: vi.fn(),
    revealNoteEntry: vi.fn(async () => true),
    scope: { type: 'personal', label: 'My Workspace' },
    setSelectedFolderId: vi.fn(),
    setWorkspaceScope: vi.fn(),
    teams: [team()],
    tree,
    ...overrides,
  };
}

describe('useWorkbenchQuickOpen', () => {
  it('ignores a recent note belonging to another or unidentified vault, even if its ID is loaded', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchQuickOpen(options));
    for (const vaultId of ['other-vault', undefined]) {
      result.current.handleQuickOpenRecentNote(recent({ provider: 'vault', workspace: null, vaultId }));
    }
    expect(options.revealNoteEntry).not.toHaveBeenCalled();
    expect(options.queuePendingRecentNote).not.toHaveBeenCalled();
    expect(options.removeRecentNoteEntry).not.toHaveBeenCalled();
    expect(options.setWorkspaceScope).not.toHaveBeenCalled();
  });
  it('reveals a recent note that is already loaded', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchQuickOpen(options));

    result.current.handleQuickOpenRecentNote(recent());

    expect(options.clearPendingRecentNote).toHaveBeenCalledOnce();
    expect(options.revealNoteEntry).toHaveBeenCalledWith(options.tree.allNotes[0], undefined);
    expect(options.removeRecentNoteEntry).not.toHaveBeenCalled();
  });

  it('removes a missing recent note from the loaded current scope', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchQuickOpen(options));

    result.current.handleQuickOpenRecentNote(recent({ noteId: 'missing', title: 'Missing note' }));

    expect(options.removeRecentNoteEntry).toHaveBeenCalledWith({ provider: 'hackmd', workspace: null, id: 'missing' });
    expect(toast.info).toHaveBeenCalledWith('“Missing note” is no longer available in this workspace.');
    expect(options.setWorkspaceScope).not.toHaveBeenCalled();
  });

  it('switches to a team scope before opening a team recent note', () => {
    const options = createOptions();
    const entry = recent({ noteId: 'team-note', workspace: 'team-one', title: 'Team note' });
    const { result } = renderHook(() => useWorkbenchQuickOpen(options));

    result.current.handleQuickOpenRecentNote(entry);

    expect(options.queuePendingRecentNote).toHaveBeenCalledWith(entry);
    expect(options.setWorkspaceScope).toHaveBeenCalledWith({
      label: 'Team One',
      teamPath: 'team-one',
      type: 'team',
    });
    expect(options.focusNavigator).toHaveBeenCalledOnce();
  });

  it('switches to Local Vault before opening a local recent note', () => {
    const options = createOptions();
    const entry = recent({ noteId: 'local-note', vaultId: 'vault-a', provider: 'vault', workspace: null, title: 'Local note' });
    const { result } = renderHook(() => useWorkbenchQuickOpen(options));

    result.current.handleQuickOpenRecentNote(entry);

    expect(options.queuePendingRecentNote).toHaveBeenCalledWith(entry);
    expect(options.setWorkspaceScope).toHaveBeenCalledWith({ type: 'local', label: 'Local Vault' });
    expect(toast.info).toHaveBeenCalledWith('Loading Local Vault before opening “Local note”.');
    expect(options.focusNavigator).toHaveBeenCalledOnce();
  });

  it('opens folder quick-open results through navigator focus', () => {
    const options = createOptions();
    const folder: QuickOpenFolderResult = {
      ancestorIds: ['parent'],
      id: 'folder-a',
      label: 'Parent / Folder A',
      name: 'Folder A',
      noteCount: 2,
    };
    const { result } = renderHook(() => useWorkbenchQuickOpen(options));

    result.current.handleQuickOpenFolder(folder);

    expect(options.expandNavigator).toHaveBeenCalledOnce();
    expect(options.revealFolderIds).toHaveBeenCalledWith(['parent', 'folder-a']);
    expect(options.setSelectedFolderId).toHaveBeenCalledWith('folder-a');
    expect(options.focusNavigator).toHaveBeenCalledOnce();
  });

  it('reveals note quick-open results directly', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchQuickOpen(options));

    result.current.handleQuickOpenNote(options.tree.allNotes[0]);

    expect(options.revealNoteEntry).toHaveBeenCalledWith(options.tree.allNotes[0]);
  });
});
