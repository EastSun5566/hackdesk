import { basename } from 'node:path';

import { formatWorkspaceId, parseWorkspaceId, type AgentBridgeWorkspaceId } from '../../../../src/lib/agent-bridge';
import type { LocalDocument } from '../../../../src/lib/local-vault';
import { NOTE_MATCH_END, NOTE_MATCH_START, type NoteSearchResponse, type NoteSearchScope } from '../../../../src/lib/note-index';
import type { AppSettings } from '../../../../src/lib/settings';
import type { StoredNote } from '../note-index/note-store';

export type AgentBridgeWorkspace = {
  id: AgentBridgeWorkspaceId;
  kind: 'local' | 'hackmd';
  name: string;
  /** The Local Vault folder HackDesk has open; always false for HackMD. */
  active: boolean;
  /** Notes HackDesk can search and read here: every vault note, or the HackMD notes opened before. */
  noteCount: number;
};

export type AgentBridgeSearchMatch = { noteId: string; title: string; snippet: string };

export type AgentBridgeNote = {
  id: string;
  workspace: AgentBridgeWorkspaceId;
  title: string;
  content: string;
  /** True for a HackMD note's offline copy, which may be older than HackMD. */
  cached: boolean;
};

export type AgentBridgeNotes = {
  listWorkspaces(): Promise<AgentBridgeWorkspace[]>;
  /** Null when the workspace is not one HackDesk has. */
  search(workspace: AgentBridgeWorkspaceId, query: string, limit: number): Promise<{ matches: AgentBridgeSearchMatch[]; indexedCount: number } | null>;
  /** Null when the workspace or the note is not one HackDesk has. */
  readNote(workspace: AgentBridgeWorkspaceId, noteId: string): Promise<AgentBridgeNote | null>;
};

/** The index marks matches with control characters; agents read Markdown, so they become bold. */
function readableSnippet(snippet: string) {
  return snippet.split(NOTE_MATCH_START).join('**').split(NOTE_MATCH_END).join('**');
}

export function createAgentBridgeNotes({ noteIndex, readSettings, readVaultIdentity, readLocalNote }: {
  noteIndex: {
    search(input: { query: string; scope: NoteSearchScope; limit?: number }): NoteSearchResponse;
    getNote(scope: NoteSearchScope, noteId: string): StoredNote | null;
    indexedWorkspaces(): { local: { vaultId: string; noteCount: number }[]; hackmd: { teamPath: string | null; noteCount: number }[] };
  };
  readSettings: () => Promise<Pick<AppSettings, 'localVault'>>;
  readVaultIdentity: (path: string) => Promise<{ rootPath: string; vaultId: string } | null>;
  readLocalNote: (noteId: string) => Promise<LocalDocument>;
}): AgentBridgeNotes {
  /** The folders in Settings that still exist, by the vault id their notes are indexed under. */
  async function configuredVaults() {
    const settings = await readSettings();
    const vaults = new Map<string, { name: string; active: boolean }>();
    for (const vault of settings.localVault.vaults) {
      const identity = await readVaultIdentity(vault.path);
      if (!identity) continue;
      const active = vault.id === settings.localVault.activeVaultId || vaults.get(identity.vaultId)?.active === true;
      vaults.set(identity.vaultId, { name: basename(identity.rootPath), active });
    }
    return vaults;
  }

  /** The scope for a workspace id; a Local Vault only while it is still configured. */
  async function resolve(id: AgentBridgeWorkspaceId) {
    const scope = parseWorkspaceId(id);
    if (scope?.type === 'local' && !(await configuredVaults()).has(scope.vaultId)) return null;
    return scope;
  }

  return {
    async listWorkspaces() {
      const indexed = noteIndex.indexedWorkspaces();
      const local = [...(await configuredVaults())].map(([vaultId, vault]): AgentBridgeWorkspace => ({
        id: formatWorkspaceId({ type: 'local', vaultId }),
        kind: 'local',
        name: vault.name,
        active: vault.active,
        noteCount: indexed.local.find(entry => entry.vaultId === vaultId)?.noteCount ?? 0,
      }));
      const hackmd = indexed.hackmd.map(({ teamPath, noteCount }): AgentBridgeWorkspace => ({
        id: formatWorkspaceId({ type: 'hackmd', teamPath }),
        kind: 'hackmd',
        name: teamPath ?? 'My Workspace',
        active: false,
        noteCount,
      }));
      return [...local, ...hackmd];
    },

    async search(workspace, query, limit) {
      const scope = await resolve(workspace);
      if (!scope) return null;
      const { matches, indexedCount } = noteIndex.search({ query, scope, limit });
      return {
        matches: matches.map(({ noteId, title, snippet }) => ({ noteId, title, snippet: readableSnippet(snippet) })),
        indexedCount,
      };
    },

    async readNote(workspace, noteId) {
      const scope = await resolve(workspace);
      if (!scope) return null;
      // The index says which workspace a note belongs to; a note elsewhere is not found here.
      const stored = noteIndex.getNote(scope, noteId);
      if (!stored) return null;
      if (scope.type === 'hackmd') {
        return { id: noteId, workspace, title: stored.title, content: stored.content, cached: true };
      }
      // A vault note is read from its file, so the agent sees what is on disk now.
      const document = await readLocalNote(noteId);
      return { id: noteId, workspace, title: document.title, content: document.content, cached: false };
    },
  };
}
