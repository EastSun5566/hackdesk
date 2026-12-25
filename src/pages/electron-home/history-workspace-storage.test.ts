import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NoteSummary } from '@/lib/electron-api';

import { HISTORY_WORKSPACE_BACKUP_PREFIX, moveHistoryWorkspace } from './history-workspace-storage';
import { createEmptyNoteWorkspaceState, getActiveTab, getTabDraft, openDraftNoteTab, openNoteTab, splitActivePane, type NoteWorkspaceState } from './note-workspace';
import { readStoredWorkspace, storeEarlierWorkspace, storeWorkspace } from './note-workspace.test-utils';

const HISTORY = 'history@one';
const HOME = 'personal@one';
const note = (id: string, workspace: string | null = null) => ({ id, title: id, provider: 'hackmd', workspace, content: 'Saved', tags: [], updatedAtMillis: 1 }) as unknown as NoteSummary;
const open = (state: NoteWorkspaceState, ...notes: NoteSummary[]) => notes.reduce((current, next) => openNoteTab(current, next), state);
const type = (state: NoteWorkspaceState, draftKey: string, content: string) => ({
  ...state, drafts: { ...state.drafts, [draftKey]: { title: 'T', content, baseTitle: 'T', baseContent: 'Saved' } },
});
const move = () => moveHistoryWorkspace(window.localStorage, 'one');
const stored = (scopeKey: string) => window.localStorage.getItem(`hackdesk_note_workspace:${scopeKey}`);
/** Each tab in order, by its title and unsaved text. */
const shown = (state = readStoredWorkspace(HOME)) => state.panes.map((pane) => pane.tabIds.map((id) => [state.tabs[id].title, getTabDraft(state, state.tabs[id])?.content]));

afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear(); });

describe('the tabs of the History workspace', () => {
  it('go to My Workspace after its own, with their unsaved text', () => {
    const home = open(createEmptyNoteWorkspaceState(HOME), note('a'), note('b'));
    storeWorkspace(type(home, 'note:["hackmd",null,"b"]', 'B in My Workspace'));
    const history = open(createEmptyNoteWorkspaceState(HISTORY), note('b'), note('c', 'team'));
    storeWorkspace(openDraftNoteTab(type(history, 'note:["hackmd","team","c"]', 'C in History'), { content: 'New in History' }));
    const before = stored(HISTORY);
    move();
    expect(shown()).toEqual([[['a', undefined], ['b', 'B in My Workspace'], ['c', 'C in History'], ['Untitled', 'New in History']]]);
    expect(getActiveTab(readStoredWorkspace(HOME))?.title).toBe('b');
    expect(stored(HISTORY)).toBeNull();
    expect(window.localStorage.getItem(`${HISTORY_WORKSPACE_BACKUP_PREFIX}one`)).toBe(before);
    // Closing them there is not undone.
    storeWorkspace(home);
    move();
    expect(shown()).toEqual([[['a', undefined], ['b', undefined]]]);
  });

  it('are the same notes as in My Workspace, whichever version stored them', () => {
    storeWorkspace(open(createEmptyNoteWorkspaceState(HOME), note('a')));
    storeEarlierWorkspace(open(createEmptyNoteWorkspaceState(HISTORY), note('a'), note('b')));
    move();
    expect(shown()).toEqual([[['a', undefined], ['b', undefined]]]);
  });

  it('keep both texts of a note that has another one in My Workspace', () => {
    storeWorkspace(type(open(createEmptyNoteWorkspaceState(HOME), note('a')), 'note:["hackmd",null,"a"]', 'Mine'));
    storeWorkspace(type(open(createEmptyNoteWorkspaceState(HISTORY), note('a')), 'note:["hackmd",null,"a"]', 'Theirs'));
    move();
    expect(shown().flat().map(([, content]) => content)).toEqual(['Mine', 'Theirs']);
    expect(Object.keys(readStoredWorkspace(HOME).drafts)).toEqual(['note:["hackmd",null,"a"]', expect.stringMatching(/^draft:/)]);
  });

  it.each([['no tabs', () => storeWorkspace(createEmptyNoteWorkspaceState(HOME))], ['nothing stored', () => undefined], ['a damaged layout', () => window.localStorage.setItem(`hackdesk_note_workspace:${HOME}`, '{')]])('keep their panes where My Workspace has %s', (_, prepare) => {
    prepare();
    storeWorkspace(open(splitActivePane(open(createEmptyNoteWorkspaceState(HISTORY), note('a')), 'right'), note('b')));
    const before = shown(readStoredWorkspace(HISTORY));
    expect(before).toHaveLength(2);
    move();
    expect(shown()).toEqual(before);
  });

  it('stay where they are when they can not be stored', () => {
    storeWorkspace(type(open(createEmptyNoteWorkspaceState(HISTORY), note('a')), 'note:["hackmd",null,"a"]', 'Theirs'));
    const before = stored(HISTORY);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage full'); });
    move();
    expect(stored(HISTORY)).toBe(before);
    vi.restoreAllMocks();
    move();
    expect(shown()).toEqual([[['a', 'Theirs']]]);
  });

  it('leave My Workspace alone when they are damaged, and another account in any case', () => {
    storeWorkspace(open(createEmptyNoteWorkspaceState(HOME), note('a')));
    storeWorkspace(open(createEmptyNoteWorkspaceState('history@two'), note('b')));
    window.localStorage.setItem(`hackdesk_note_workspace:${HISTORY}`, '{');
    move();
    expect(shown()).toEqual([[['a', undefined]]]);
    expect(stored('history@two')).not.toBeNull();
  });
});
