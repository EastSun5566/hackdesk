import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PluginApi } from '@/core/plugin-api';
import type { DocumentSummary, FolderPathSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';
import type { NoteLinkTarget, NoteSearchInput, NoteSearchScope } from '@/lib/note-index';

import { rememberNoteSlideType } from './note-kind';
import type { NoteIdentity, OpenNoteTab } from './note-workspace';
import { usePluginNotes } from './usePluginNotes';

const provided = vi.hoisted(() => ({ notes: null as Omit<PluginApi['notes'], 'onDidChange'> | null, tell: vi.fn() }));
vi.mock('./plugins', () => ({
  providePluginNotes: (source: typeof provided.notes) => {
    provided.notes = source;
    return () => { provided.notes = null; };
  },
  tellPluginsNotesChanged: provided.tell,
}));

const local = (id: string, path: string) => ({ id, shortId: path, title: id, provider: 'vault', workspace: null, tags: [], folderPaths: [], localVaultId: 'vault-1', localRelativePath: path }) as Partial<DocumentSummary>;
const documents: Record<string, Partial<DocumentSummary>> = {
  remote: { id: 'long-1', shortId: 'short', permalink: 'hello', userPath: 'me', provider: 'hackmd', workspace: 'team-a' },
  vault: local('v1', 'Notes/a b.md'),
};
const folder = (id: string, parentId: string | null = null) => ({ id, name: id, parentId }) as FolderPathSummary;
const listed = [
  {
    id: 'mine', shortId: 'short-mine', permalink: null, userPath: 'me', provider: 'hackmd', workspace: null, title: 'Mine',
    description: 'About me', tags: ['work'], updatedAtMillis: 5, folderPaths: [folder('plans'), folder('plans-2026', 'plans')],
  },
  { id: 'theirs', shortId: 'short-theirs', permalink: null, userPath: null, provider: 'hackmd', workspace: 'team-a', title: 'Theirs', description: '', tags: [], publishType: 'slide', updatedAtMillis: null, folderPaths: [] },
  local('v2', 'c.md'),
] as NoteSummary[];
const linking: NoteLinkTarget[] = [
  { kind: 'hackmd', noteId: 'n', teamPath: 'team-a', title: 'Roadmap', shortId: 'road', snippet: null },
  { kind: 'hackmd', noteId: 'n', teamPath: null, title: 'Mine', shortId: 'mine', snippet: null },
  { kind: 'local', vaultId: 'vault-1', noteId: 'v2', title: 'Local', snippet: null },
  { kind: 'local', vaultId: 'vault-2', noteId: 'gone', title: 'In a closed folder', snippet: null },
];
const recentNotes = [
  { noteId: 'plan', shortId: 'p', provider: 'hackmd', workspace: 'team-a', title: 'Plan', lastOpenedAtMillis: 2 },
  { noteId: 'v2', shortId: 'c.md', provider: 'vault', workspace: null, vaultId: 'vault-1', title: 'v2', lastOpenedAtMillis: 1 },
  { noteId: 'gone', shortId: 'gone.md', provider: 'vault', workspace: null, vaultId: 'vault-1', title: 'Gone', lastOpenedAtMillis: 0 },
] satisfies ElectronRecentNote[];
const searchText = vi.fn(async (_input: NoteSearchInput) => ({
  matches: [
    { noteId: 'v2', title: 'old name', snippet: 'buy \u0001milk\u0002 and \u0001milk\u0002' },
    { noteId: 'deleted', title: 'Deleted', snippet: '\u0001milk\u0002' },
  ],
  indexedCount: 2,
}));
const backlinks = vi.fn(async (_input: unknown) => ({ notes: linking, hackmdIndexed: 2 }));
const openNoteTarget = vi.fn();
const selectTab = vi.fn();
const readNote = vi.fn(async (uri: string) => {
  if (uri.includes('missing')) throw new Error('Note not found.');
  return { uri, title: 'Read', text: '' };
});

const allListed = buildHackmdFolderTree(listed);

function setup(searchScope: NoteSearchScope | null = { type: 'local', vaultId: 'vault-1' }) {
  const tabs = Object.fromEntries([...Object.keys(documents), 'draft', 'loading'].map((tabId) => [tabId, { tabId } as OpenNoteTab]));
  const api = { noteIndex: { backlinks, search: searchText } } as unknown as HackDeskElectronAPI;
  const paths: Record<string, string> = { v2: 'c.md', v3: 'Not listed.md' };
  const getNoteUri = ({ id, provider, workspace: teamPath }: NoteIdentity) => (provider === 'box' ? `box://note/${id}` : provider === 'vault'
    ? (paths[id] ? `vault://vault-1/${paths[id]}` : null)
    : teamPath ? `hackmd://team/${teamPath}/note/${id}` : `hackmd://note/${id}`);
  const hook = renderHook(({ notes, tree = allListed, recent = recentNotes }) => usePluginNotes({
    api,
    listed: notes,
    tree,
    recentNotes: recent,
    workspaceName: 'Our Workspace',
    searchScope,
    vaultLists: [{ workspace: 'vault-1', notes: [{ id: 'v3', path: 'Not listed.md' }] }] as never,
    workspace: {
      tabs,
      activePaneId: 'right',
      panes: [
        { paneId: 'left', tabIds: ['remote', 'draft'], activeTabId: 'remote' },
        { paneId: 'right', tabIds: ['vault', 'draft'], activeTabId: 'vault' },
      ],
    },
    getNoteUri,
    getTabUri: (tab) => ({ draft: 'draft://d1', remote: 'hackmd://team/team-a/note/long-1' })[tab.tabId] ?? null,
    getTabDocument: (tab) => documents[tab.tabId] as DocumentSummary | undefined,
    readNote,
    openNoteTarget,
    selectTab,
  }), { initialProps: { notes: listed } as { notes: NoteSummary[]; tree?: typeof allListed; recent?: ElectronRecentNote[] } });
  return hook;
}

beforeEach(() => vi.clearAllMocks());

describe('listing notes', () => {
  it('says what each note is called, where it is and what finds it', () => {
    setup();
    const root = allListed.unfiled.id;
    expect(provided.notes!.list()).toEqual([
      {
        uri: 'hackmd://note/mine', title: 'Mine', workspace: 'Our Workspace', folder: 'plans-2026', type: 'note',
        tags: ['work'], updatedAt: 5, keywords: ['About me', 'short-mine', 'me'],
      },
      {
        uri: 'hackmd://team/team-a/note/theirs', title: 'Theirs', workspace: 'Our Workspace', folder: root, type: 'slide',
        tags: [], updatedAt: null, keywords: ['short-theirs', 'team-a'],
      },
      expect.objectContaining({ uri: 'vault://vault-1/c.md', title: 'v2', workspace: 'Our Workspace', folder: root }),
    ]);
  });

  it('says that a note is a deck once opening it shows that', () => {
    setup();
    const [mine] = provided.notes!.list();
    expect(mine.type).toBe('note');
    rememberNoteSlideType('mine', true);
    expect(mine.type).toBe('slide');
    rememberNoteSlideType('mine', false);
    expect(mine.type).toBe('note');
  });

  it('gives no folder for a note of another Local Vault folder than the open one', () => {
    const { rerender } = setup();
    rerender({ notes: listed, tree: buildHackmdFolderTree(listed.slice(0, 2)) });
    expect(provided.notes!.list().map(({ folder: id }) => id)).toEqual(['plans-2026', allListed.unfiled.id, null]);
  });

  it('gives the notes opened last, without those that are gone, and tells plugins when they change', () => {
    const { rerender } = setup();
    const before = provided.notes!.recent();
    expect(before).toEqual([
      { uri: 'hackmd://team/team-a/note/plan', title: 'Plan', workspace: 'Team: team-a' },
      { uri: 'vault://vault-1/c.md', title: 'v2', workspace: 'Our Workspace' },
    ]);
    provided.tell.mockClear();
    rerender({ notes: listed });
    expect(provided.notes!.recent()).toBe(before);
    expect(provided.tell).not.toHaveBeenCalled();
    rerender({ notes: listed, recent: recentNotes.slice(1) });
    expect(provided.notes!.recent()).toEqual(before.slice(1));
    expect(provided.tell).toHaveBeenCalledOnce();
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

describe('searching the text of notes', () => {
  it('gives the listed notes that match, each with the text around the match', async () => {
    setup();
    await expect(provided.notes!.search(' milk ')).resolves.toEqual([
      expect.objectContaining({ uri: 'vault://vault-1/c.md', title: 'v2', workspace: 'Our Workspace', snippet: 'buy milk and milk' }),
    ]);
    expect(searchText).toHaveBeenCalledExactlyOnceWith({ query: 'milk', scope: { type: 'local', vaultId: 'vault-1' } });
    await provided.notes!.search('a'.repeat(300));
    expect(searchText.mock.lastCall?.[0].query).toHaveLength(200);
  });

  it('finds nothing without words, or where HackDesk has no text', async () => {
    setup();
    await expect(provided.notes!.search('  ')).resolves.toEqual([]);
    setup(null);
    await expect(provided.notes!.search('milk')).resolves.toEqual([]);
    expect(searchText).not.toHaveBeenCalled();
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
      { uri: 'vault://vault-1/c.md', title: 'Local', workspace: 'Our Workspace' },
    ]);
  });
});

describe('a note of another plugin', () => {
  it('is listed, has no backlinks, and opens listed or not', async () => {
    const { rerender } = setup();
    rerender({ notes: [{ id: 'a', shortId: 'a', title: 'A', provider: 'box', workspace: null } as NoteSummary] });
    expect(provided.notes!.list()).toEqual([expect.objectContaining({ uri: 'box://note/a', title: 'A', workspace: 'Our Workspace' })]);
    expect(await provided.notes!.backlinks('box://note/a')).toEqual([]);
    expect(backlinks).not.toHaveBeenCalled();
    await provided.notes!.show('box://note/a');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'box', workspace: null, noteId: 'a', title: 'A' }), { reveal: undefined });
    await provided.notes!.show('box://note/b');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'box', workspace: null, noteId: 'b', title: 'Read' }), { reveal: undefined });
  });
});

