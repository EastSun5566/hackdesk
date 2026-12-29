import { createHash } from 'node:crypto';
import { basename } from 'node:path';

import type { NoteOpener } from '../../../../src/core/documents/open-notes';
import type { NoteProvider } from '../../../../src/core/providers/note-provider';
import type { WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import { formatResourceUri, parseResourceUri } from '../../../../src/core/resource-uri';
import { formatWorkspaceId, parseWorkspaceId, type AgentBridgeWorkspaceId } from '../../../../src/lib/agent-bridge';
import type { RepositoryValue, TeamSummary } from '../../../../src/lib/electron-api';
import { NOTE_MATCH_END, NOTE_MATCH_START, type NoteSearchResponse, type NoteSearchScope } from '../../../../src/lib/note-index';
import type { AppSettings } from '../../../../src/lib/settings';
import type { StoredNote } from '../note-index/note-store';
import { CliError } from './cli';

type AgentWorkspace = {
  id: AgentBridgeWorkspaceId;
  name: string;
  /** Those HackDesk can search by their text: every Local Vault note, or the HackMD notes opened before. */
  notes: number;
};

/** Where the user changes what agents may do. */
export const SETTINGS_PLACE = 'Settings → AI → Agent access';

type AgentNote = { uri: string; title: string };

export type IndexedNote = Pick<StoredNote, 'noteId' | 'title' | 'meta'>;

/** The index marks matches with control characters; agents read Markdown, so they become bold. */
const toBold = (snippet: string) => snippet.replaceAll(NOTE_MATCH_START, '**').replaceAll(NOTE_MATCH_END, '**');

/** Names a note's text, so a change to it shows. */
export const getTextVersion = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8);

/** Null for a Local Vault note the index doesn't know the place of. */
function toUri(scope: NoteSearchScope, { noteId, meta }: Pick<IndexedNote, 'noteId' | 'meta'>) {
  if (scope.type === 'hackmd') return formatResourceUri({ scheme: 'hackmd', noteId, teamPath: scope.teamPath });
  const { relativePath } = JSON.parse(meta ?? '{}') as { relativePath?: string };
  return relativePath ? formatResourceUri({ scheme: 'vault', vaultId: scope.vaultId, path: relativePath }) : null;
}

/**
 * The notes agents can read (RFC 0002): those of the Local Vault, and the HackMD notes the user opened in HackDesk, or
 * all of them when a switch says so. What is open in the window comes from the window instead.
 */
