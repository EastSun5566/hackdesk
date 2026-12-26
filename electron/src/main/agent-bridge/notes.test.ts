import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NOTE_MATCH_END, NOTE_MATCH_START } from '../../../../src/lib/note-index';
import { defaultLocalVaultSettings } from '../../../../src/lib/settings';
import type { StoredNote } from '../note-index/note-store';
import { formatWorkspaceId, parseWorkspaceId } from '../../../../src/lib/agent-bridge';
import { createAgentNotes } from './notes';

const vaults = {
  ...defaultLocalVaultSettings,
  vaults: [
    { id: 'settings-a', path: '/Users/me/Notes' },
    { id: 'settings-b', path: '/Users/me/Work' },
    { id: 'settings-gone', path: '/Volumes/Removed' },
  ],
  activeVaultId: 'settings-b',
};
const ownIds: Record<string, string> = { 'settings-a': 'vault-a', 'settings-b': 'vault-b' };

function stored(overrides: Partial<StoredNote>): StoredNote {
  return { source: 'local', workspace: 'vault-a', noteId: 'n1', title: 'Indexed title', content: 'indexed text', revision: null, meta: JSON.stringify({ relativePath: 'Projects/Q3 plan.md' }), ...overrides };
}

const noteIndex = {
  search: vi.fn(),
  listNotes: vi.fn(),
  getNote: vi.fn(),
  indexedWorkspaces: vi.fn(),
};
const open = vi.fn();