describe('showing a note', () => {
  beforeEach(() => { setup(); });

  it('opens a listed one without reading it first', async () => {
    await provided.notes!.show('vault://vault-1/c.md');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'v2', vaultId: 'vault-1', provider: 'vault', workspace: null, title: 'v2' }), { reveal: undefined });
    await provided.notes!.show('hackmd://note/mine');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'mine', provider: 'hackmd', workspace: null, shortId: 'short-mine', title: 'Mine' }), { reveal: undefined });
    expect(readNote).not.toHaveBeenCalled();
  });

  it('reveals a listed one, one opened before without reading it, and any other', async () => {
    await provided.notes!.show('hackmd://note/mine', { reveal: true });
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'mine' }), { reveal: true });
    await provided.notes!.show('hackmd://team/team-a/note/plan', { reveal: true });
    expect(openNoteTarget).toHaveBeenLastCalledWith(recentNotes[0], { reveal: true });
    expect(readNote).not.toHaveBeenCalled();
    await provided.notes!.show('hackmd://note/far', { reveal: true });
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'far', title: 'Read' }), { reveal: true });

    await provided.notes!.show('hackmd://team/team-a/note/plan');
    expect(readNote).toHaveBeenLastCalledWith('hackmd://team/team-a/note/plan');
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
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'far', provider: 'hackmd', workspace: 'team-b', title: 'Read' }), { reveal: undefined });
    await provided.notes!.show('vault://vault-1/Not%20listed.md');
    expect(openNoteTarget).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: 'v3', vaultId: 'vault-1', provider: 'vault', workspace: null }), { reveal: undefined });

    openNoteTarget.mockClear();
    await expect(provided.notes!.show('hackmd://note/missing')).rejects.toThrow('Note not found.');
    expect(openNoteTarget).not.toHaveBeenCalled();
  });
});