export function createAgentNotes({ noteIndex, readSettings, vault, hackmd, getOpener }: {
  noteIndex: {
    search(input: { query: string; scope: NoteSearchScope; limit?: number }): NoteSearchResponse;
    listNotes(scope: NoteSearchScope): IndexedNote[];
    getNote(scope: NoteSearchScope, noteId: string): StoredNote | null;
    indexedWorkspaces(): { local: { vaultId: string; noteCount: number }[]; hackmd: { teamPath: string | null; noteCount: number }[] };
  };
  readSettings: () => Promise<Pick<AppSettings, 'localVault' | 'agentBridge'>>;
  vault: Pick<WorkspaceProvider, 'getWorkspace'>;
  hackmd: { listTeams: () => Promise<RepositoryValue<TeamSummary[]>>; listNotes: NoteProvider['listNotes'] };
  getOpener: () => Pick<NoteOpener, 'open'>;
}) {
  /** The folders in Settings that still exist, by the id their notes are indexed under. */
  async function findVaults() {
    const { localVault } = await readSettings();
    const vaults = new Map<string, { settingsId: string; name: string }>();
    for (const { id, path } of localVault.vaults) {
      const vaultId = await vault.getWorkspace(id);
      if (vaultId !== null && !vaults.has(vaultId)) vaults.set(vaultId, { settingsId: id, name: basename(path) });
    }
    return vaults;
  }

  const canUseUnopened = async () => (await readSettings()).agentBridge.unopenedNotes;

  /** The HackMD workspaces with notes for agents. */
  async function listHackmdWorkspaces() {
    const { hackmd: opened } = noteIndex.indexedWorkspaces();
    if (!await canUseUnopened()) return opened.map((workspace) => ({ ...workspace, name: workspace.teamPath ?? 'My Workspace' }));
    const { data: teams } = await hackmd.listTeams();
    const all = [
      // Nobody may be signed in.
      ...(teams ? [{ teamPath: null, name: 'My Workspace' }, ...teams.map(({ path, name }) => ({ teamPath: path, name }))] : []),
    ];
    const missing = opened.filter(({ teamPath }) => !all.some((workspace) => workspace.teamPath === teamPath))
      .map(({ teamPath }) => ({ teamPath, name: teamPath ?? 'My Workspace' }));
    return [...all, ...missing].map((workspace) => ({
      ...workspace, noteCount: opened.find(({ teamPath }) => teamPath === workspace.teamPath)?.noteCount ?? 0,
    }));
  }

  /** The notes of a workspace that the index doesn't have, as HackMD lists them. */
  async function listUnopened(scope: NoteSearchScope): Promise<AgentNote[]> {
    if (scope.type !== 'hackmd' || !await canUseUnopened()) return [];
    // Without a connection there is nothing more to give.
    const listed = (await hackmd.listNotes(scope.teamPath)).data ?? [];
    const known = new Set(noteIndex.listNotes(scope).map(({ noteId }) => noteId));
    return listed.filter(({ id }) => !known.has(id)).map(({ id, title }) => ({ uri: toUri(scope, { noteId: id, meta: null })!, title }));
  }

  async function listWorkspaces(): Promise<AgentWorkspace[]> {
    const indexed = noteIndex.indexedWorkspaces();
    return [
      ...[...await findVaults()].map(([vaultId, { name }]) => ({
        id: formatWorkspaceId({ type: 'local', vaultId }),
        name,
        notes: indexed.local.find((entry) => entry.vaultId === vaultId)?.noteCount ?? 0,
      })),
      ...(await listHackmdWorkspaces()).map(({ teamPath, name, noteCount }) => ({
        id: formatWorkspaceId({ type: 'hackmd', teamPath }),
        name,
        notes: noteCount,
      })),
    ];
  }

  /** The workspace asked for, or all of them. */
  async function getScopes(id: string | null) {
    const workspaces = await listWorkspaces();
    if (id !== null && !workspaces.some((workspace) => workspace.id === id)) {
      const known = workspaces.map((workspace) => `${workspace.id} (${workspace.name})`).join(', ');
      throw new CliError(`There is no workspace ${id}.${known ? ` There are: ${known}` : ''}`);
    }
    return workspaces.filter((workspace) => id === null || workspace.id === id).map((workspace) => parseWorkspaceId(workspace.id)!);
  }

  return {
    listWorkspaces,

    /** What Settings calls a Local Vault folder, or null. */
    getVaultSettingsId: async (vaultId: string) => (await findVaults()).get(vaultId)?.settingsId ?? null,

    async list(workspace: string | null): Promise<AgentNote[]> {
      const lists = await Promise.all((await getScopes(workspace)).map(async (scope) => [
        ...noteIndex.listNotes(scope).flatMap((note) => {
          const uri = toUri(scope, note);
          return uri ? [{ uri, title: note.title }] : [];
        }),
        ...await listUnopened(scope),
      ]));
      return lists.flat();
    },

    /**
     * Gives the best matches of each workspace first, as how well they match can't be compared between two. A note that
     * was never opened is found only by its title.
     */
    async search(workspace: string | null, query: string, limit: number): Promise<(AgentNote & { snippet: string })[]> {
      const words = query.toLowerCase().split(/\s+/);
      const found = await Promise.all((await getScopes(workspace)).map(async (scope) => [
        ...noteIndex.search({ query, scope, limit }).matches.flatMap(({ noteId, title, snippet }) => {
          const note = scope.type === 'local' ? noteIndex.getNote(scope, noteId) : { noteId, meta: null };
          const uri = note && toUri(scope, note);
          return uri ? [{ uri, title, snippet: toBold(snippet) }] : [];
        }),
        ...(await listUnopened(scope)).filter(({ title }) => words.every((word) => title.toLowerCase().includes(word))).map((note) => ({ ...note, snippet: '' })),
      ]));
      const longest = Math.max(0, ...found.map(({ length }) => length));
      return Array.from({ length: longest }, (_, rank) => found.flatMap((matches) => matches.slice(rank, rank + 1))).flat().slice(0, limit);
    },

    /** Fails for a note agents can't read, unless the window has it open. */
    async checkReadable(uri: string, openUris: () => Promise<(string | null)[]>) {
      const ref = parseResourceUri(uri);
      if (!ref) throw new CliError(`${uri} is not the URI of a note. hackdesk state, list and search give them.`, 2);
      if (ref.scheme === 'vault' || ref.scheme === 'draft') return;
      if (ref.scheme === 'hackmd' && noteIndex.getNote({ type: 'hackmd', teamPath: ref.teamPath }, ref.noteId)) return;
      if ((await openUris()).includes(uri)) return;
      if (ref.scheme === 'hackmd') {
        if (await canUseUnopened()) return;
        throw new CliError(`The user has not opened ${uri} in HackDesk. Ask them to open it, or to turn on “Let agents use HackMD notes you haven’t opened” in ${SETTINGS_PLACE}.`);
      }
      throw new CliError(`Agents can only use notes from ${ref.scheme}:// that the user has opened in HackDesk, and ${uri} is not one. Ask the user to open it.`);
    },

    /** Unsaved edits included. */
    async open(uri: string) {
      const { title, text, unsaved } = await getOpener().open(uri);
      return { title, text, unsaved: unsaved !== null };
    },
  };
}

export type AgentNotes = ReturnType<typeof createAgentNotes>;
