import { createEmptyNoteWorkspaceState, getTabDraft, type NoteWorkspaceState } from './note-workspace';
import { peekWorkspace, writeWorkspace } from './workspace-storage';

/** The draft shown by a tab the test knows to hold one; undefined when it does not. */
export function draftOf(state: NoteWorkspaceState, tabId: string) {
  return getTabDraft(state, state.tabs[tabId])!;
}

/** What localStorage has of a workspace, for windows without a main process. */
export const readStoredWorkspace = (scopeKey: string) => peekWorkspace(null, scopeKey) ?? createEmptyNoteWorkspaceState(scopeKey);
export const storeWorkspace = (state: NoteWorkspaceState) => writeWorkspace(null, state);
