import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NOTE_MATCH_END, NOTE_MATCH_START } from '../../../../src/lib/note-index';
import { defaultLocalVaultSettings } from '../../../../src/lib/settings';
import type { StoredNote } from '../note-index/note-store';
import { formatWorkspaceId, parseWorkspaceId } from '../../../../src/lib/agent-bridge';
import { createAgentBridgeNotes } from './notes';

const vaults = {
  ...defaultLocalVaultSettings,
  vaults: [
    { id: 'settings-a', path: '/Users/me/Notes' },
    { id: 'settings-b', path: '/Users/me/Work' },
    { id: 'settings-gone', path: '/Volumes/Removed' },
  ],
  activeVaultId: 'settings-b',
};
const identities: Record<string, { rootPath: string; vaultId: string } | null> = {
  '/Users/me/Notes': { rootPath: '/Users/me/Notes', vaultId: 'vault-a' },
  '/Users/me/Work': { rootPath: '/private/Users/me/Work', vaultId: 'vault-b' },
  '/Volumes/Removed': null,
};

function stored(overrides: Partial<StoredNote>): StoredNote {
  return { source: 'local', workspace: 'vault-a', noteId: 'n1', title: 'Indexed title', content: 'indexed text', revision: null, meta: null, ...overrides };
}

const noteIndex = {
  search: vi.fn(),
  getNote: vi.fn(),
  indexedWorkspaces: vi.fn(),
};
const readLocalNote = vi.fn();

function createNotes() {
  return createAgentBridgeNotes({
    noteIndex,
    readSettings: async () => ({ localVault: vaults }),
    readVaultIdentity: async path => identities[path] ?? null,
    readLocalNote,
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

describe('agent bridge notes', () => {
  it('lists configured vaults by folder name and the HackMD workspaces with kept notes, without paths', async () => {
    const workspaces = await createNotes().listWorkspaces();

    expect(workspaces).toEqual([
      { id: 'local:vault-a', kind: 'local', name: 'Notes', active: false, noteCount: 12 },
      { id: 'local:vault-b', kind: 'local', name: 'Work', active: true, noteCount: 0 },
      { id: 'hackmd:personal', kind: 'hackmd', name: 'My Workspace', active: false, noteCount: 4 },
      { id: 'hackmd:team:atlas', kind: 'hackmd', name: 'atlas', active: false, noteCount: 2 },
    ]);
    expect(JSON.stringify(workspaces)).not.toContain('/Users');
  });

  it('searches a workspace and turns match markers into Markdown bold', async () => {
    noteIndex.search.mockReturnValue({
      matches: [{ noteId: 'n1', title: 'Plan', snippet: `…the ${NOTE_MATCH_START}plan${NOTE_MATCH_END} is…` }],
      indexedCount: 12,
    });

    await expect(createNotes().search('local:vault-a', 'plan', 5)).resolves.toEqual({
      matches: [{ noteId: 'n1', title: 'Plan', snippet: '…the **plan** is…' }],
      indexedCount: 12,
    });
    expect(noteIndex.search).toHaveBeenCalledWith({ query: 'plan', scope: { type: 'local', vaultId: 'vault-a' }, limit: 5 });

    await createNotes().search('hackmd:team:atlas', 'plan', 5);
    expect(noteIndex.search).toHaveBeenLastCalledWith({ query: 'plan', scope: { type: 'hackmd', teamPath: 'atlas' }, limit: 5 });
  });

  it('refuses vaults that are no longer configured, even when their notes are still indexed', async () => {
    const notes = createNotes();
    await expect(notes.search('local:vault-forgotten', 'plan', 5)).resolves.toBeNull();
    await expect(notes.readNote('local:vault-forgotten', 'n1')).resolves.toBeNull();
    await expect(notes.search('nonsense', 'plan', 5)).resolves.toBeNull();
    expect(noteIndex.search).not.toHaveBeenCalled();
    expect(noteIndex.getNote).not.toHaveBeenCalled();
  });

  it('reads a vault note from its file once the index places it in that vault', async () => {
    noteIndex.getNote.mockReturnValue(stored({}));
    readLocalNote.mockResolvedValue({ id: 'n1', title: 'On disk', content: '# On disk now', relativePath: 'plan.md' });

    await expect(createNotes().readNote('local:vault-a', 'n1')).resolves.toEqual({
      id: 'n1',
      workspace: 'local:vault-a',
      title: 'On disk',
      content: '# On disk now',
      cached: false,
    });
    expect(noteIndex.getNote).toHaveBeenCalledWith({ type: 'local', vaultId: 'vault-a' }, 'n1');
  });

  it('does not read a vault note the index has in another vault', async () => {
    noteIndex.getNote.mockReturnValue(null);

    await expect(createNotes().readNote('local:vault-b', 'n1')).resolves.toBeNull();
    expect(readLocalNote).not.toHaveBeenCalled();
  });

  it('reads a HackMD note from its offline copy, marked as cached', async () => {
    noteIndex.getNote.mockReturnValue(stored({ source: 'hackmd', workspace: 'atlas', title: 'Roadmap', content: '# Roadmap' }));

    await expect(createNotes().readNote('hackmd:team:atlas', 'n1')).resolves.toEqual({
      id: 'n1',
      workspace: 'hackmd:team:atlas',
      title: 'Roadmap',
      content: '# Roadmap',
      cached: true,
    });
    expect(noteIndex.getNote).toHaveBeenCalledWith({ type: 'hackmd', teamPath: 'atlas' }, 'n1');
    expect(readLocalNote).not.toHaveBeenCalled();
  });
});
