import type { NoteSearchScope } from './note-index';

/**
 * How an agent names a workspace: `local:<vault id>` for a Local Vault folder, `hackmd:personal`
 * for My Workspace, and `hackmd:team:<team path>` for a team. Folder paths never appear.
 */
export type AgentBridgeWorkspaceId = string;

const PERSONAL_ID = 'hackmd:personal';
const TEAM_PREFIX = 'hackmd:team:';
const LOCAL_PREFIX = 'local:';

export function formatWorkspaceId(scope: NoteSearchScope): AgentBridgeWorkspaceId {
  if (scope.type === 'local') return `${LOCAL_PREFIX}${scope.vaultId}`;
  return scope.teamPath === null ? PERSONAL_ID : `${TEAM_PREFIX}${scope.teamPath}`;
}

export function parseWorkspaceId(id: string): NoteSearchScope | null {
  if (id === PERSONAL_ID) return { type: 'hackmd', teamPath: null };
  if (id.startsWith(TEAM_PREFIX) && id.length > TEAM_PREFIX.length) return { type: 'hackmd', teamPath: id.slice(TEAM_PREFIX.length) };
  if (id.startsWith(LOCAL_PREFIX) && id.length > LOCAL_PREFIX.length) return { type: 'local', vaultId: id.slice(LOCAL_PREFIX.length) };
  return null;
}

/** The longest text an agent may send or receive in one note: any vault file HackDesk opens (10 MiB) fits. */
export const MAX_AGENT_NOTE_LENGTH = 10 * 1024 * 1024;
/** Tab titles in a snapshot are cut to this length. */
export const MAX_AGENT_TAB_TITLE_LENGTH = 1_000;
export const MAX_AGENT_EDITOR_TABS = 500;

export type AgentEditorTab = {
  tabId: string;
  /** A saved note, a new note not saved yet, or an empty tab. */
  kind: 'note' | 'draft' | 'blank';
  /** For a saved note, the id /v1/notes reads it by; null otherwise. */
  noteId: string | null;
  /**
   * What the tab shows, as a resource URI (`hackmd://…`, `vault://…`, `draft://…`; see
   * src/core/resource-uri.ts); null for an empty tab.
   */
  uri: string | null;
  /** The workspace the note belongs to, as /v1/workspaces names it; null when it has none yet. */
  workspace: AgentBridgeWorkspaceId | null;
  title: string;
  /** Edited in HackDesk since it was last saved. */
  unsaved: boolean;
  active: boolean;
};

/** Offsets into the content, in UTF-16 code units; `from` equals `to` for a plain cursor. */
export type AgentEditorSelection = { from: number; to: number; text: string };

/** What the HackDesk window in front shows, including edits not saved yet. */
export type AgentEditorSnapshot = {
  /** The window's workspace, or null for History, which mixes workspaces. */
  workspace: AgentBridgeWorkspaceId | null;
  tabs: AgentEditorTab[];
  activeTab: (AgentEditorTab & { content: string; selection: AgentEditorSelection | null }) | null;
};

export type AgentDraftResult = { accepted: true } | { accepted: false; error: string };

/** A proposed replacement for an open tab's text, which the user accepts or discards in HackDesk. */
export type AgentProposalInput = {
  proposalId: string;
  tabId: string;
  /** The tab's text the agent based its change on; a tab whose text differs is not offered. */
  baseContent: string;
  content: string;
};

/** Why the window did not show a proposal. */
export type AgentProposalRefusal = 'missing' | 'stale' | 'busy';

export type AgentProposalShown = { shown: true } | { shown: false; reason: AgentProposalRefusal; error: string };

/**
 * What became of a proposal: still waiting, put into the editor (unsaved), discarded, or no longer
 * applicable because the note changed before the user accepted it.
 */
export type AgentProposalStatus = 'pending' | 'accepted' | 'discarded' | 'expired';

export type AgentProposalDecision = { proposalId: string; status: Exclude<AgentProposalStatus, 'pending'> };

/** The renderer's answer to an agent request the main process sent it. */
export type AgentRequestAck =
  | { requestId: string; type: 'agent:editor-snapshot'; snapshot: AgentEditorSnapshot }
  | ({ requestId: string; type: 'agent:create-draft' } & AgentDraftResult)
  | ({ requestId: string; type: 'agent:propose-edit' } & AgentProposalShown)
  /** `problem` is what is wrong with the plugin, or null when it has started. */
  | { requestId: string; type: 'agent:start-plugin'; problem: string | null }
  /** `error` is why the command failed, or null. */
  | { requestId: string; type: 'agent:run-command'; value?: unknown; error: string | null };

/**
 * One agent's skill folder: whether that agent is on this computer, whether HackDesk's skill is
 * there, and whether another skill already uses the name.
 */
export type AgentSkillTarget = { id: string; label: string; detected: boolean; installed: boolean; conflict: boolean };

/** The hackdesk command for terminals and coding agents. */
export type HackDeskCommandInfo = {
  /**
   * `link`: Install puts the command at `location`, ~/.local/bin/hackdesk. `path` (Windows): the
   * user adds `location`, the folder HackDesk keeps it in, to PATH.
   */
  method: 'link' | 'path';
  location: string;
  /** This HackDesk's command is at the location; on Windows, the folder is in PATH. */
  installed: boolean;
  /** The command of another copy of HackDesk (moved, updated or removed) is there; Install replaces it. */
  outdated: boolean;
  /** Something else is there, which HackDesk leaves alone. */
  conflict: boolean;
  /**
   * Why Install would make a command that stops working, or null. On macOS: HackDesk runs from a
   * temporary copy (opened straight from Downloads) or from its disk image.
   */
  blocked: string | null;
};

/** What Settings shows about agent access. */
export type AgentBridgeInfo = {
  /** Listening now; it starts with the setting and stops with it. */
  running: boolean;
  skills: AgentSkillTarget[];
  /** Null when this build has no hackdesk command to offer. */
  command: HackDeskCommandInfo | null;
};
