import { getTabDraft, type NoteWorkspaceState } from './note-workspace';

/** The draft shown by a tab the test knows to hold one; undefined when it does not. */
export function draftOf(state: NoteWorkspaceState, tabId: string) {
  return getTabDraft(state, state.tabs[tabId])!;
}
