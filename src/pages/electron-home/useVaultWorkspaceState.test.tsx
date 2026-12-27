import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTE_FINDER_STATE } from '@/lib/electron-note-finder';
import { toDocumentKey } from '@/core/documents/document-key';
import { connectUnsavedNotes } from './unsaved-notes-connection';
import { createMainProcess } from './unsaved-notes.test-utils';
import { useNoteWorkspaceTabs } from './useNoteWorkspaceTabs';
import { useWorkbenchWorkspaceState } from './useWorkbenchWorkspaceState';
import { useWorkbenchFinder } from './useWorkbenchFinder';
import { useElectronHomeShellEffects } from './useElectronHomeShellEffects';
import { type DraftOpenNoteTab } from './note-workspace';
import { draftOf, readStoredWorkspace } from './note-workspace.test-utils';
import type { NoteSummary } from '@/lib/electron-api';

function useFixture(vaultId: string | null) {
  const workspace = useWorkbenchWorkspaceState({ initialWorkspaceScope: { type: 'local', label: 'Local Vault' }, localVaultId: vaultId, manualEmptyWorkspaceRef: { current: false } });
  const tabs = useNoteWorkspaceTabs(workspace.scopeStorageKey);
  const finder = useWorkbenchFinder({ initialScopeStorageKey: workspace.initialScopeStorageKey, scopeStorageKey: workspace.scopeStorageKey, selectedFolderId: workspace.selectedFolderId, setNavigatorCollapsed: () => {} });
  useElectronHomeShellEffects({ expandedFolderIds: workspace.expandedFolderIds, folderStateKey: workspace.folderStateKey, openQuickCaptureDraft: async () => ({ accepted: true }), getAgentEditorSnapshot: () => ({ workspace: null, tabs: [], activeTab: null }), agentActions: { listProblems: () => ({}), run: async () => ({ said: '' }) }, openAgentTab: () => ({ problem: 'not-ready' }), openPath: () => {}, runAction: () => {} });
  return { workspace, tabs, finder };
}

afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); });

