import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';

import { buildAgentEditorSnapshot, getTabResourceUri, readActiveEditorSelection } from './agent-editor-snapshot';
import { LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import type { NoteWorkspaceState, OpenNoteTab } from './note-workspace';

const savedTab = (tabId: string, noteId: string, teamPath: string | null, title: string): OpenNoteTab => ({
  tabId, noteId, teamPath, title, shortId: null, updatedAtMillis: null,
});

const state: Pick<NoteWorkspaceState, 'tabs' | 'panes' | 'activePaneId'> = {
  tabs: {
    a: savedTab('a', 'note-a', null, 'Mine'),
    b: savedTab('b', 'note-b', 'atlas', 'Team plan'),
    c: { kind: 'draft', tabId: 'c', draftId: 'draft-c', title: 'Untitled', shortId: null, updatedAtMillis: null },
    d: savedTab('d', 'vault-note', LOCAL_VAULT_TEAM_PATH, 'Vault note'),
    e: { kind: 'blank', tabId: 'e', title: 'New Tab' },
  },
  panes: [
    { paneId: 'left', tabIds: ['a', 'b', 'missing'], activeTabId: 'a' },
    { paneId: 'right', tabIds: ['c', 'd', 'e'], activeTabId: 'd' },
  ],
  activePaneId: 'right',
};
const contents: Record<string, string> = { a: '# Mine', b: '# Team plan', c: 'draft text', d: '# Vault note\n\nedited' };

function snapshot(overrides: Partial<Parameters<typeof buildAgentEditorSnapshot>[0]> = {}) {
  return buildAgentEditorSnapshot({
    state,
    windowScope: { type: 'local', vaultId: 'vault-1' },
    findLocalNote: noteId => (noteId === 'vault-note' ? { vaultId: 'vault-1', relativePath: 'Projects/Vault note.md' } : null),
    getTabTitle: tab => tab.title,
    getTabContent: tab => contents[tab.tabId] ?? '',
    isTabDirty: tab => tab.tabId === 'd' || tab.tabId === 'c',
    readSelection: content => ({ from: 0, to: 12, text: content.slice(0, 12) }),
    ...overrides,
  });
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('agent editor snapshot', () => {
  it('lists every tab pane by pane, with the workspace each saved note belongs to', () => {
    expect(snapshot().tabs).toEqual([
      { tabId: 'a', kind: 'note', noteId: 'note-a', uri: 'hackmd://note/note-a', workspace: 'hackmd:personal', title: 'Mine', unsaved: false, active: false },
      { tabId: 'b', kind: 'note', noteId: 'note-b', uri: 'hackmd://team/atlas/note/note-b', workspace: 'hackmd:team:atlas', title: 'Team plan', unsaved: false, active: false },
      { tabId: 'c', kind: 'draft', noteId: null, uri: 'draft://draft-c', workspace: null, title: 'Untitled', unsaved: true, active: false },
      { tabId: 'd', kind: 'note', noteId: 'vault-note', uri: 'vault://vault-1/Projects/Vault%20note.md', workspace: 'local:vault-1', title: 'Vault note', unsaved: true, active: true },
      { tabId: 'e', kind: 'blank', noteId: null, uri: null, workspace: null, title: 'New Tab', unsaved: false, active: false },
    ]);
  });

  it('gives the active tab its current text, unsaved edits included, and its selection', () => {
    expect(snapshot()).toMatchObject({
      workspace: 'local:vault-1',
      activeTab: {
        tabId: 'd',
        content: '# Vault note\n\nedited',
        selection: { from: 0, to: 12, text: '# Vault note' },
      },
    });
  });

  it('cuts long tab titles so the window can always answer', () => {
    const result = snapshot({ getTabTitle: () => 'T'.repeat(5_000) });
    expect(result.tabs.every(tab => tab.title.length === 1_000)).toBe(true);
  });

  it('has no workspace for History or for vault notes outside a local window', () => {
    const result = snapshot({ windowScope: null });
    expect(result.workspace).toBeNull();
    expect(result.tabs.find(tab => tab.tabId === 'd')?.workspace).toBeNull();
  });

  it('shows an empty active tab without text or selection, and no active tab without one', () => {
    const blank = snapshot({ state: { ...state, panes: [{ paneId: 'right', tabIds: ['e'], activeTabId: 'e' }] } });
    expect(blank.activeTab).toMatchObject({ tabId: 'e', content: '', selection: null });

    const none = snapshot({ state: { ...state, panes: [{ paneId: 'right', tabIds: [], activeTabId: null }] } });
    expect(none).toEqual({ workspace: 'local:vault-1', tabs: [], activeTab: null });
  });
});

describe('tab resource URI', () => {
  it('has none for a vault note its folder no longer lists', () => {
    const tab: OpenNoteTab = { tabId: 'x', noteId: 'gone', teamPath: LOCAL_VAULT_TEAM_PATH, title: 'Gone', shortId: null, updatedAtMillis: null };
    expect(getTabResourceUri(tab, () => null)).toBeNull();
  });
});

describe('active editor selection', () => {
  function mountEditor(doc: string, anchor: number, head: number) {
    const pane = document.createElement('div');
    pane.dataset.activePane = 'true';
    const editor = document.createElement('div');
    editor.dataset.hackdeskFocus = 'editor';
    pane.append(editor);
    document.body.append(pane);
    return new EditorView({
      parent: editor,
      state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head) }),
    });
  }

  it('reads the main selection of the active pane editor', () => {
    const view = mountEditor('# Plan\n\nShip it', 8, 12);
    expect(readActiveEditorSelection('# Plan\n\nShip it')).toEqual({ from: 8, to: 12, text: 'Ship' });
    view.destroy();
  });

  it('gives nothing when the editor shows other text, or there is no active editor', () => {
    const view = mountEditor('# Other', 0, 3);
    expect(readActiveEditorSelection('# Plan')).toBeNull();
    view.destroy();
    document.body.innerHTML = '';
    expect(readActiveEditorSelection('# Plan')).toBeNull();
  });
});
