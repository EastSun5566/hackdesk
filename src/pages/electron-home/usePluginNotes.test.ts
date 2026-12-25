import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PluginApi } from '@/core/plugin-api';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';
import type { NoteLinkTarget } from '@/lib/note-index';

import type { OpenNoteTab } from './note-workspace';
import { usePluginNotes } from './usePluginNotes';

const provided = vi.hoisted(() => ({ notes: null as Omit<PluginApi['notes'], 'onDidChange'> | null, tell: vi.fn() }));
vi.mock('./plugins', () => ({
  providePluginNotes: (source: typeof provided.notes) => {
    provided.notes = source;
    return () => { provided.notes = null; };
  },
  tellPluginsNotesChanged: provided.tell,
}));

const local = (id: string, path: string) => ({ id, shortId: path, title: id, provider: 'vault', workspace: null, localVaultId: 'vault-1', localRelativePath: path }) as Partial<DocumentSummary>;
const documents: Record<string, Partial<DocumentSummary>> = {
  remote: { id: 'long-1', shortId: 'short', permalink: 'hello', userPath: 'me', provider: 'hackmd', workspace: 'team-a' },
  vault: local('v1', 'Notes/a b.md'),
};
const listed = [
  { id: 'mine', shortId: 'short-mine', permalink: null, userPath: 'me', provider: 'hackmd', workspace: null, title: 'Mine' },
  { id: 'theirs', shortId: 'short-theirs', permalink: null, userPath: null, provider: 'hackmd', workspace: 'team-a', title: 'Theirs' },
  local('v2', 'c.md'),
] as NoteSummary[];
const linking: NoteLinkTarget[] = [
  { kind: 'hackmd', noteId: 'n', teamPath: 'team-a', title: 'Roadmap', shortId: 'road', snippet: null },
  { kind: 'hackmd', noteId: 'n', teamPath: null, title: 'Mine', shortId: 'mine', snippet: null },
  { kind: 'local', vaultId: 'vault-1', noteId: 'v2', title: 'Local', snippet: null },
  { kind: 'local', vaultId: 'vault-2', noteId: 'gone', title: 'In a closed folder', snippet: null },
];
const backlinks = vi.fn(async (_input: unknown) => ({ notes: linking, hackmdIndexed: 2 }));
const openNoteTarget = vi.fn();
const selectTab = vi.fn();
const readNote = vi.fn(async (uri: string) => {
  if (uri.includes('missing')) throw new Error('Note not found.');
  return { uri, title: 'Read', text: '' };
});

function setup() {
  const tabs = Object.fromEntries([...Object.keys(documents), 'draft', 'loading'].map((tabId) => [tabId, { tabId } as OpenNoteTab]));
  const api = { noteIndex: { backlinks } } as unknown as HackDeskElectronAPI;
  const paths: Record<string, string> = { v2: 'c.md', v3: 'Not listed.md' };
  const hook = renderHook(({ notes }: { notes: NoteSummary[] }) => usePluginNotes({
    api,
    listed: notes,
    localSnapshots: [{ vaultId: 'vault-1', notes: [{ id: 'v3', relativePath: 'Not listed.md' }] }] as never,
    workspace: {
      tabs,
      activePaneId: 'right',
      panes: [
        { paneId: 'left', tabIds: ['remote', 'draft'], activeTabId: 'remote' },
        { paneId: 'right', tabIds: ['vault', 'draft'], activeTabId: 'vault' },
      ],
    },
    getNoteUri: ({ id, provider, workspace: teamPath }) => (provider === 'box' ? `box://note/${id}` : provider === 'vault'
      ? (paths[id] ? `vault://vault-1/${paths[id]}` : null)
      : teamPath ? `hackmd://team/${teamPath}/note/${id}` : `hackmd://note/${id}`),
    getTabUri: (tab) => ({ draft: 'draft://d1', remote: 'hackmd://team/team-a/note/long-1' })[tab.tabId] ?? null,
    getTabDocument: (tab) => documents[tab.tabId] as DocumentSummary | undefined,
    readNote,
    openNoteTarget,
    selectTab,
  }), { initialProps: { notes: listed } });
  return hook;
}

beforeEach(() => vi.clearAllMocks());

