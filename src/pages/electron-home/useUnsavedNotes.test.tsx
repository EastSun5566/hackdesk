import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { KeptNote } from '@/core/documents/unsaved-notes';
import type { AgentTab } from '@/lib/agent-bridge';
import type { NoteSummary } from '@/lib/electron-api';

import { migrateAccountWorkspaceStorage } from './account-workspace-storage';
import { INITIAL_DRAFT_SCOPE_KEY } from './initial-draft-workspace';
import { seedLocalWorkspaceStorage } from './local-workspace-storage';
import { createEmptyNoteWorkspaceState, getActiveTab, openNoteTab, type PersistedNoteWorkspaceLayout } from './note-workspace';
import { storeEarlierWorkspace, storeWorkspace } from './note-workspace.test-utils';
import { connectUnsavedNotes, type UnsavedNotesConnection } from './unsaved-notes-connection';
import { createMainProcess } from './unsaved-notes.test-utils';
import { useNoteWorkspaceTabs } from './useNoteWorkspaceTabs';
import { toSavedInWorkspace } from './useUnsavedNotes';
import { finishMove } from './workspace-storage';

const note = { id: 'n1', title: 'Note', provider: 'hackmd', workspace: null, content: 'Saved', tags: [], updatedAtMillis: 1 } as unknown as NoteSummary;
const base = { title: 'Note', baseTitle: 'Note', baseContent: 'Saved' };
const key = (scopeKey: string, draftKey = 'note:["hackmd",null,"n1"]') => JSON.stringify([scopeKey, draftKey]);

/** This window on a real main process. */
function openWindow(scopeKey = 'home', kept: KeptNote[] = []) {
  const main = createMainProcess(kept);
  const onSaved = vi.fn();
  const onDiscardedElsewhere = vi.fn();
  const notes = connect(main);
  const rendered = renderHook(({ scope }) => useNoteWorkspaceTabs(scope, false, { notes, onSaved, onDiscardedElsewhere }), { initialProps: { scope: scopeKey } });
  return {
    ...rendered,
    ...main,
    onSaved,
    onDiscardedElsewhere,
    get workspace() { return rendered.result.current; },
    close() {
      rendered.unmount();
      notes.copy.stop();
      main.closeWindow();
    },
  };
}

const stored = (scopeKey = 'home') => JSON.parse(window.localStorage.getItem(`hackdesk_note_workspace:${scopeKey}`)!) as PersistedNoteWorkspaceLayout;
const storedText = (scopeKey?: string) => Object.values(stored(scopeKey).drafts).map(({ content }) => content);
/** The tabs of a workspace as earlier versions stored them, with the unsaved text. */
function storeOldWorkspace(content: string, scopeKey = 'home') {
  const { tabs, tabId } = openTab(scopeKey);
  storeWorkspace({ ...tabs, drafts: { 'note:["hackmd",null,"n1"]': { ...base, content } } });
  return tabId;
}
function openTab(scopeKey: string) {
  const tabs = openNoteTab(createEmptyNoteWorkspaceState(scopeKey), note);
  return { tabs, tabId: getActiveTab(tabs)!.tabId };
}

const connections: UnsavedNotesConnection[] = [];
/** A page has one connection until it is gone. */
function connect({ api }: Pick<ReturnType<typeof createMainProcess>, 'api'>) {
  const notes = connectUnsavedNotes(api)!;
  connections.push(notes);
  return notes;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => { for (const { copy } of connections.splice(0)) copy.stop(); });

