import { createHash } from 'node:crypto';
import { basename } from 'node:path';

import type { NoteOpener } from '../../../../src/core/documents/open-notes';
import type { WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import { formatResourceUri, parseResourceUri } from '../../../../src/core/resource-uri';
import { formatWorkspaceId, parseWorkspaceId, type AgentBridgeWorkspaceId } from '../../../../src/lib/agent-bridge';
import { NOTE_MATCH_END, NOTE_MATCH_START, type NoteSearchResponse, type NoteSearchScope } from '../../../../src/lib/note-index';
import type { AppSettings } from '../../../../src/lib/settings';
import type { StoredNote } from '../note-index/note-store';
import { CliError } from './cli';

type AgentWorkspace = {
  id: AgentBridgeWorkspaceId;
  name: string;
  /** Those HackDesk can search and read: every Local Vault note, or the HackMD notes opened before. */
  notes: number;
};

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
 * The notes agents can read (RFC 0002): those of the Local Vault, and the HackMD notes the user opened in HackDesk.
 * What is open in the window comes from the window instead.
 */
export function createAgentNotes({ noteIndex, readSettings, vault, getOpener }: {
  noteIndex: {
    search(input: { query: string; scope: NoteSearchScope; limit?: number }): NoteSearchResponse;
    listNotes(scope: NoteSearchScope): IndexedNote[];
    getNote(scope: NoteSearchScope, noteId: string): StoredNote | null;
    indexedWorkspaces(): { local: { vaultId: string; noteCount: number }[]; hackmd: { teamPath: string | null; noteCount: number }[] };
  };
  readSettings: () => Promise<Pick<AppSettings, 'localVault'>>;
  vault: Pick<WorkspaceProvider, 'getWorkspace'>;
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

  async function listWorkspaces(): Promise<AgentWorkspace[]> {
    const indexed = noteIndex.indexedWorkspaces();
    return [
      ...[...await findVaults()].map(([vaultId, { name }]) => ({
        id: formatWorkspaceId({ type: 'local', vaultId }),
        name,
        notes: indexed.local.find((entry) => entry.vaultId === vaultId)?.noteCount ?? 0,
      })),
      ...indexed.hackmd.map(({ teamPath, noteCount }) => ({
        id: formatWorkspaceId({ type: 'hackmd', teamPath }),
        name: teamPath ?? 'My Workspace',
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
      return (await getScopes(workspace)).flatMap((scope) => noteIndex.listNotes(scope).flatMap((note) => {
        const uri = toUri(scope, note);
        return uri ? [{ uri, title: note.title }] : [];
      }));
    },

    /** Gives the best matches of each workspace first, as how well they match can't be compared between two. */
    async search(workspace: string | null, query: string, limit: number): Promise<(AgentNote & { snippet: string })[]> {
      const found = (await getScopes(workspace)).map((scope) => noteIndex.search({ query, scope, limit }).matches.flatMap(({ noteId, title, snippet }) => {
        const note = scope.type === 'local' ? noteIndex.getNote(scope, noteId) : { noteId, meta: null };
        const uri = note && toUri(scope, note);
        return uri ? [{ uri, title, snippet: toBold(snippet) }] : [];
      }));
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
