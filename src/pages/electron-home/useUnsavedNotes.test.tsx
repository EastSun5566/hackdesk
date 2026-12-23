import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createUnsavedNotes, type UnsavedNotesMessage, type UnsavedNotesRequest } from '@/core/documents/unsaved-notes';
import type { HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';

import { INITIAL_DRAFT_SCOPE_KEY } from './initial-draft-workspace';
import { useNoteWorkspaceTabs } from './useNoteWorkspaceTabs';
import { type SavedInWindow } from './useUnsavedNotes';

const note = { id: 'n1', title: 'Note', teamPath: null, content: 'Saved', tags: [], updatedAtMillis: 1 } as unknown as NoteSummary;
const base = { title: 'Note', baseTitle: 'Note', baseContent: 'Saved' };
const key = (scopeKey: string, draftKey = 'note:personal:n1') => JSON.stringify([scopeKey, draftKey]);

/** This window on a real main process, next to another window that is only the messages it would send. */
function openWindow(scopeKey = 'home') {
  let hear: (message: UnsavedNotesMessage) => void = () => undefined;
  let windowId = '';
  const heardByOther: UnsavedNotesMessage[] = [];
  const main = createUnsavedNotes((id, message) => {
    if (id !== 'other') act(() => hear(message));
    if (id !== windowId) heardByOther.push(message);
  });
  const api = {
    unsavedNotes: {
      send: vi.fn(async (request: UnsavedNotesRequest) => {
        if (request.type === 'start') windowId = request.windowId;
        main.receive(windowId, request);
      }),
      onMessage: (callback: typeof hear) => {
        hear = callback;
        return () => { hear = () => undefined; };
      },
    },
  } as unknown as HackDeskElectronAPI;
  const onSavedElsewhere = vi.fn();
  const onDiscardedElsewhere = vi.fn();
  const rendered = renderHook(({ scope }) => useNoteWorkspaceTabs(scope, false, { api, onSavedElsewhere, onDiscardedElsewhere }), { initialProps: { scope: scopeKey } });
  return {
    ...rendered,
    onSavedElsewhere,
    onDiscardedElsewhere,
    get workspace() { return rendered.result.current; },
    other: (request: UnsavedNotesRequest) => main.receive('other', request),
    unsaved() {
      heardByOther.length = 0;
      main.receive('other', { type: 'start', windowId: 'other' });
      const all = heardByOther.pop();
      return all?.type === 'all' ? all.notes : [];
    },
  };
}

beforeEach(() => window.localStorage.clear());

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
    expect(page.workspace.getWorkspaceSnapshot('home')!.drafts['note:personal:n1']).toEqual({ ...base, content: 'Saved there' });
    expect(page.workspace.getWorkspaceSnapshot('never opened')).toBeNull();
    page.rerender({ scope: 'home' });
    expect(page.workspace.isTabOpenElsewhere(page.workspace.activeTab!)).toBe(true);

    page.other({ type: 'edit', id: 'a', replicaId: 'r', version: 0, changes: [11, [0, '!']], origin: 'editor' });
    expect(page.workspace.state.drafts['note:personal:n1'].content).toBe('Saved there!');
    page.other({ type: 'discard', id: 'a', replicaId: 'r', version: 1 });
    expect(page.workspace.state.drafts).toEqual({});
    expect(page.onDiscardedElsewhere.mock.calls).toEqual([[{ id: 'n1', teamPath: null }, 'Saved there!']]);
  });

  it('takes in a save from another window', () => {
    const page = openWindow();
    act(() => page.workspace.openNote(note));
    act(() => page.workspace.updateDraft(page.workspace.activeTab!.tabId, { ...base, content: 'New' }));
    const saved: SavedInWindow = {
      scopeKey: 'home', identity: { id: 'n1', teamPath: null }, submittedDraft: { ...base, content: 'New' }, note: { ...note, updatedAtMillis: 2 },
    };
    page.other({ type: 'saved', id: null, saved: {
      key: key('home'), nextKey: key('home'), title: 'Note', text: 'New', details: { ...base, baseContent: 'New' }, note: saved,
    } });
    expect(page.workspace.state.drafts).toEqual({});
    expect(page.workspace.activeTab).toMatchObject({ noteId: 'n1', updatedAtMillis: 2 });
    expect(page.onSavedElsewhere.mock.calls).toEqual([[saved]]);
    expect(page.unsaved()).toEqual([]);
  });

  it('tells of a save here, and that a new note has become a saved one', () => {
    const page = openWindow();
    act(() => page.workspace.openDraftNote({ title: 'Plan', content: 'One' }));
    const tab = page.workspace.activeTab!;
    const draftId = 'draftId' in tab ? tab.draftId : '';
    expect(page.unsaved()).toMatchObject([{ key: key('home', `draft:${draftId}`), text: 'One' }]);
    const submitted = page.workspace.state.drafts[`draft:${draftId}`];
    act(() => page.workspace.updateDraft(tab.tabId, { title: 'Plan', content: 'One two' }));
    act(() => page.workspace.materializeDraftNote(draftId, { ...note, title: 'Plan' }, submitted));
    const rest = { title: 'Plan', baseTitle: 'Plan', baseContent: 'One' };
    expect(page.workspace.state.drafts).toMatchObject({ 'note:personal:n1': { ...rest, content: 'One two' } });
    expect(page.unsaved()).toMatchObject([{ key: key('home'), text: 'One two', details: rest, windows: 1 }]);

    act(() => page.workspace.reconcileSavedNote({ identity: note, note, submittedDraft: page.workspace.state.drafts['note:personal:n1'] }));
    expect([page.workspace.state.drafts, page.unsaved()]).toEqual([{}, []]);
  });

  it('leaves the drafts from before HackDesk is set up alone', () => {
    const page = openWindow(INITIAL_DRAFT_SCOPE_KEY);
    act(() => page.workspace.openDraftNote({ content: 'One' }));
    expect(page.unsaved()).toEqual([]);
  });

  it('has no note open once the workspace is gone', () => {
    const page = openWindow();
    act(() => page.workspace.openDraftNote({ content: 'One' }));
    expect(page.unsaved()).toHaveLength(1);
    page.unmount();
    expect(page.unsaved()).toEqual([]);
  });
});