describe('unsaved notes shared with other windows', () => {
  it('sends what is typed here, and that it was discarded', () => {
    const page = openWindow();
    act(() => page.workspace.openNote(note));
    const { tabId } = page.workspace.activeTab!;
    expect(page.unsaved()).toEqual([]);
    act(() => page.workspace.updateDraft(tabId, { ...base, content: 'Saved here' }));
    act(() => page.workspace.updateDraft(tabId, { ...base, content: 'Saved here too' }));
    expect(page.unsaved()).toMatchObject([{ key: key('home'), text: 'Saved here too', details: base, windows: 1 }]);
    expect(page.workspace.isTabOpenElsewhere(page.workspace.activeTab!)).toBe(false);
    act(() => page.workspace.clearDraft(tabId));
    expect(page.unsaved()).toEqual([]);
  });

  it('shows what another window typed, also in a workspace that is not in front', () => {
    const page = openWindow();
    act(() => page.workspace.openNote(note));
    page.rerender({ scope: 'away' });
    page.other({ type: 'open', id: 'a', key: key('home'), text: 'Saved there', details: base });
    page.other({ type: 'open', id: 'b', key: key('never opened'), text: 'Saved there', details: base });
    page.other({ type: 'discard', id: 'b', replicaId: 'r', version: 0 });
    expect(page.workspace.getWorkspaceSnapshot('home')!.drafts['note:["hackmd",null,"n1"]']).toEqual({ ...base, content: 'Saved there' });
    expect(page.workspace.getWorkspaceSnapshot('never opened')).toBeNull();
    page.rerender({ scope: 'home' });
    expect(page.workspace.isTabOpenElsewhere(page.workspace.activeTab!)).toBe(true);

    page.other({ type: 'edit', id: 'a', replicaId: 'r', version: 0, changes: [11, [0, '!']], origin: 'editor' });
    expect(page.workspace.state.drafts['note:["hackmd",null,"n1"]'].content).toBe('Saved there!');
    page.other({ type: 'discard', id: 'a', replicaId: 'r', version: 1 });
    expect(page.workspace.state.drafts).toEqual({});
    expect(page.onDiscardedElsewhere.mock.calls).toEqual([[{ provider: 'hackmd', workspace: null, id: 'n1' }, 'Saved there!']]);
  });

  it('takes in what was saved, whichever window asked for it', () => {
    const page = openWindow();
    act(() => page.workspace.openNote(note));
    act(() => page.workspace.updateDraft(page.workspace.activeTab!.tabId, { ...base, content: 'New' }));
    page.saved(key('home'), { ...note, updatedAtMillis: 2 });
    expect(page.workspace.state.drafts).toEqual({});
    expect(page.workspace.activeTab).toMatchObject({ noteId: 'n1', updatedAtMillis: 2 });
    expect(page.onSaved.mock.calls).toEqual([[{
      scopeKey: 'home', identity: { provider: 'hackmd', workspace: null, id: 'n1' }, submittedDraft: { title: 'Note', content: 'New' },
      note: { ...note, content: 'New', updatedAtMillis: 2 },
    }]]);
    expect(page.unsaved()).toEqual([]);
  });

  it('turns a new note into the saved one, with what was typed since, also in a workspace that is not in front', () => {
    const page = openWindow();
    act(() => page.workspace.openDraftNote({ title: 'Plan', content: 'One' }));
    const tab = page.workspace.activeTab!;
    const draftId = 'draftId' in tab ? tab.draftId : '';
    const draftKey = key('home', `draft:${draftId}`);
    expect(page.unsaved()).toMatchObject([{ key: draftKey, text: 'One' }]);
    act(() => page.workspace.updateDraft(tab.tabId, { title: 'Plan', content: 'One two' }));
    page.rerender({ scope: 'away' });
    page.saved(draftKey, { ...note, title: 'Plan' }, { title: 'Plan', text: 'One' });
    expect(page.onSaved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ draftId }));
    page.rerender({ scope: 'home' });
    const rest = { title: 'Plan', baseTitle: 'Plan', baseContent: 'One' };
    expect(page.workspace.state.drafts).toMatchObject({ 'note:["hackmd",null,"n1"]': { ...rest, content: 'One two' } });
    expect(page.workspace.state.tabs[tab.tabId]).toMatchObject({ noteId: 'n1' });
    expect(page.unsaved()).toMatchObject([{ key: key('home'), text: 'One two', details: rest, windows: 1 }]);
    page.saved(key('home'), note);
    expect([page.workspace.state.drafts, page.unsaved()]).toEqual([{}, []]);
  });

  it('has a tab for a note that an agent edits', () => {
    const page = openWindow();
    const draftKey = 'note:["hackmd",null,"n1"]';
    const ask = { draftKey, title: 'Note', scopeKey: null, vault: null, mayOpen: true };
    const open = (input: Partial<typeof ask> & { scopeKey?: string | null }, homeKey: string | null = 'home') => {
      let tab!: AgentTab;
      act(() => { tab = page.workspace.openAgentTab({ ...ask, ...input }, homeKey); });
      return tab;
    };
    act(() => page.workspace.openDraftNote({ title: 'In front', content: '' }));
    const inFront = page.workspace.activeTab;
    expect(open({ mayOpen: false })).toEqual({ problem: 'full' });
    expect(open({}, null)).toEqual({ problem: 'not-ready' });
    expect(open({})).toMatchObject({ key: key('home'), opened: true, onScreen: true });
    expect(page.workspace.activeTab).toBe(inFront);
    expect(Object.values(page.workspace.state.tabs)).toEqual([inFront, expect.objectContaining({ noteId: 'n1', title: 'Note' })]);
    // It has one from here on.
    expect(open({ mayOpen: false })).toMatchObject({ opened: false });
    act(() => page.startForAgent({ key: key('home'), text: 'Saved', details: base }, { from: 5, insert: '!' }, { windowId: null, opened: true }));
    expect(page.workspace.state.drafts[draftKey]).toEqual({ ...base, content: 'Saved!' });

    // Also from another workspace, and in one that is not on screen.
    page.rerender({ scope: 'away' });
    expect(open({ mayOpen: false })).toMatchObject({ key: key('home'), opened: false, onScreen: false });
    const other = 'note:["hackmd",null,"n2"]';
    expect(open({ draftKey: other, title: 'Other' }, 'home')).toMatchObject({ key: key('home', other), opened: true, onScreen: false });
    expect(page.workspace.state.tabs).toEqual({});
    expect(Object.values(page.workspace.getWorkspaceSnapshot('home')!.tabs)).toHaveLength(3);
  });

  it('knows a file by its vault', () => {
    const document = Object.assign({ ...note, provider: 'vault', content: 'New' }, { localVaultId: 'vault', localRevision: 'h' });
    const vaultKey = key('home', 'note:["vault",null,"n1"]');
    expect(toSavedInWorkspace({
      key: vaultKey, nextKey: vaultKey, title: 'Note', text: 'New', details: { title: 'Note' }, note: { kind: 'vault', document },
    })).toMatchObject({ identity: { provider: 'vault', workspace: null, id: 'n1' }, note: document });
  });

  it('keeps the drafts from before HackDesk is set up, and moves them to the first workspace', () => {
    const page = openWindow(INITIAL_DRAFT_SCOPE_KEY);
    act(() => page.workspace.openDraftNote({ content: 'One' }));
    expect(page.unsaved()).toMatchObject([{ text: 'One', windows: 1 }]);
    act(() => page.workspace.transferInitialDrafts('home'));
    page.rerender({ scope: 'home' });
    const [{ key: documentKey, text }, ...others] = page.unsaved();
    expect([JSON.parse(documentKey)[0], text, others]).toEqual(['home', 'One', []]);
  });

  it('keeps unsaved text out of the stored tabs, and opens it with them again', () => {
    const page = openWindow();
    act(() => page.workspace.openNote(note));
    act(() => page.workspace.updateDraft(page.workspace.activeTab!.tabId, { ...base, content: 'Saved here' }));
    act(() => page.workspace.openDraftNote({ title: 'Plan', content: 'One' }));
    const { panes, drafts } = page.workspace.state;
    page.close();
    expect(storedText()).toEqual([]);
    const kept = page.unsaved();
    expect(kept).toMatchObject([{ text: 'Saved here', windows: 0 }, { text: 'One', windows: 0 }]);

    const next = openWindow('home', kept);
    expect(next.workspace.state).toMatchObject({ panes, drafts });
    expect(next.unsaved()).toMatchObject([{ windows: 1 }, { windows: 1 }]);
  });

  it('gives unsaved text without a tab one, unless another window has it open', () => {
    const revision = 'abc';
    const page = openWindow('away', [
      { id: 'a', key: key('home'), text: 'Saved here', details: { ...base, title: 'Renamed', baseRevision: revision } },
      { id: 'b', key: key('home', 'draft:d1'), text: 'One', details: { title: 'Plan' } },
      { id: 'c', key: key('home', 'draft:d2'), text: 'Two', details: { title: 'Open there' } },
      { id: 'd', key: key('home', 'note:["hackmd","team","a:b"]'), text: 'Three', details: base },
      { id: 'e', key: key('other'), text: 'Four', details: base },
    ]);
    page.other({ type: 'hold', id: 'c' });
    page.rerender({ scope: 'home' });
    const { state, activeTab } = page.workspace;
    expect(Object.values(state.tabs)).toMatchObject([
      { kind: 'note', noteId: 'n1', provider: 'hackmd', workspace: null, title: 'Note', localRevision: revision },
      { kind: 'draft', draftId: 'd1', title: 'Plan' },
      { kind: 'note', noteId: 'a:b', provider: 'hackmd', workspace: 'team', title: 'Note' },
    ]);
    expect(activeTab).toMatchObject({ noteId: 'n1' });
    expect(Object.keys(state.drafts)).toEqual(['note:["hackmd",null,"n1"]', 'draft:d1', 'note:["hackmd","team","a:b"]']);
  });

  it('moves text that was stored with the tabs, which keep it until it is on disk', async () => {
    const tabId = storeOldWorkspace('Saved before');
    const before = stored();
    const main = createMainProcess();
    main.flush.mockResolvedValue(false);
    const notes = connect(main);
    const page = renderHook(() => useNoteWorkspaceTabs('home', false, { notes }));
    await act(async () => {});
    expect(page.result.current.activeTab).toMatchObject({ tabId });
    expect(main.unsaved()).toMatchObject([{ key: key('home'), text: 'Saved before', details: base }]);
    act(() => { page.result.current.flush(); });
    expect(storedText()).toEqual(['Saved before']);

    main.flush.mockResolvedValue(true);
    await act(async () => { expect(await page.result.current.retryBackup()).toBe(true); });
    expect(storedText()).toEqual([]);
    expect(JSON.parse(window.localStorage.getItem('hackdesk_note_workspace_before_move_v1:home')!)).toEqual(before);
    expect(Object.keys(stored().tabs)).toEqual([tabId]);
  });

  it('keeps text with the tabs while the main process may not have it', async () => {
    storeOldWorkspace('Saved before');
    const main = createMainProcess();
    const notes = connect(main);
    // Starting over, with an answer that never comes.
    vi.mocked(main.api.unsavedNotes!.send).mockResolvedValueOnce(undefined);
    notes.copy.restart();
    const page = renderHook(() => useNoteWorkspaceTabs('home', false, { notes }));
    await act(async () => {});
    act(() => { page.result.current.flush(); });
    expect([main.unsaved(), storedText()]).toEqual([[], ['Saved before']]);

    act(() => notes.copy.start());
    await act(async () => { await page.result.current.retryBackup(); });
    expect(main.unsaved()).toMatchObject([{ text: 'Saved before' }]);
    expect(storedText()).toEqual([]);
  });

  it('keeps text with the tabs that starts over before it is on disk', async () => {
    storeOldWorkspace('Saved before');
    const main = createMainProcess();
    const notes = connect(main);
    main.flush.mockImplementationOnce(async () => {
      vi.mocked(main.api.unsavedNotes!.send).mockResolvedValueOnce(undefined);
      notes.copy.restart();
      return true;
    });
    const page = renderHook(() => useNoteWorkspaceTabs('home', false, { notes }));
    await act(async () => {});
    act(() => { page.result.current.flush(); });
    expect(storedText()).toEqual(['Saved before']);
  });

  it('keeps text with the tabs that the main process gets only after it wrote to disk', async () => {
    storeOldWorkspace('Saved before');
    const main = createMainProcess();
    main.flush.mockResolvedValue(false);
    const notes = connect(main);
    renderHook(() => useNoteWorkspaceTabs('home', false, { notes }));
    await act(async () => {});
    vi.mocked(main.api.unsavedNotes!.send).mockResolvedValueOnce(undefined);
    notes.copy.restart();
    main.flush.mockImplementation(async () => { notes.copy.start(); return true; });
    await act(async () => { expect(await finishMove(notes)).toEqual([]); });
  });

  it.each(['null', '{', '{"drafts":null}', '{"drafts":{"t":{}}}'])('opens unsaved text next to stored tabs that make no sense: %s', (layout) => {
    window.localStorage.setItem('hackdesk_note_workspace:home', layout);
    const page = openWindow('home', [{ id: 'a', key: key('home'), text: 'Saved here', details: base }]);
    expect(Object.values(page.workspace.state.drafts)).toMatchObject([{ content: 'Saved here' }]);
  });

  it('keeps text with the tabs that another window is still moving', async () => {
    storeOldWorkspace('Saved before');
    const main = createMainProcess([{ id: 'a', key: key('home'), text: 'Saved before', details: base }]);
    main.flush.mockResolvedValue(false);
    const page = renderHook(() => useNoteWorkspaceTabs('home', false, { notes: connect(main) }));
    await act(async () => {});
    act(() => { page.result.current.flush(); });
    expect(main.unsaved()).toHaveLength(1);
    expect(storedText()).toEqual(['Saved before']);
    main.flush.mockResolvedValue(true);
    await act(async () => { await page.result.current.retryBackup(); });
    expect(storedText()).toEqual([]);
  });

  it('keeps both texts when the stored tabs have another one than the main process', async () => {
    storeOldWorkspace('Saved before');
    const page = openWindow('home', [{ id: 'a', key: key('home'), text: 'Saved since', details: base }]);
    await act(async () => {});
    expect(Object.values(page.workspace.state.drafts).map(({ content }) => content).sort()).toEqual(['Saved before', 'Saved since']);
    expect(page.unsaved().map(({ text }) => text).sort()).toEqual(['Saved before', 'Saved since']);
    expect(page.workspace.state.drafts['note:["hackmd",null,"n1"]'].content).toBe('Saved since');
    expect(storedText()).toEqual([]);
    page.close();
    const next = openWindow('home', page.unsaved());
    expect(Object.values(next.workspace.state.tabs)).toHaveLength(2);
  });

  it('takes a Quick Hack draft only once it is on disk', async () => {
    const page = openWindow();
    page.flush.mockResolvedValueOnce(false);
    await act(() => expect(page.workspace.openRecoverableDraftNote({ content: 'Popup' })).rejects.toThrow('Your text is still here'));
    expect([page.unsaved(), page.workspace.state.tabs]).toEqual([[], {}]);

    page.flush.mockImplementationOnce(async () => {
      expect(page.unsaved()).toMatchObject([{ text: 'Popup' }]);
      expect(page.workspace.state.tabs).toEqual({});
      return true;
    });
    await act(() => page.workspace.openRecoverableDraftNote({ content: 'Popup' }));
    expect(Object.values(page.workspace.state.drafts)).toMatchObject([{ content: 'Popup' }]);
    expect(page.unsaved()).toMatchObject([{ text: 'Popup', windows: 1 }]);
  });

  it('tells in which workspace text could not be written', () => {
    const page = openWindow();
    act(() => page.workspace.openNote(note));
    act(() => page.workspace.updateDraft(page.workspace.activeTab!.tabId, { ...base, content: 'Saved here' }));
    const failed = () => [page.workspace.backupFailed, page.workspace.backupFailedInCurrentWorkspace, page.workspace.backupFailedInOtherWorkspace];
    expect(failed()).toEqual([false, false, false]);
    act(() => page.setNotKept(page.unsaved().map(({ id }) => id)));
    expect(failed()).toEqual([true, true, false]);
    page.rerender({ scope: 'away' });
    expect(failed()).toEqual([true, false, true]);
    act(() => page.setNotKept([]));
    expect(failed()).toEqual([false, false, false]);
  });

  it('needs no room for the tabs to keep the text, and keeps both without a main process', async () => {
    const main = createMainProcess();
    vi.mocked(main.api.unsavedNotes!.send).mockRejectedValue(new Error('No handler'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const notes = connect(main);
    expect(notes.getState().isReady).toBe(false);
    await act(async () => {});
    expect(notes.getState().isReady).toBe(true);
    const alone = renderHook(() => useNoteWorkspaceTabs('home', false, { notes }));
    act(() => alone.result.current.openDraftNote({ content: 'One' }));
    alone.unmount();
    expect(storedText()).toEqual(['One']);
    error.mockRestore();

    window.localStorage.clear();
    const page = openWindow();
    act(() => page.workspace.openDraftNote({ content: 'Two' }));
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    act(() => { expect(page.workspace.flush()).toBe(true); });
    expect(page.workspace.backupFailed).toBe(false);
    full.mockRestore();
  });

  it('copies the unsaved text along when the tabs of a workspace become those of another one', () => {
    const { tabs, tabId } = openTab('personal');
    storeEarlierWorkspace(tabs);
    const main = createMainProcess([{ id: 'a', key: key('personal'), text: 'Saved here', details: base }]);
    const notes = connect(main);
    migrateAccountWorkspaceStorage(window.localStorage, 'acct', notes);
    expect(stored('personal@acct').drafts).toEqual({ [tabId]: { ...base, content: 'Saved here' } });
    storeEarlierWorkspace({ ...tabs, scopeKey: 'local:a' });
    main.other({ type: 'open', id: 'b', key: key('local:a'), text: 'Saved there', details: base });
    seedLocalWorkspaceStorage(window.localStorage, 'local-workspace:set', 'local:a', notes);
    expect(stored('local-workspace:set').drafts).toEqual({ [tabId]: { ...base, content: 'Saved there' } });
  });
});