describe('vault workspace isolation', () => {
  it.each(['personal', 'team:design'])('applies captured completions to inactive %s, preserving later edits and restart state', (scopeKey) => {
    const main = createMainProcess();
    const notes = connectUnsavedNotes(main.api);
    const useTabs = (scope: string) => useNoteWorkspaceTabs(scope, false, { notes });
    const { result, rerender, unmount } = renderHook(useTabs, { initialProps: scopeKey });
    act(() => { result.current.openDraftNote({ title: 'Submitted', content: 'Submitted body' }); });
    const tabId = result.current.activeTab!.tabId;
    const { draftId } = result.current.activeTab as DraftOpenNoteTab;
    act(() => { result.current.updateDraft(tabId, { title: 'Later title', content: 'Later input' }); });
    const note = { id: 'saved', shortId: 'saved', title: 'Submitted', content: 'Submitted body', provider: 'hackmd', workspace: null, updatedAtMillis: 2 } as NoteSummary;
    rerender('team:other');
    act(() => { void result.current.openRecoverableDraftNote({ title: 'B', content: 'B body' }); });
    const destination = result.current.state;
    main.saved(toDocumentKey(scopeKey, `draft:${draftId}`), note, { title: 'Submitted', text: 'Submitted body' });
    expect(result.current.state).toEqual(destination);
    expect(main.unsaved().find(({ key }) => key === toDocumentKey(scopeKey, 'note:["hackmd",null,"saved"]'))).toMatchObject({
      text: 'Later input', details: { title: 'Later title', baseTitle: 'Submitted', baseContent: 'Submitted body' },
    });
    rerender(scopeKey);
    expect(result.current.state.tabs[tabId]).toMatchObject({ noteId: 'saved' });
    act(() => { result.current.splitActiveTab(); });
    const stateBeforeSave = result.current.state;
    rerender('team:other');
    main.saved(toDocumentKey(scopeKey, 'note:["hackmd",null,"saved"]'), note);
    expect(result.current.state).toEqual(destination);
    rerender(scopeKey);
    expect(result.current.state.backStack).toEqual(stateBeforeSave.backStack);
    expect(result.current.state.activePaneId).toBe(stateBeforeSave.activePaneId);
    unmount();
    const restarted = renderHook(useTabs, { initialProps: scopeKey });
    expect(draftOf(restarted.result.current.state, tabId)).toBeUndefined();
    expect(restarted.result.current.state.panes).toEqual(stateBeforeSave.panes);
  });

  it('flushes last input before debounce, restores dual panes and isolates finder/folders across A → B → A and restart', () => {
    vi.useFakeTimers();
    const { result, rerender, unmount } = renderHook(useFixture, { initialProps: 'A' as string | null });
    act(() => { result.current.tabs.openDraftNote({ content: 'Draft A' }); });
    const tabId = result.current.tabs.activeTab!.tabId;
    act(() => { result.current.tabs.openDraftNote({ content: 'Another A draft' }); });
    act(() => { result.current.tabs.selectTab(result.current.tabs.state.activePaneId, tabId); });
    act(() => {
      result.current.tabs.splitActiveTab();
      result.current.tabs.updateDraft(tabId, { title: 'A', content: 'Last input, before debounce' });
      result.current.finder.setFinderState({ ...DEFAULT_NOTE_FINDER_STATE, query: 'A search' });
      result.current.workspace.setExpandedFolderIds(new Set(['A folder']));
      result.current.workspace.setSelectedFolderId('A selection');
    });
    const stateA = result.current.tabs.state;
    expect(stateA.backStack.length).toBeGreaterThan(0);
    rerender('B');
    expect(result.current.tabs.state.tabs).toEqual({});
    expect(result.current.finder.activeFinderState.query).toBe('');
    expect(result.current.workspace.selectedFolderId).toBeNull();
    expect(result.current.workspace.expandedFolderIds.size).toBe(0);
    expect(draftOf(readStoredWorkspace('local:A'), tabId).content).toBe('Last input, before debounce');
    act(() => { void result.current.tabs.openRecoverableDraftNote({ content: 'Draft B' }); });
    rerender('A');
    expect(result.current.tabs.state).toEqual(stateA);
    expect(result.current.finder.activeFinderState.query).toBe('A search');
    expect(result.current.workspace.expandedFolderIds).toEqual(new Set(['A folder']));
    expect(result.current.workspace.selectedFolderId).toBeNull();
    unmount();
    const restarted = renderHook(useFixture, { initialProps: 'A' as string | null });
    expect(restarted.result.current.tabs.state.panes).toEqual(stateA.panes);
    expect(restarted.result.current.tabs.state.drafts).toEqual(stateA.drafts);
    expect(restarted.result.current.finder.activeFinderState.query).toBe('A search');
    restarted.rerender('B');
    expect(Object.values(restarted.result.current.tabs.state.drafts)[0].content).toBe('Draft B');
  });

  it('does not restore or persist an unidentified Local workspace or accept a Quick Hack draft', async () => {
    const { result, rerender } = renderHook(useFixture, { initialProps: null as string | null });
    expect(result.current.workspace.scopeStorageKey).toBeNull();
    await expect(result.current.tabs.openRecoverableDraftNote({ content: 'Keep in popup' })).rejects.toThrow('still loading');
    act(() => { result.current.tabs.openDraftNote({ content: 'Cannot persist' }); });
    expect(localStorage.length).toBe(0);
    rerender('A');
    expect(result.current.tabs.state.scopeKey).toBe('local:A');
  });

  it('retains remote keys and restores remote tabs independently', () => {
    const { result, rerender } = renderHook(useNoteWorkspaceTabs, { initialProps: 'personal' as string | null });
    act(() => { void result.current.openRecoverableDraftNote({ content: 'Remote draft' }); });
    const personal = result.current.state;
    rerender('local:A');
    expect(result.current.state.tabs).toEqual({});
    rerender('team:design');
    expect(result.current.state.scopeKey).toBe('team:design');
    rerender('personal');
    expect(result.current.state).toEqual(personal);
    expect(localStorage.getItem('hackdesk_note_workspace:personal')).toContain('Remote draft');
  });
});
