import { expect } from 'vitest';

import { createEmptyNoteWorkspaceState, getTabDraft, NOTE_WORKSPACE_LAYOUT_PREFIX, type NoteWorkspaceState } from './note-workspace';
import { peekWorkspace, writeWorkspace } from './workspace-storage';

/** The draft shown by a tab the test knows to hold one; undefined when it does not. */
export function draftOf(state: NoteWorkspaceState, tabId: string) {
  return getTabDraft(state, state.tabs[tabId])!;
}

/** What localStorage has of a workspace, for windows without a main process. */
export const readStoredWorkspace = (scopeKey: string) => peekWorkspace(null, scopeKey) ?? createEmptyNoteWorkspaceState(scopeKey);
export const storeWorkspace = (state: NoteWorkspaceState) => writeWorkspace(null, state);

/** Stores a HackMD workspace the way earlier versions did, whose tabs had no provider. */
export function storeEarlierWorkspace(state: NoteWorkspaceState) {
  storeWorkspace(state);
  const name = `${NOTE_WORKSPACE_LAYOUT_PREFIX}${state.scopeKey}`;
  const stored = window.localStorage.getItem(name)!;
  window.localStorage.setItem(name, stored.replaceAll('"provider":"hackmd","workspace":', '"teamPath":'));
  expect(window.localStorage.getItem(name)).not.toBe(stored);
}