describe('saving from a window', () => {
  const saveKey = key('home');
  const target = { note: { provider: 'hackmd', workspace: null, id: 'n1' } } as const;
  const draft = { ...base, content: 'Mine' };

  function setup() {
    const updateNote = vi.fn(async (_id: string, input: object) => ({ ...note, ...input }));
    const main = createMainProcess([], () => ({ hackmd: { getNote: async () => ({ source: 'remote', data: note }), updateNote } } as never));
    const notes = connect(main);
    const saved = vi.fn();
    notes.attach({ show: vi.fn(), clear: vi.fn(), saved });
    return { ...main, notes, saved, updateNote, save: vi.mocked(main.api.unsavedNotes!.save) };
  }

  it('hands the main process the text first', async () => {
    const { notes, save, saved, updateNote, unsaved } = setup();
    notes.copy.update(new Map([[saveKey, draft]]));
    // The tab has not drawn the last letter yet.
    await expect(notes.save(saveKey, { ...draft, content: 'Min' }, target)).resolves.toMatchObject({ status: 'saved' });
    expect(save).toHaveBeenCalledExactlyOnceWith({ key: saveKey, target });
    expect(updateNote).toHaveBeenCalledWith('n1', { title: 'Note', content: 'Mine' });
    expect(saved).toHaveBeenCalledOnce();
    expect(unsaved()).toEqual([]);
  });

  it('renames a note with unsaved text', async () => {
    const { notes, updateNote, unsaved } = setup();
    notes.copy.update(new Map([[saveKey, draft]]));
    await notes.save(saveKey, { ...draft, title: 'Renamed' }, target, 'Renamed');
    expect(updateNote).toHaveBeenCalledWith('n1', { title: 'Renamed', content: 'Mine' });
    expect(unsaved()).toEqual([]);
  });

  it('saves a note the main process does not have yet, such as a new title alone', async () => {
    const { notes, updateNote } = setup();
    await notes.save(saveKey, { ...base, title: 'Renamed', content: 'Saved' }, target);
    expect(updateNote).toHaveBeenCalledWith('n1', { title: 'Renamed', content: 'Saved' });
  });

  it('says why a save failed without the words of the call', async () => {
    const { notes, save } = setup();
    save.mockRejectedValue(new Error("Error invoking remote method 'unsaved-notes:save': Error: Offline"));
    await expect(notes.save(saveKey, draft, target)).rejects.toThrow(/^Offline$/);
  });

  it('sends its own text when it does not share, and hears of the save all the same', async () => {
    const { notes, save, saved, unsaved } = setup();
    notes.copy.stop();
    await notes.save(saveKey, draft, target);
    expect(save).toHaveBeenCalledExactlyOnceWith({ key: saveKey, target, own: { text: 'Mine', details: base } });
    expect(saved).toHaveBeenCalledOnce();
    expect(unsaved()).toEqual([]);
  });
});