describe('listing notes', () => {
  it('names each note and where it is', () => {
    setup();
    expect(provided.notes!.list()).toEqual([
      { uri: 'hackmd://note/mine', title: 'Mine', workspace: 'My Workspace' },
      { uri: 'hackmd://team/team-a/note/theirs', title: 'Theirs', workspace: 'Team: team-a' },
      { uri: 'vault://vault-1/c.md', title: 'v2', workspace: 'Local Vault' },
    ]);
  });

  it('gives the same list until it changes, and then tells plugins', () => {
    const { rerender } = setup();
    const before = provided.notes!.list();
    provided.tell.mockClear();
    rerender({ notes: listed });
    expect(provided.notes!.list()).toBe(before);
    expect(provided.tell).not.toHaveBeenCalled();

    rerender({ notes: listed.slice(1) });
    expect(provided.tell).toHaveBeenCalledOnce();
    expect(provided.notes!.list()).toEqual(before.slice(1));
  });
});

describe('backlinks', () => {
  beforeEach(() => { setup(); });

  it('finds links to an open or listed note by every name a link can use', async () => {
    await provided.notes!.backlinks('hackmd://team/team-a/note/long-1');
    expect(backlinks).toHaveBeenLastCalledWith({
      target: { source: 'hackmd', id: 'long-1', shortId: 'short', permalink: 'hello', userPath: 'me', teamPath: 'team-a' },
    });
    await provided.notes!.backlinks('vault://vault-1/Notes/a%20b.md');
    expect(backlinks).toHaveBeenLastCalledWith({ target: { source: 'local', vaultId: 'vault-1', noteId: 'v1' } });
    await provided.notes!.backlinks('hackmd://note/mine');
    expect(backlinks).toHaveBeenLastCalledWith({
      target: { source: 'hackmd', id: 'mine', shortId: 'short-mine', permalink: null, userPath: 'me', teamPath: null },
    });

    await expect(provided.notes!.backlinks('hackmd://note/elsewhere')).rejects.toThrow('No open or listed note is at hackmd://note/elsewhere.');
    expect(backlinks).toHaveBeenCalledTimes(3);
  });

  it('says where each linking note is, without those that can\'t be shown', async () => {
    await expect(provided.notes!.backlinks('hackmd://note/mine')).resolves.toEqual([
      { uri: 'hackmd://team/team-a/note/n', title: 'Roadmap', workspace: 'Team: team-a' },
      { uri: 'hackmd://note/n', title: 'Mine', workspace: 'My Workspace' },
      { uri: 'vault://vault-1/c.md', title: 'Local', workspace: 'Local Vault' },
    ]);
  });
});

describe('a note of another plugin', () => {
  it('is listed, has no backlinks, and opens listed or not', async () => {
    const { rerender } = setup();
    rerender({ notes: [{ id: 'a', shortId: 'a', title: 'A', provider: 'box', workspace: null } as NoteSummary] });
    expect(provided.notes!.list()).toEqual([{ uri: 'box://note/a', title: 'A', workspace: 'box' }]);
    expect(await provided.notes!.backlinks('box://note/a')).toEqual([]);
    expect(backlinks).not.toHaveBeenCalled();
    await provided.notes!.show('box://note/a');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'box', workspace: null, noteId: 'a', title: 'A' }));
    await provided.notes!.show('box://note/b');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'box', workspace: null, noteId: 'b', title: 'Read' }));
  });
});

describe('showing a note', () => {
  beforeEach(() => { setup(); });

  it('opens a listed one without reading it first', async () => {
    await provided.notes!.show('vault://vault-1/c.md');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'v2', vaultId: 'vault-1', provider: 'vault', workspace: null, title: 'v2' }));
    await provided.notes!.show('hackmd://note/mine');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'mine', provider: 'hackmd', workspace: null, shortId: 'short-mine', title: 'Mine' }));
    expect(readNote).not.toHaveBeenCalled();
  });

  it('goes to the tab of one that is only open, in the active pane first', async () => {
    await provided.notes!.show('draft://d1');
    expect(selectTab).toHaveBeenLastCalledWith('right', 'draft');
    await provided.notes!.show('hackmd://team/team-a/note/long-1');
    expect(selectTab).toHaveBeenLastCalledWith('left', 'remote');
    expect(openNoteTarget).not.toHaveBeenCalled();
  });

  it('opens any other note HackDesk can read, and fails when there is none', async () => {
    await provided.notes!.show('hackmd://team/team-b/note/far');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'far', provider: 'hackmd', workspace: 'team-b', title: 'Read' }));
    await provided.notes!.show('vault://vault-1/Not%20listed.md');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'v3', vaultId: 'vault-1', provider: 'vault', workspace: null }));

    openNoteTarget.mockClear();
    await expect(provided.notes!.show('hackmd://note/missing')).rejects.toThrow('Note not found.');
    expect(openNoteTarget).not.toHaveBeenCalled();
  });
});
