import { act, renderHook } from '@testing-library/react';
import { startTransition } from 'react';
import { flushSync } from 'react-dom';
import { expect, it } from 'vitest';

import type { NoteSummary } from '@/lib/electron-api';

import { useNoteWorkspaceTabs } from './useNoteWorkspaceTabs';

const note = { id: 'n1', title: 'Note', workspace: null, content: '', tags: [] } as unknown as NoteSummary;

it('gives a new pane and its tab the same ids each time React works the update out', () => {
  const { result } = renderHook(() => useNoteWorkspaceTabs('test'));
  act(() => result.current.openNote(note));
  const tabId = result.current.activeTab!.tabId;
  act(() => result.current.updateDraft(tabId, { title: 'Note', content: 'x', baseTitle: 'Note', baseContent: '' }));

  const seen: string[] = [];
  const look = () => seen.push(JSON.stringify([result.current.state.panes, Object.keys(result.current.state.tabs)]));
  act(() => {
    // Less urgent, so React leaves it out at first and works out what comes after it again each time.
    startTransition(() => result.current.clearDraft(tabId));
    flushSync(() => result.current.splitActiveTab());
    look();
    flushSync(() => result.current.focusPane(result.current.state.panes[1]!.paneId));
    look();
  });
  look();
  expect(result.current.state.panes).toHaveLength(2);
  expect(Object.values(result.current.state.drafts)).toEqual([]);
  expect(new Set(seen).size).toBe(1);
});

it('gives each tab that is reopened an id of its own', () => {
  const { result } = renderHook(() => useNoteWorkspaceTabs('test-reopen'));
  act(() => result.current.openNote(note));
  act(() => result.current.openNote({ ...note, id: 'n2' }));
  act(() => result.current.openNote({ ...note, id: 'n3' }));
  const open = () => Object.values(result.current.state.tabs).map((tab) => 'noteId' in tab && tab.noteId).sort();
  act(() => result.current.closeTab(result.current.activeTab!.tabId));
  act(() => result.current.closeTab(result.current.activeTab!.tabId));
  expect(open()).toEqual(['n1']);
  act(() => result.current.reopenLastClosed());
  act(() => result.current.reopenLastClosed());
  expect(open()).toEqual(['n1', 'n2', 'n3']);
});
