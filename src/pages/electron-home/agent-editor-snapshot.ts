import {
  formatWorkspaceId,
  MAX_AGENT_EDITOR_TABS,
  MAX_AGENT_TAB_TITLE_LENGTH,
  type AgentEditorSelection,
  type AgentEditorSnapshot,
  type AgentEditorTab,
} from '@/lib/agent-bridge';
import type { NoteSearchScope } from '@/lib/note-index';
import { EDITOR_SELECTOR, editorAt } from '@/core/editors';
import { formatResourceUri } from '@/core/resource-uri';

import { toTabNoteIdentity, type NoteIdentity, type NoteWorkspaceState, type OpenNoteTab } from './note-workspace';

/** The active pane's editor, when one is open. */
export function getActiveEditor() {
  return editorAt(document.querySelector(`[data-active-pane="true"] [data-hackdesk-focus="editor"] ${EDITOR_SELECTOR}`));
}

/**
 * The selection in the active pane's editor, when that editor shows `content`; otherwise null, so
 * offsets never point into other text.
 */
export function readActiveEditorSelection(content: string): AgentEditorSelection | null {
  const editor = getActiveEditor();
  return editor?.getText() === content ? editor.getSelection() : null;
}

function tabWorkspace(tab: OpenNoteTab, windowScope: NoteSearchScope | null) {
  if (tab.kind === 'draft' || tab.kind === 'blank') return null;
  if (tab.provider === 'vault') return windowScope?.type === 'local' ? formatWorkspaceId(windowScope) : null;
  return tab.provider === 'hackmd' ? formatWorkspaceId({ type: 'hackmd', teamPath: tab.workspace }) : null;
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
  return getNoteResourceUri(toTabNoteIdentity(tab), findLocalNote);
}

/** The resource URI of a saved note; null for a Local Vault note whose folder no longer lists it. */
export function getNoteResourceUri(note: NoteIdentity, findLocalNote: (noteId: string) => LocalNoteLocation | null) {
  if (note.provider === 'vault') {
    const location = findLocalNote(note.id);
    return location ? formatResourceUri({ scheme: 'vault', vaultId: location.vaultId, path: location.relativePath }) : null;
  }
  return formatResourceUri(note.provider === 'hackmd'
    ? { scheme: 'hackmd', noteId: note.id, teamPath: note.workspace }
    : { scheme: 'plugin', provider: note.provider, noteId: note.id });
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