function createNotes() {
  return createAgentNotes({
    noteIndex,
    readSettings: async () => ({ localVault: vaults }),
    vault: { getWorkspace: async (id: string) => ownIds[id] ?? null },
    getOpener: () => ({ open }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  noteIndex.indexedWorkspaces.mockReturnValue({
    local: [{ vaultId: 'vault-a', noteCount: 12 }, { vaultId: 'vault-forgotten', noteCount: 9 }],
    hackmd: [{ teamPath: null, noteCount: 4 }, { teamPath: 'atlas', noteCount: 2 }],
  });
});

describe('agent bridge workspace ids', () => {
  it('round-trips vault, personal and team ids', () => {
    for (const scope of [
      { type: 'local' as const, vaultId: 'vault-a' },
      { type: 'hackmd' as const, teamPath: null },
      { type: 'hackmd' as const, teamPath: 'atlas' },
    ]) {
      expect(parseWorkspaceId(formatWorkspaceId(scope))).toEqual(scope);
    }
    expect(formatWorkspaceId({ type: 'hackmd', teamPath: null })).toBe('hackmd:personal');
  });

  it('rejects ids of no known kind', () => {
    for (const id of ['', 'local:', 'hackmd:team:', 'hackmd:', 'vault-a', 'team:atlas']) {
      expect(parseWorkspaceId(id), id).toBeNull();
    }
  });
});

describe('agent notes', () => {
  it('lists configured vaults by folder name and the HackMD workspaces with kept notes, without paths', async () => {
    const workspaces = await createNotes().listWorkspaces();

    expect(workspaces).toEqual([
      { id: 'local:vault-a', name: 'Notes', notes: 12 },
      { id: 'local:vault-b', name: 'Work', notes: 0 },
      { id: 'hackmd:personal', name: 'My Workspace', notes: 4 },
      { id: 'hackmd:team:atlas', name: 'atlas', notes: 2 },
    ]);
    expect(JSON.stringify(workspaces)).not.toContain('/Users');
  });

  it('knows what Settings calls a vault', async () => {
    expect(await createNotes().getVaultSettingsId('vault-b')).toBe('settings-b');
    expect(await createNotes().getVaultSettingsId('vault-forgotten')).toBeNull();
  });

  it('lists the notes of every workspace, or of one, by their URIs', async () => {
    noteIndex.listNotes.mockImplementation((scope: { vaultId?: string; teamPath?: string }) => {
      if (scope.vaultId === 'vault-a') return [stored({}), stored({ noteId: 'n2', title: 'Nowhere', meta: null })];
      return scope.teamPath === 'atlas' ? [{ noteId: 'h1', title: 'Roadmap', meta: null }] : [];
    });
    expect(await createNotes().list(null)).toEqual([
      { uri: 'vault://vault-a/Projects/Q3%20plan.md', title: 'Indexed title' },
      { uri: 'hackmd://team/atlas/note/h1', title: 'Roadmap' },
    ]);
    expect(await createNotes().list('hackmd:team:atlas')).toEqual([{ uri: 'hackmd://team/atlas/note/h1', title: 'Roadmap' }]);
  });

  it('searches every workspace, best matches of each first, and turns match markers into Markdown bold', async () => {
    const snippet = `…the ${NOTE_MATCH_START}plan${NOTE_MATCH_END} is…`;
    noteIndex.getNote.mockReturnValue(stored({}));
    noteIndex.search.mockImplementation(({ scope }: { scope: { vaultId?: string; teamPath?: string | null } }) => ({
      matches: scope.vaultId === 'vault-a' ? [{ noteId: 'n1', title: 'Plan', snippet }, { noteId: 'n1', title: 'Plan 2', snippet }]
        : scope.teamPath === null ? [{ noteId: 'h1', title: 'Mine', snippet }] : [],
      indexedCount: 12,
    }));

    const all = await createNotes().search(null, 'plan', 5);
    expect(all.map(({ title }) => title)).toEqual(['Plan', 'Mine', 'Plan 2']);
    expect(all[0]).toEqual({ uri: 'vault://vault-a/Projects/Q3%20plan.md', title: 'Plan', snippet: '…the **plan** is…' });
    expect(await createNotes().search(null, 'plan', 2)).toHaveLength(2);

    noteIndex.search.mockClear();
    await createNotes().search('hackmd:team:atlas', 'plan', 5);
    expect(noteIndex.search.mock.calls).toEqual([[{ query: 'plan', scope: { type: 'hackmd', teamPath: 'atlas' }, limit: 5 }]]);
  });

  it('refuses vaults that are no longer configured, even when their notes are still indexed, and says which there are', async () => {
    await expect(createNotes().search('local:vault-forgotten', 'plan', 5)).rejects.toThrow('There is no workspace local:vault-forgotten. There are: local:vault-a (Notes),');
    await expect(createNotes().list('nonsense')).rejects.toThrow('There is no workspace nonsense.');
    expect(noteIndex.search).not.toHaveBeenCalled();
    expect(noteIndex.listNotes).not.toHaveBeenCalled();
  });

  it('lets agents use Local Vault notes, new notes, and others only once the user has opened them', async () => {
    const check = (uri: string, open: (string | null)[] = []) => createNotes().checkReadable(uri, async () => open);
    noteIndex.getNote.mockImplementation((_scope, noteId: string) => (noteId === 'kept' ? stored({}) : null));
    for (const uri of ['vault://vault-a/Plan.md', 'draft://d1', 'hackmd://team/atlas/note/kept']) await expect(check(uri), uri).resolves.toBeUndefined();
    expect(noteIndex.getNote).toHaveBeenLastCalledWith({ type: 'hackmd', teamPath: 'atlas' }, 'kept');
    for (const uri of ['hackmd://note/never', 'box://note/a']) {
      await expect(check(uri), uri).rejects.toThrow('Ask the user to open it.');
      await expect(check(uri, [null, uri]), uri).resolves.toBeUndefined();
    }
    for (const uri of ['Plan.md', '/Users/me/Plan.md', 'vault://vault-a/../Plan.md']) await expect(check(uri), uri).rejects.toMatchObject({ exit: 2 });
  });

  it('reads a note with its unsaved edits', async () => {
    open.mockResolvedValueOnce({ title: 'Plan', text: 'Edited', unsaved: { id: 'u', version: 2 } }).mockResolvedValueOnce({ title: 'Plan', text: 'Saved', unsaved: null });
    expect(await createNotes().open('vault://vault-a/Plan.md')).toEqual({ title: 'Plan', text: 'Edited', unsaved: true });
    expect(await createNotes().open('vault://vault-a/Plan.md')).toEqual({ title: 'Plan', text: 'Saved', unsaved: false });
    expect(open).toHaveBeenCalledWith('vault://vault-a/Plan.md');
  });
});
