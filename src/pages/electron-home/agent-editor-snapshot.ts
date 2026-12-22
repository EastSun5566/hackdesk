import { EditorView } from '@codemirror/view';

import {
  formatWorkspaceId,
  MAX_AGENT_EDITOR_TABS,
  MAX_AGENT_TAB_TITLE_LENGTH,
  type AgentEditorSelection,
  type AgentEditorSnapshot,
  type AgentEditorTab,
} from '@/lib/agent-bridge';
import type { NoteSearchScope } from '@/lib/note-index';
import { formatResourceUri } from '@/core/resource-uri';

import { LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import type { NoteIdentity, NoteWorkspaceState, OpenNoteTab } from './note-workspace';

const ACTIVE_EDITOR_SELECTOR = '[data-active-pane="true"] [data-hackdesk-focus="editor"] .cm-content';

/** The active pane's editor, when one is open. */
export function findActiveEditorView(root: ParentNode = document) {
  const element = root.querySelector<HTMLElement>(ACTIVE_EDITOR_SELECTOR);
  return element ? EditorView.findFromDOM(element) : null;
}

/**
 * The selection in the active pane's editor, when that editor shows `content`; otherwise null, so
 * offsets never point into other text.
 */
export function readActiveEditorSelection(content: string, root: ParentNode = document): AgentEditorSelection | null {
  const view = findActiveEditorView(root);
  if (!view || view.state.doc.toString() !== content) return null;
  const { from, to } = view.state.selection.main;
  return { from, to, text: view.state.sliceDoc(from, to) };
}

function tabWorkspace(tab: OpenNoteTab, windowScope: NoteSearchScope | null) {
  if (tab.kind === 'draft' || tab.kind === 'blank') return null;
  if (tab.teamPath === LOCAL_VAULT_TEAM_PATH) return windowScope?.type === 'local' ? formatWorkspaceId(windowScope) : null;
  return formatWorkspaceId({ type: 'hackmd', teamPath: tab.teamPath });
}

/** Where a Local Vault note lives: its folder and its path in that folder. */
export type LocalNoteLocation = { vaultId: string; relativePath: string };

/**
 * The resource URI of what a tab shows (rfcs/0001-plugin-system.md): null for an empty tab, and for
 * a Local Vault note whose folder no longer lists it.
 */
export function getTabResourceUri(tab: OpenNoteTab, findLocalNote: (noteId: string) => LocalNoteLocation | null) {
  if (tab.kind === 'blank') return null;
  if (tab.kind === 'draft') return formatResourceUri({ scheme: 'draft', draftId: tab.draftId });
  return getNoteResourceUri({ id: tab.noteId, teamPath: tab.teamPath }, findLocalNote);
}

/** The resource URI of a saved note; null for a Local Vault note whose folder no longer lists it. */
export function getNoteResourceUri(note: NoteIdentity, findLocalNote: (noteId: string) => LocalNoteLocation | null) {
  if (note.teamPath === LOCAL_VAULT_TEAM_PATH) {
    const location = findLocalNote(note.id);
    return location ? formatResourceUri({ scheme: 'vault', vaultId: location.vaultId, path: location.relativePath }) : null;
  }
  return formatResourceUri({ scheme: 'hackmd', noteId: note.id, teamPath: note.teamPath ?? null });
}

/** What the window shows, for an agent: its tabs pane by pane, and the active note's text and selection. */
export function buildAgentEditorSnapshot({ state, windowScope, findLocalNote, getTabTitle, getTabContent, isTabDirty, readSelection }: {
  state: Pick<NoteWorkspaceState, 'tabs' | 'panes' | 'activePaneId'>;
  windowScope: NoteSearchScope | null;
  findLocalNote: (noteId: string) => LocalNoteLocation | null;
  getTabTitle: (tab: OpenNoteTab) => string;
  getTabContent: (tab: OpenNoteTab) => string;
  isTabDirty: (tab: OpenNoteTab) => boolean;
  readSelection: (content: string) => AgentEditorSelection | null;
}): AgentEditorSnapshot {
  const activeTabId = state.panes.find(pane => pane.paneId === state.activePaneId)?.activeTabId ?? null;
  const tabs: AgentEditorTab[] = [];
  for (const pane of state.panes) {
    for (const tabId of pane.tabIds) {
      if (tabs.length >= MAX_AGENT_EDITOR_TABS) break;
      const tab = state.tabs[tabId];
      if (!tab) continue;
      tabs.push({
        tabId,
        kind: tab.kind ?? 'note',
        noteId: tab.kind === 'draft' || tab.kind === 'blank' ? null : tab.noteId,
        uri: getTabResourceUri(tab, findLocalNote),
        workspace: tabWorkspace(tab, windowScope),
        title: getTabTitle(tab).slice(0, MAX_AGENT_TAB_TITLE_LENGTH),
        unsaved: isTabDirty(tab),
        active: tabId === activeTabId,
      });
    }
  }
  const active = tabs.find(tab => tab.active);
  const activeTab = activeTabId ? state.tabs[activeTabId] : undefined;
  const content = activeTab && activeTab.kind !== 'blank' ? getTabContent(activeTab) : '';
  return {
    workspace: windowScope ? formatWorkspaceId(windowScope) : null,
    tabs,
    activeTab: active ? { ...active, content, selection: active.kind === 'blank' ? null : readSelection(content) } : null,
  };
}
