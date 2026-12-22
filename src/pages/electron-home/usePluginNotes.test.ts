import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import type { PluginApi } from '@/core/plugin-api';
import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';
import type { NoteLinkTarget } from '@/lib/note-index';

import { LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import type { OpenNoteTab } from './note-workspace';
import { usePluginNotes } from './usePluginNotes';

const provided = vi.hoisted(() => ({ notes: null as PluginApi['proposed']['notes'] | null }));
vi.mock('./built-in-plugins', () => ({
  providePluginNotes: (source: typeof provided.notes) => {
    provided.notes = source;
    return () => { provided.notes = null; };
  },
}));

const documents: Record<string, Partial<DocumentSummary>> = {
  remote: { id: 'long-1', shortId: 'short', permalink: 'hello', userPath: 'me', teamPath: 'team-a' },
  vault: { id: 'v1', teamPath: LOCAL_VAULT_TEAM_PATH, localVaultId: 'vault-1', localRelativePath: 'Notes/a b.md' } as Partial<DocumentSummary>,
};
const linking: NoteLinkTarget[] = [
  { kind: 'hackmd', noteId: 'n', teamPath: 'team-a', title: 'Roadmap', shortId: 'road', snippet: null },
  { kind: 'hackmd', noteId: 'n', teamPath: null, title: 'Mine', shortId: 'mine', snippet: null },
  { kind: 'local', vaultId: 'vault-1', noteId: 'n', title: 'Local', snippet: null },
];
const backlinks = vi.fn(async (_input: unknown) => ({ notes: linking, hackmdIndexed: 2 }));
const openNoteTarget = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  renderHook(() => usePluginNotes({
    api: { noteIndex: { backlinks } } as unknown as HackDeskElectronAPI,
    tabs: Object.fromEntries([...Object.keys(documents), 'loading'].map((tabId) => [tabId, { tabId } as OpenNoteTab])),
    getTabDocument: (tab) => documents[tab.tabId] as DocumentSummary | undefined,
    openNoteTarget,
  }));
});

it('finds links to an open note by every name a link can use', async () => {
  await provided.notes!.backlinks('hackmd://team/team-a/note/long-1');
  expect(backlinks).toHaveBeenLastCalledWith({
    target: { source: 'hackmd', id: 'long-1', shortId: 'short', permalink: 'hello', userPath: 'me', teamPath: 'team-a' },
  });

  await provided.notes!.backlinks('vault://vault-1/Notes/a%20b.md');
  expect(backlinks).toHaveBeenLastCalledWith({ target: { source: 'local', vaultId: 'vault-1', noteId: 'v1' } });

  await expect(provided.notes!.backlinks('hackmd://note/elsewhere')).rejects.toThrow('No open note is at hackmd://note/elsewhere.');
  expect(backlinks).toHaveBeenCalledTimes(2);
});

it('says where each linking note is and opens it there', async () => {
  const notes = await provided.notes!.backlinks('hackmd://team/team-a/note/long-1');
  expect(notes.map(({ title, workspace }) => [title, workspace])).toEqual([
    ['Roadmap', 'Team: team-a'], ['Mine', 'My Workspace'], ['Local', 'Local Vault'],
  ]);
  expect(new Set(notes.map((note) => note.id)).size).toBe(3);

  notes[0].open();
  expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'n', teamPath: 'team-a', shortId: 'road', title: 'Roadmap' }));
  notes[2].open();
  expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ vaultId: 'vault-1', noteId: 'n', teamPath: LOCAL_VAULT_TEAM_PATH }));
});
