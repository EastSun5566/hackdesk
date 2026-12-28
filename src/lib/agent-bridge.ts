import type { NoteSearchScope } from './note-index';
import type { PluginQuestion } from './user-plugins';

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
  /**
   * What the tab shows, as a resource URI (`hackmd://…`, `vault://…`, `draft://…`; see
   * src/core/resource-uri.ts); null for an empty tab.
   */
  uri: string | null;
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

/** Runs one of HackDesk's own commands, on a note or else on what is active. */
export type AgentActionInput = {
  commandId: string;
  note: string | null;
  args: Record<string, unknown>;
  /** What the user has agreed to. When the command would ask anything else by now, it asks again. */
  confirmed: AgentConfirm | null;
};

/**
 * What the command did, or why it could not, or what the user has to agree to first. Then it runs with `again`, which
 * names what it acts on, as the user may choose another note before they answer.
 */
export type AgentActionResult = { said: string } | { error: string } | { ask: AgentConfirm; again: Pick<AgentActionInput, 'note' | 'args'> };

/** What HackDesk asks the user before it does something for an agent. */
export type AgentConfirm = {
  title: string;
  /** What happens. */
  detail: string;
  /** What it is about, such as the note, as names and values. */
  about?: [name: string, value: string][];
  confirmLabel: string;
  /** It can't be undone in HackDesk. */
  destructive?: boolean;
};

export type AgentQuestionContent =
  | { kind: 'confirm' } & AgentConfirm
  /** An edit of a note, before it is made. */
  | { kind: 'review'; title: string; before: string; after: string }
  /** Whether a plugin may run, or may use more than before. */
  | { kind: 'plugin' } & PluginQuestion;

/** A question of an agent that the user has not answered. */
export type AgentQuestion = { id: string } & AgentQuestionContent;

/** The note an agent edits, for the window to have a tab of, in the background when it is a new tab. */
export type AgentTabInput = {
  /** Names the note, or a new one, in its workspace. */
  draftKey: string;
  title: string;
  /** The workspace that has unsaved text of the note, by its key; null when the window may choose. */
  scopeKey: string | null;
  /** The folder of a Local Vault note: its id, and what Settings calls it. */
  vault: { vaultId: string; settingsId: string } | null;
  /** False when too many notes wait for the user: then only a tab that is there already will do. */
  mayOpen: boolean;
};

export type AgentTab =
  | {
    /** Names the note in every window. */
    key: string;
    /** Names the window. */
    windowId: string;
    /** The tab was opened for this. */
    opened: boolean;
    /** Its workspace is the one on screen. */
    onScreen: boolean;
  }
  /** `full` when a new tab was needed and none may be opened. */
  | { problem: 'full' | 'not-ready' };

/** The renderer's answer to an agent request the main process sent it. */
export type AgentRequestAck =
  | { requestId: string; type: 'agent:editor-snapshot'; snapshot: AgentEditorSnapshot }
  /** Why commands can't run now, by id. One that isn't there can. */
  | { requestId: string; type: 'agent:list-problems'; problems: Record<string, string> }
  | ({ requestId: string; type: 'agent:run-action' } & AgentActionResult)
  | { requestId: string; type: 'agent:open-tab'; tab: AgentTab }
  /** `problem` is what is wrong with the plugin, or null when it has started. */
  | { requestId: string; type: 'agent:start-plugin'; problem: string | null }
  /** `error` is why the command failed, or null. */
  | { requestId: string; type: 'agent:run-command'; value?: unknown; error: string | null };

/**
 * One agent's skill folder: whether that agent is on this computer, whether HackDesk's skill is
 * there, and whether another skill already uses the name.
 */
export type AgentSkillTarget = { id: string; label: string; detected: boolean; installed: boolean; conflict: boolean };

/** An agent on this computer whose hook can tell it with each message what the user looks at, and whether it does. */
export type AgentHookTarget = { id: string; label: string; installed: boolean };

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
  /** Optional for renderer hot reloads against an older main process. */
  hooks?: AgentHookTarget[];
  /** Null when this build has no hackdesk command to offer. */
  command: HackDeskCommandInfo | null;
};
