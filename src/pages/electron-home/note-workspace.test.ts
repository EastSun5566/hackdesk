import { describe, expect, it } from 'vitest';

import type { NoteSummary } from '@/lib/electron-api';

import {
  isPreviewNoteTab,
  keepNoteTab,
  openNotePreview,
  openNoteInPlace,
  openNoteAtDropTarget,
  closeNoteTab,
  closeOtherNoteTabs,
  closeTabsToRight,
  closeTabsByNoteIdentity,
  createEmptyNoteWorkspaceState,
  duplicateActiveNoteTab,
  BLANK_NOTE_TAB_TITLE,
  isBlankNoteTab,
  openBlankNoteTab,
  focusAdjacentTab,
  getActiveTab,
  getActiveNavigationTarget,
  getPaneActiveTab,
  isDraftNoteTab,
  isMeaningfulDraft,
  getNoteTabEditorKey,
  hydrateNoteWorkspaceLayout,
  materializeDraftNoteTab,
  moveActiveTabToOtherPane,
  moveNoteTabToPane,
  navigateNoteWorkspace,
  openDraftNoteTab,
  openNoteTab,
  reopenLastClosedTab,
  reorderNoteTab,
  reconcileSavedNote,
  resizeNoteSplit,
  selectNoteTab,
  setNoteTabViewState,
  showNoteTabView,
  splitActivePane,
  splitActiveTabRight,
  splitPaneWithTab,
  syncNoteTabSummary,
  equalizeNotePanes,
  equalizeNoteSplit,
  focusPaneInDirection,
  toggleNotePaneZoom,
  focusNotePane,
  MAX_PANES,
  toPersistedNoteWorkspaceLayout,
  updateNoteTabDraft,
  type NoteWorkspaceState,
} from './note-workspace';
import { draftOf } from './note-workspace.test-utils';
import { layoutPaneIds, paneRects, type PaneLayoutNode } from './pane-layout';

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id' | 'title'>): NoteSummary {
  return {
    description: '',
    tags: [],
    updatedAtMillis: input.updatedAtMillis ?? null,
    createdAtMillis: null,
    publishedAtMillis: null,
    tagsUpdatedAtMillis: null,
    titleUpdatedAtMillis: null,
    content: input.content ?? null,
    publishLink: `https://hackmd.io/${input.id}`,
    shortId: input.shortId ?? input.id,
    permalink: null,
    provider: input.provider ?? 'hackmd',
    workspace: input.workspace ?? null,
    userPath: null,
    publishType: 'edit',
    readPermission: 'owner',
    writePermission: 'owner',
    lastChangeUser: null,
    folderPaths: [],
    ...input,
  };
}

function draftIdOf(state: NoteWorkspaceState, tabId: string) {
  const tab = state.tabs[tabId];
  if (!isDraftNoteTab(tab)) throw new Error('Not a draft tab.');
  return tab.draftId;
}

describe('note workspace tabs', () => {
  it.each([['Original', 'Renamed'], ['My title', 'My title']])('syncs all matching panes after a local rename, and a draft titled %s becomes %s', (title, renamedTitle) => {
    const original = { ...note({ id: 'local-note', title: 'Original', shortId: 'Original.md', provider: 'vault', workspace: null }), localRevision: 'base' };
    const state = splitActiveTabRight(openNoteTab(createEmptyNoteWorkspaceState('local:A'), original));
    const [left, right] = Object.keys(state.tabs);
    const draft = { title: 'Original', content: 'My draft', baseTitle: 'Original', baseContent: 'Body', baseRevision: original.localRevision };
    const edited = updateNoteTabDraft(state, left, { ...draft, title });
    const moved = syncNoteTabSummary(edited, { ...original, title: 'Renamed', shortId: 'Folder/Renamed.md' });
    expect(Object.values(moved.tabs)).toHaveLength(2);
    expect(Object.values(moved.tabs)).toEqual(expect.arrayContaining([
      expect.objectContaining({ tabId: left, title: 'Renamed', shortId: 'Folder/Renamed.md' }),
      expect.objectContaining({ tabId: right, title: 'Renamed', shortId: 'Folder/Renamed.md' }),
    ]));
    expect(draftOf(moved, left)).toEqual({ ...draft, title: renamedTitle, baseTitle: 'Renamed' });
    expect(draftOf(moved, right)).toBe(draftOf(moved, left));
    expect(moved.panes).toEqual(edited.panes);
    expect(moved.activePaneId).toBe(edited.activePaneId);
    expect(moved.backStack).toEqual(edited.backStack);
    expect(moved.forwardStack).toEqual(edited.forwardStack);
    const restored = hydrateNoteWorkspaceLayout('local:A', toPersistedNoteWorkspaceLayout(moved));
    expect(restored.drafts).toEqual(moved.drafts);
    expect(restored.panes).toEqual(moved.panes);
  });

  it('does not guess a missing draft baseline or rebase remote drafts during summary updates', () => {
    for (const provider of ['hackmd', 'vault']) {
      const original = note({ id: 'note', title: 'Original', shortId: 'Original.md', provider });
      const opened = openNoteTab(createEmptyNoteWorkspaceState('scope'), original);
      const tabId = Object.keys(opened.tabs)[0];
      const draft = { title: 'Unknown title', content: 'Body' };
      const edited = updateNoteTabDraft(opened, tabId, draft);
      expect(draftOf(syncNoteTabSummary(edited, { ...original, title: 'New', shortId: 'New.md' }), tabId)).toEqual(draft);
    }
  });

  it('leaves a HackMD note\'s draft based on what it was, for the save to compare with', () => {
    const original = note({ id: 'note', title: 'Original' });
    const opened = openNoteTab(createEmptyNoteWorkspaceState('personal'), original);
    const tabId = getActiveTab(opened)!.tabId;
    const draft = { title: 'Original', content: 'Edited', baseTitle: 'Original', baseContent: 'Body' };
    const synced = syncNoteTabSummary(updateNoteTabDraft(opened, tabId, draft), { ...original, title: 'New', shortId: 'moved' });
    expect(synced.tabs[tabId].title).toBe('New');
    expect(draftOf(synced, tabId)).toEqual(draft);
  });

  it('opens a note tab and focuses the existing tab for the same note identity', () => {
    const first = note({ id: 'note-1', title: 'Alpha' });
    const state = openNoteTab(createEmptyNoteWorkspaceState('personal'), first);
    const reopened = openNoteTab(state, { ...first, title: 'Alpha Updated' });

    expect(Object.values(reopened.tabs)).toHaveLength(1);
    expect(getActiveTab(reopened)?.title).toBe('Alpha');
  });

  it('opens blank tabs after the active tab and omits them from persistence', () => {
    const state = openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' }));
    const withBlank = openBlankNoteTab(state);
    const blank = getActiveTab(withBlank);

    expect(isBlankNoteTab(blank)).toBe(true);
    expect(blank?.title).toBe(BLANK_NOTE_TAB_TITLE);
    expect(withBlank.panes[0].tabIds).toHaveLength(2);
    expect(Object.keys(toPersistedNoteWorkspaceLayout(withBlank).tabs)).toHaveLength(1);
    expect(closeNoteTab(withBlank, blank!.tabId).recentlyClosedTabs).toEqual([]);
  });

  it('replaces a blank tab when opening a note in the same pane', () => {
    const state = openBlankNoteTab(createEmptyNoteWorkspaceState('personal'));
    const blankId = getActiveTab(state)!.tabId;
    const opened = openNoteTab(state, note({ id: 'note-1', title: 'Alpha' }));

    expect(Object.values(opened.tabs)).toHaveLength(1);
    expect(opened.panes[0].activeTabId).toBe(blankId);
    expect(isBlankNoteTab(getActiveTab(opened))).toBe(false);
  });

  it('closes the blank tab when it leads to a note that is already open', () => {
    const alpha = note({ id: 'note-1', title: 'Alpha' });
    const state = openBlankNoteTab(openNoteTab(createEmptyNoteWorkspaceState('personal'), alpha));
    const opened = openNoteTab(state, alpha);

    expect(Object.values(opened.tabs)).toHaveLength(1);
    expect(getActiveTab(opened)?.title).toBe('Alpha');
    expect(opened.recentlyClosedTabs).toEqual([]);
  });

  it('treats personal and team notes as different identities', () => {
    const state = [note({ id: 'same', title: 'Personal' }), note({ id: 'same', title: 'Team', workspace: 'team-a' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('team:team-a'));

    expect(Object.values(state.tabs).map((tab) => tab.title)).toEqual(['Personal', 'Team']);
  });

  it('opens a local-only draft tab without deduping real note identities', () => {
    const withDraft = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'));
    const draft = getActiveTab(withDraft);
    const withNote = openNoteTab(withDraft, note({ id: 'note-1', title: 'Alpha' }));

    expect(isDraftNoteTab(draft)).toBe(true);
    expect(draft?.title).toBe('Untitled');
    expect(draftOf(withDraft, draft!.tabId)).toEqual({ title: 'Untitled', content: '' });
    expect(Object.values(withNote.tabs)).toHaveLength(2);
  });

  it('opens a draft tab with initial captured content', () => {
    const withDraft = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'), {
      content: '# Captured\nBody',
    });
    const draft = getActiveTab(withDraft);

    expect(isDraftNoteTab(draft)).toBe(true);
    expect(draftOf(withDraft, draft!.tabId)).toEqual({
      title: 'Untitled',
      content: '# Captured\nBody',
    });
  });

  it('materializes a draft tab into a saved note in place and clears its draft', () => {
    const withDraft = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'));
    const draftTabId = getActiveTab(withDraft)?.tabId ?? '';
    const withContent = updateNoteTabDraft(withDraft, draftTabId, { title: 'Draft title', content: 'Body' });
    const materialized = materializeDraftNoteTab(withContent, draftIdOf(withContent, draftTabId), note({ id: 'note-1', title: 'Saved title' }));

    expect(materialized.tabs[draftTabId]).toMatchObject({
      noteId: 'note-1',
      title: 'Saved title',
      provider: 'hackmd',
      workspace: null,
    });
    expect(draftOf(materialized, draftTabId)).toBeUndefined();
    expect(getActiveTab(materialized)?.tabId).toBe(draftTabId);
  });

  it('keeps the editor when a draft is saved, and starts a new one when the tab turns to another note', () => {
    const withDraft = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'));
    const tabId = getActiveTab(withDraft)!.tabId;
    const draftKey = getNoteTabEditorKey(withDraft.tabs[tabId]);
    const saved = materializeDraftNoteTab(withDraft, draftIdOf(withDraft, tabId), note({ id: 'note-1', title: 'Saved' }));

    // Same text in the same editor: focus, selection and undo history survive the save.
    expect(getNoteTabEditorKey(saved.tabs[tabId])).toBe(draftKey);

    const turned = openNoteInPlace(saved, note({ id: 'note-2', title: 'Other' }), saved.activePaneId, tabId);
    expect(turned.tabs[tabId]).toMatchObject({ noteId: 'note-2' });
    expect(getNoteTabEditorKey(turned.tabs[tabId])).not.toBe(draftKey);

    // Another saved draft gets an editor of its own.
    const second = openDraftNoteTab(saved);
    const secondId = getActiveTab(second)!.tabId;
    const secondSaved = materializeDraftNoteTab(second, draftIdOf(second, secondId), note({ id: 'note-3', title: 'Third' }));
    expect(getNoteTabEditorKey(secondSaved.tabs[secondId])).not.toBe(getNoteTabEditorKey(secondSaved.tabs[tabId]));
  });

  it('keeps the view of a tab and what each view kept, also when its draft is saved and after a restart', () => {
    const initial = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'), { content: '# Deck' });
    const tabId = getActiveTab(initial)!.tabId;
    const shown = setNoteTabViewState(showNoteTabView(initial, tabId, 'acme.a.board'), tabId, 'acme.a.board', { row: 2 });
    const saved = materializeDraftNoteTab(shown, draftIdOf(shown, tabId), note({ id: 'note-1', title: 'Deck' }));
    const restore = (layout: unknown) => hydrateNoteWorkspaceLayout('personal', JSON.parse(JSON.stringify(layout))).tabs[tabId];
    for (const tab of [saved.tabs[tabId], restore(toPersistedNoteWorkspaceLayout(shown)), restore(toPersistedNoteWorkspaceLayout(saved))]) {
      expect(tab).toMatchObject({ view: 'acme.a.board', viewStates: { 'acme.a.board': { row: 2 } } });
    }

    // Back in the editor, the view's place is still there for the next time.
    const edited = showNoteTabView(saved, tabId, null).tabs[tabId];
    expect(edited).toMatchObject({ view: undefined, viewStates: { 'acme.a.board': { row: 2 } } });
    // Another copy of the note has its own view.
    const split = splitActiveTabRight(saved);
    const copyId = getActiveTab(split)!.tabId;
    expect(showNoteTabView(split, copyId, null).tabs[tabId]).toMatchObject({ view: 'acme.a.board' });

    const layout = toPersistedNoteWorkspaceLayout(saved);
    const broken = { ...layout, tabs: { [tabId]: { ...layout.tabs[tabId], view: 3, viewStates: ['row'] } } };
    expect(restore(broken)).toMatchObject({ noteId: 'note-1', view: undefined, viewStates: undefined });
  });

  it('rebases later draft input on the created note without keeping the provisional title', () => {
    const initial = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'), { content: '# Derived title' });
    const tabId = getActiveTab(initial)!.tabId;
    const submitted = draftOf(initial, tabId);
    const later = updateNoteTabDraft(initial, tabId, { ...submitted, content: '# Derived title\nMore input' });
    const created = note({ id: 'created', title: 'Derived title', content: '# Derived title' });
    const next = materializeDraftNoteTab(later, draftIdOf(later, tabId), created, submitted);
    expect(draftOf(next, tabId)).toMatchObject({ title: 'Derived title', content: '# Derived title\nMore input', baseTitle: 'Derived title', baseContent: '# Derived title' });
    expect(draftOf(materializeDraftNoteTab(initial, draftIdOf(initial, tabId), created, submitted), tabId)).toBeUndefined();
    // The editor joins lines with \n, whatever the note had.
    expect(draftOf(materializeDraftNoteTab(later, draftIdOf(later, tabId), created, { ...submitted, content: '# Derived title\r\nMore input' }), tabId)).toBeUndefined();
    expect(next.panes).toEqual(initial.panes);
  });

  it("counts a new note's draft only once it has text or a title of its own", () => {
    const draft = { title: 'Untitled', content: '', baseTitle: 'Untitled', baseContent: '' };
    expect(isMeaningfulDraft(undefined)).toBe(false);
    expect(isMeaningfulDraft(draft)).toBe(false);
    expect(isMeaningfulDraft({ ...draft, content: '  \n ' })).toBe(false);
    expect(isMeaningfulDraft({ ...draft, title: '  Untitled ' })).toBe(false);
    expect(isMeaningfulDraft({ ...draft, title: '' })).toBe(false);
    expect(isMeaningfulDraft({ ...draft, content: '# Plan' })).toBe(true);
    expect(isMeaningfulDraft({ ...draft, title: 'Plan' })).toBe(true);
  });

  it('does not persist unsaved draft tabs without content persistence', () => {
    const withDraft = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'));
    const persisted = toPersistedNoteWorkspaceLayout(withDraft);
    const hydrated = hydrateNoteWorkspaceLayout('personal', persisted);

    expect(Object.values(persisted.tabs)).toHaveLength(0);
    expect(Object.values(hydrated.tabs)).toHaveLength(0);
    expect(hydrated.panes[0]).toMatchObject({ tabIds: [], activeTabId: null });
  });

  it('persists only meaningful provisional drafts in schema version 3', () => {
    const withDraft = openDraftNoteTab(createEmptyNoteWorkspaceState('personal'), { content: 'Recover me' });
    const persisted = toPersistedNoteWorkspaceLayout(withDraft);
    const hydrated = hydrateNoteWorkspaceLayout('personal', persisted);
    const tab = getActiveTab(hydrated);

    expect(persisted.version).toBe(3);
    expect(isDraftNoteTab(tab)).toBe(true);
    expect(draftOf(hydrated, tab!.tabId).content).toBe('Recover me');
  });

  it('clears the saved draft in every tab of the note, even once the tab that saved it closed', () => {
    const saved = note({ id: 'note-1', title: 'Alpha', content: 'Base' });
    const duplicated = duplicateActiveNoteTab(openNoteTab(createEmptyNoteWorkspaceState('personal'), saved));
    const [firstTabId, secondTabId] = duplicated.panes[0].tabIds;
    const submittedDraft = { title: 'Alpha', content: 'Saved edit' };
    const saving = closeNoteTab(updateNoteTabDraft(duplicated, firstTabId, submittedDraft), firstTabId);
    expect(draftOf(saving, secondTabId)).toEqual(submittedDraft);

    const reconciled = reconcileSavedNote(saving, {
      identity: saved,
      submittedDraft,
      note: { ...saved, title: 'Alpha saved', content: 'Saved edit' },
    });

    expect(draftOf(reconciled, secondTabId)).toBeUndefined();
    expect(reconciled.tabs[secondTabId].title).toBe('Alpha saved');
  });

  it('keeps newer typing and rebases it after an in-flight save succeeds', () => {
    const saved = note({ id: 'note-1', title: 'Alpha', content: 'Base' });
    const opened = openNoteTab(createEmptyNoteWorkspaceState('local'), saved);
    const tabId = getActiveTab(opened)?.tabId ?? '';
    const typingContinued = updateNoteTabDraft(opened, tabId, { title: 'Alpha', content: 'Newer text' });
    const reconciled = reconcileSavedNote(typingContinued, {
      identity: saved,
      submittedDraft: { title: 'Alpha', content: 'Submitted text' },
      note: { ...saved, content: 'Submitted text', localRevision: 'saved-hash' } as NoteSummary,
    });

    expect(draftOf(reconciled, tabId)).toMatchObject({
      content: 'Newer text',
      baseContent: 'Submitted text',
      baseRevision: 'saved-hash',
    });
  });

  it('keeps a title typed while a save was in flight', () => {
    const saved = note({ id: 'note-1', title: 'Alpha', content: 'Base' });
    const opened = openNoteTab(createEmptyNoteWorkspaceState('personal'), saved);
    const tabId = getActiveTab(opened)!.tabId;
    const reconciled = reconcileSavedNote(updateNoteTabDraft(opened, tabId, { title: 'Newer title', content: 'Edited' }), {
      identity: saved,
      submittedDraft: { title: 'Alpha', content: 'Edited' },
      note: { ...saved, content: 'Edited' },
    });
    expect(draftOf(reconciled, tabId)).toMatchObject({ title: 'Newer title', baseTitle: 'Alpha', baseContent: 'Edited' });
  });

  it('duplicates the active tab to the right, both tabs showing one draft', () => {
    const withTab = openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' }));
    const activeTabId = getActiveTab(withTab)?.tabId ?? '';
    const withDraft = updateNoteTabDraft(withTab, activeTabId, { title: 'Draft Alpha', content: '# Draft' });
    const duplicated = duplicateActiveNoteTab(withDraft);
    const pane = duplicated.panes[0];
    const duplicateTabId = pane.tabIds[1];

    expect(pane.tabIds).toHaveLength(2);
    expect(pane.activeTabId).toBe(duplicateTabId);
    expect(duplicated.tabs[duplicateTabId]).toMatchObject({ noteId: 'note-1', title: 'Alpha' });
    expect(draftOf(duplicated, duplicateTabId)).toEqual({ title: 'Draft Alpha', content: '# Draft' });

    const typed = updateNoteTabDraft(duplicated, duplicateTabId, { title: 'Draft Alpha', content: '# Draft, more' });
    expect(draftOf(typed, activeTabId).content).toBe('# Draft, more');
  });

  it.each([
    ['split', (state: NoteWorkspaceState) => splitActivePane(state, 'right')],
    ['copied by dragging', (state: NoteWorkspaceState) => moveNoteTabToPane(state, getActiveTab(state)!.tabId, state.activePaneId, { copy: true })],
    ['dropped on an edge', (state: NoteWorkspaceState) => splitPaneWithTab(state, getActiveTab(state)!.tabId, { edge: true, direction: 'right' })],
    ['opened again from the sidebar', (state: NoteWorkspaceState) => openNoteAtDropTarget(state, note({ id: 'note-1', title: 'Alpha' }), { kind: 'split', edge: true, direction: 'right' })],
  ])('shows one draft in a tab %s, until its last tab closes', (_, copy) => {
    const opened = openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' }));
    const first = getActiveTab(opened)!.tabId;
    const copied = copy(updateNoteTabDraft(opened, first, { title: 'Alpha', content: 'Edited' }));
    const second = getActiveTab(copied)!.tabId;
    expect(second).not.toBe(first);
    expect(draftOf(copied, second).content).toBe('Edited');

    const oneLeft = closeNoteTab(copied, first);
    expect(draftOf(oneLeft, second).content).toBe('Edited');
    expect(closeNoteTab(oneLeft, second).drafts).toEqual({});
  });

  it('turns every tab of a new draft into the note it is saved as', () => {
    const split = splitActiveTabRight(openDraftNoteTab(createEmptyNoteWorkspaceState('personal'), { content: '# Plan' }));
    const [first, second] = split.panes.map((pane) => pane.tabIds[0]);
    const typed = updateNoteTabDraft(split, second, { title: 'Untitled', content: '# Plan\nMore' });
    const saved = materializeDraftNoteTab(typed, draftIdOf(typed, first), note({ id: 'plan', title: 'Plan' }), { title: 'Untitled', content: '# Plan' });

    expect(saved.tabs[first]).toMatchObject({ noteId: 'plan', title: 'Plan' });
    expect(saved.tabs[second]).toMatchObject({ noteId: 'plan', title: 'Plan' });
    expect(draftOf(saved, first)).toMatchObject({ title: 'Plan', content: '# Plan\nMore', baseContent: '# Plan' });
    expect(Object.keys(saved.drafts)).toHaveLength(1);
    for (const tabId of [first, second]) expect(getNoteTabEditorKey(saved.tabs[tabId])).toBe(getNoteTabEditorKey(split.tabs[tabId]));
  });

  it('stores the draft under every tab showing it, and reads it back as one', () => {
    const split = splitActiveTabRight(openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' })));
    const tabIds = split.panes.map((pane) => pane.tabIds[0]);
    const draft = { title: 'Alpha', content: 'Edited' };
    const edited = updateNoteTabDraft(split, tabIds[0], draft);
    const stored = toPersistedNoteWorkspaceLayout(edited);
    // Earlier versions of HackDesk read drafts by tab.
    expect(stored.drafts).toEqual({ [tabIds[0]]: draft, [tabIds[1]]: draft });
    expect(hydrateNoteWorkspaceLayout('personal', stored).drafts).toEqual(edited.drafts);
  });

  it.each([
    ['a note', openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' }))],
    ['a new draft', openDraftNoteTab(createEmptyNoteWorkspaceState('personal'), { title: 'Alpha', content: 'Text' })],
  ])('keeps both texts when an earlier version stored different ones for two tabs of %s', (_, opened) => {
    const split = splitActiveTabRight(updateNoteTabDraft(opened, getActiveTab(opened)!.tabId, { title: 'Alpha', content: 'Left text' }));
    const [left, right] = split.panes.map((pane) => pane.tabIds[0]);
    const stored = toPersistedNoteWorkspaceLayout(split);
    const restored = hydrateNoteWorkspaceLayout('personal', {
      ...stored,
      drafts: { [left]: stored.drafts[left], [right]: { title: 'Alpha', content: 'Right text', baseTitle: 'Alpha', baseContent: 'Base' } },
    });

    expect(restored.tabs[left]).toEqual(split.tabs[left]);
    expect(draftOf(restored, left).content).toBe('Left text');
    // The second text no longer belongs to the note: it opens as a new draft in the same place.
    expect(isDraftNoteTab(restored.tabs[right])).toBe(true);
    expect(draftOf(restored, right)).toEqual({ title: 'Alpha', content: 'Right text' });
    expect(restored.panes).toEqual(split.panes);
    // And stays so from then on.
    expect(hydrateNoteWorkspaceLayout('personal', toPersistedNoteWorkspaceLayout(restored)).drafts).toEqual(restored.drafts);
  });

  it('splits a single active tab into a second pane without emptying the first pane', () => {
    const state = splitActiveTabRight(openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' })));

    expect(state.panes).toHaveLength(2);
    expect(state.panes[0].tabIds).toHaveLength(1);
    expect(state.panes[1].tabIds).toHaveLength(1);
    expect(getPaneActiveTab(state, state.panes[0].paneId)).toMatchObject({ noteId: 'note-1' });
    expect(getPaneActiveTab(state, state.panes[1].paneId)).toMatchObject({ noteId: 'note-1' });
  });

  it('moves the active tab to the other pane and removes empty secondary panes after close', () => {
    const withTabs = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const split = splitActiveTabRight(withTabs);
    const moved = moveActiveTabToOtherPane(split);
    const active = getActiveTab(moved);

    expect(active).toMatchObject({ noteId: 'b' });
    expect(moved.panes[0].tabIds).toContain(active?.tabId);

    const closed = closeNoteTab(moved, active?.tabId ?? '');
    expect(closed.panes).toHaveLength(1);
  });

  it('targets a specific inactive pane for blank tab, duplicate, move, zoom, and split actions', () => {
    const withTabs = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const split = splitActiveTabRight(withTabs);
    const leftPaneId = split.panes[0].paneId;
    const rightPaneId = split.panes[1].paneId;
    expect(split.activePaneId).toBe(rightPaneId);

    // Zooming the inactive left pane zooms and activates it
    const zoomedLeft = toggleNotePaneZoom(split, leftPaneId);
    expect(zoomedLeft.zoomedPaneId).toBe(leftPaneId);
    expect(zoomedLeft.activePaneId).toBe(leftPaneId);
    expect(toggleNotePaneZoom(zoomedLeft, rightPaneId).zoomedPaneId).toBeNull();

    // Opening a blank tab on the inactive left pane adds it there
    const withBlank = openBlankNoteTab(split, leftPaneId);
    expect(withBlank.activePaneId).toBe(leftPaneId);
    expect(isBlankNoteTab(getPaneActiveTab(withBlank, leftPaneId))).toBe(true);

    // Duplicating active tab on an inactive pane duplicates that pane's active tab
    const duplicated = duplicateActiveNoteTab(split, leftPaneId);
    expect(duplicated.activePaneId).toBe(leftPaneId);
    expect(duplicated.panes.find((pane) => pane.paneId === leftPaneId)?.tabIds).toHaveLength(2);

    // Moving active tab of an inactive pane moves from that pane to the next pane
    const movedFromLeft = moveActiveTabToOtherPane(duplicated, leftPaneId);
    expect(movedFromLeft.panes.find((pane) => pane.paneId === leftPaneId)?.tabIds).toHaveLength(1);
    expect(movedFromLeft.panes.find((pane) => pane.paneId === rightPaneId)?.tabIds).toHaveLength(2);

    // Splitting an inactive pane splits from that pane
    const splitLeftDown = splitActivePane(movedFromLeft, 'down', leftPaneId);
    expect(splitLeftDown.panes).toHaveLength(3);
  });

  it('closes other tabs only inside the target pane', () => {
    const withTabs = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const split = splitActiveTabRight(withTabs);
    const targetPaneId = split.panes[0].paneId;
    const withThirdTab = openNoteTab(split, note({ id: 'c', title: 'C' }), targetPaneId);
    const keepTabId = getPaneActiveTab(withThirdTab, targetPaneId)?.tabId ?? '';
    const closed = closeOtherNoteTabs(withThirdTab, targetPaneId, keepTabId);

    expect(Object.values(closed.tabs).map((tab) => tab.title).sort()).toEqual(['B', 'C']);
    expect(closed.panes).toHaveLength(2);
    expect(closed.panes[0].tabIds).toEqual([keepTabId]);
    expect(getPaneActiveTab(closed, closed.panes[1].paneId)?.title).toBe('B');
  });

  it('closes tabs to the right inside the target pane', () => {
    const state = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' }), note({ id: 'c', title: 'C' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const paneId = state.panes[0].paneId;
    const firstTabId = state.panes[0].tabIds[0];
    const closed = closeTabsToRight(state, paneId, firstTabId);

    expect(closed.panes[0].tabIds).toEqual([firstTabId]);
    expect(Object.values(closed.tabs).map((tab) => tab.title)).toEqual(['A']);
    expect(closed.recentlyClosedTabs.map((tab) => tab.title)).toEqual(['C', 'B']);
  });

  it('reopens the last closed tab in the active pane', () => {
    const state = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const closed = closeNoteTab(state, getActiveTab(state)?.tabId ?? '');
    const reopened = reopenLastClosedTab(closed);

    expect(getActiveTab(reopened)?.title).toBe('B');
    expect(Object.values(reopened.tabs).map((tab) => tab.title)).toEqual(['A', 'B']);
    expect(reopened.recentlyClosedTabs).toEqual([]);
  });

  it('closes every tab for a deleted note identity', () => {
    const state = splitActiveTabRight(openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' })));
    const closedOnce = closeNoteTab(state, state.panes[0].tabIds[0]);
    const closed = closeTabsByNoteIdentity(closedOnce, { provider: 'hackmd', workspace: null, id: 'note-1' });

    expect(Object.values(closed.tabs)).toHaveLength(0);
    expect(closed.panes).toHaveLength(1);
    expect(closed.recentlyClosedTabs).toEqual([]);
  });

  it('persists existing-note edits and hydrates valid panes', () => {
    const withTab = openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Alpha' }));
    const tabId = getActiveTab(withTab)?.tabId ?? '';
    const withDraft = updateNoteTabDraft(withTab, tabId, { title: 'Draft', content: 'Body' });
    const persisted = toPersistedNoteWorkspaceLayout(withDraft);
    const hydrated = hydrateNoteWorkspaceLayout('personal', persisted);

    expect(draftOf(hydrated, tabId)).toEqual({ title: 'Draft', content: 'Body' });
    expect('backStack' in persisted).toBe(false);
    expect('forwardStack' in persisted).toBe(false);
    expect(hydrated.backStack).toEqual([]);
    expect(hydrated.forwardStack).toEqual([]);
    expect(getActiveTab(hydrated)?.title).toBe('Alpha');
  });

  it.each(['personal', 'team:team-a', 'local:vault-A'])('restores edited titles, empty content and baseline in %s', (scopeKey) => {
    const state = openNoteTab(createEmptyNoteWorkspaceState(scopeKey), note({ id: 'note-1', title: 'Original' }));
    const tabId = getActiveTab(state)!.tabId;
    const draft = { title: 'Renamed', content: '', baseTitle: 'Original', baseContent: 'Original body', baseRevision: 'hash' };
    const restored = hydrateNoteWorkspaceLayout(scopeKey, JSON.parse(JSON.stringify(toPersistedNoteWorkspaceLayout(updateNoteTabDraft(state, tabId, draft)))));
    expect(draftOf(restored, tabId)).toEqual(draft);
    expect(restored.tabs).toEqual(state.tabs);
    expect(restored.panes).toEqual(state.panes);
  });

  it('does not persist reverted edits or edits cleared after a successful save', () => {
    const state = openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Original' }));
    const tabId = getActiveTab(state)!.tabId;
    const draft = { title: 'Original', content: 'Changed', baseTitle: 'Original', baseContent: 'Base' };
    const edited = updateNoteTabDraft(state, tabId, draft);
    const saved = reconcileSavedNote(edited, { identity: { provider: 'hackmd', workspace: null, id: 'note-1' }, submittedDraft: draft, note: note({ id: 'note-1', title: 'Original', content: 'Changed' }) });
    expect(toPersistedNoteWorkspaceLayout(saved).drafts).toEqual({});
    expect(toPersistedNoteWorkspaceLayout(updateNoteTabDraft(state, tabId, { ...draft, content: 'Base' })).drafts).toEqual({});
  });

  it('knows which version of a file its text started from, however it was stored', () => {
    const state = openNoteTab(createEmptyNoteWorkspaceState('local:vault-A'), note({ id: 'note-1', title: 'Original' }));
    const tabId = getActiveTab(state)!.tabId;
    const layout = toPersistedNoteWorkspaceLayout(state);
    const restoreWith = (revision: unknown) => {
      const { tabs, drafts } = hydrateNoteWorkspaceLayout('local:vault-A', {
        ...layout,
        tabs: { [tabId]: { ...layout.tabs[tabId], localRevision: revision } },
        drafts: { [tabId]: { title: 'Edit', content: 'Mine', baseRevision: revision } },
      });
      return [tabs[tabId], ...Object.values(drafts)];
    };
    for (const stored of ['hash', { contentHash: 'hash', mtimeMs: 1.5 }]) {
      expect(restoreWith(stored)).toMatchObject([{ noteId: 'note-1', localRevision: 'hash' }, { content: 'Mine', baseRevision: 'hash' }]);
    }
  });

  it('restores draft text but drops malformed baseline metadata and orphan drafts', () => {
    const state = openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'note-1', title: 'Original' }));
    const tabId = getActiveTab(state)!.tabId;
    const layout = toPersistedNoteWorkspaceLayout(state);
    const restored = hydrateNoteWorkspaceLayout('personal', { ...layout, drafts: {
      [tabId]: { title: 'Edit', content: 'Keep this', baseContent: 5, baseRevision: { mtimeMs: 1 } },
      orphan: { title: 'Orphan', content: 'Orphan' },
    } });
    expect(Object.values(restored.drafts)).toEqual([{ title: 'Edit', content: 'Keep this' }]);
    expect(draftOf(restored, tabId).content).toBe('Keep this');
    expect(hydrateNoteWorkspaceLayout('personal', { ...layout, version: 1 }).drafts).toEqual({});
  });

  it('falls back from invalid persisted layouts', () => {
    const hydrated = hydrateNoteWorkspaceLayout('personal', {
      version: 1,
      scopeKey: 'personal',
      tabs: {
        'tab-1': { tabId: 'different', noteId: 'note-1', teamPath: null, title: 'Invalid' },
      },
      panes: [{ paneId: 'pane-1', tabIds: ['missing-tab'], activeTabId: 'missing-tab', size: Number.NaN }],
      activePaneId: 'pane-1',
    });

    expect(Object.values(hydrated.tabs)).toHaveLength(0);
    expect(hydrated.panes).toHaveLength(1);
    expect(hydrated.panes[0]).toMatchObject({ tabIds: [], activeTabId: null });
  });

  it('normalizes corrupted pane sizes on hydrate and resize', () => {
    const withTabs = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const split = splitActiveTabRight(withTabs);
    const hydrated = hydrateNoteWorkspaceLayout('personal', {
      version: 1,
      scopeKey: 'personal',
      tabs: split.tabs,
      panes: [
        { ...split.panes[0], size: -20 },
        { ...split.panes[1], size: 120 },
      ],
      activePaneId: split.activePaneId,
    });

    // Earlier layouts kept a size on each pane; unusable sizes become an even split.
    expect(hydrated.layout).toMatchObject({ type: 'split', orientation: 'horizontal', sizes: [50, 50] });
  });

  it('cycles tabs inside the active pane', () => {
    const state = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));

    expect(getActiveTab(state)?.title).toBe('B');
    expect(getActiveTab(focusAdjacentTab(state, 'previous'))?.title).toBe('A');
  });

  it('records the previous active tab when switching tabs', () => {
    const state = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const paneId = state.panes[0].paneId;
    const firstTabId = state.panes[0].tabIds[0];
    const secondTabId = state.panes[0].tabIds[1];
    const selected = selectNoteTab(state, paneId, firstTabId);

    expect(getActiveTab(selected)?.title).toBe('A');
    expect(selected.backStack[0]).toMatchObject({ paneId, tabId: secondTabId });
    expect(selected.forwardStack).toEqual([]);
  });

  it('navigates back and forward between focused tab locations', () => {
    const opened = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' }), note({ id: 'c', title: 'C' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const paneId = opened.panes[0].paneId;
    const [firstTabId, secondTabId] = opened.panes[0].tabIds;
    const selectedA = selectNoteTab(opened, paneId, firstTabId);
    const selectedB = selectNoteTab(selectedA, paneId, secondTabId);

    const back = navigateNoteWorkspace(selectedB, 'back');
    expect(getActiveTab(back)?.title).toBe('A');
    expect(back.forwardStack[0]).toMatchObject({ paneId, tabId: secondTabId });

    const forward = navigateNoteWorkspace(back, 'forward');
    expect(getActiveTab(forward)?.title).toBe('B');
    expect(forward.backStack[0]).toMatchObject({ paneId, tabId: firstTabId });
  });

  it('clears forward navigation after opening a new note from a back location', () => {
    const opened = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const paneId = opened.panes[0].paneId;
    const firstTabId = opened.panes[0].tabIds[0];
    const selected = selectNoteTab(opened, paneId, firstTabId);
    const back = navigateNoteWorkspace(selected, 'back');
    const next = openNoteTab(back, note({ id: 'c', title: 'C' }));

    expect(getActiveTab(next)?.title).toBe('C');
    expect(next.forwardStack).toEqual([]);
  });

  it('skips navigation targets for closed tabs', () => {
    const opened = [note({ id: 'a', title: 'A' }), note({ id: 'b', title: 'B' }), note({ id: 'c', title: 'C' })]
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
    const paneId = opened.panes[0].paneId;
    const [firstTabId, secondTabId, thirdTabId] = opened.panes[0].tabIds;
    const selectedA = selectNoteTab(opened, paneId, firstTabId);
    const selectedB = selectNoteTab(selectedA, paneId, secondTabId);
    const selectedC = selectNoteTab(selectedB, paneId, thirdTabId);
    const closedB = closeNoteTab(selectedC, secondTabId);

    expect(closedB.backStack.every((target) => target.tabId !== secondTabId)).toBe(true);

    const back = navigateNoteWorkspace(closedB, 'back');
    expect(getActiveNavigationTarget(back)).toMatchObject({ paneId, tabId: firstTabId });
    expect(getActiveTab(back)?.title).toBe('A');
  });
});


describe('pane tab order', () => {
  function fixture() {
    let state = createEmptyNoteWorkspaceState('personal');
    state = openNoteTab(state, note({ id: 'a', title: 'Alpha' }));
    state = openNoteTab(state, note({ id: 'b', title: 'Beta' }));
    state = openDraftNoteTab(state, { title: 'Draft', content: 'Unsaved content' });
    state = splitActiveTabRight(state);
    state = openNoteTab(state, note({ id: 'c', title: 'Gamma' }), state.panes[0].paneId);
    return state;
  }

  it('only reorders the target pane, preserving drafts, selection and history', () => {
    const state = fixture();
    const pane = state.panes[0];
    const [first, second, third] = pane.tabIds;
    const next = reorderNoteTab(state, pane.paneId, first, third);
    expect(next.panes[0].tabIds).toEqual([second, third, first]);
    expect(next.panes[0].activeTabId).toBe(pane.activeTabId);
    expect(next.panes[1]).toBe(state.panes[1]);
    for (const key of ['tabs', 'drafts', 'backStack', 'forwardStack', 'recentlyClosedTabs', 'activePaneId'] as const) {
      expect(next[key]).toBe(state[key]);
    }
    expect(reorderNoteTab(next, pane.paneId, first, second).panes[0].tabIds).toEqual(pane.tabIds);
  });

  it('ignores missing, foreign and identical IDs', () => {
    const state = fixture();
    const pane = state.panes[0];
    const first = pane.tabIds[0];
    for (const [paneId, from, to] of [
      ['missing', first, pane.tabIds[1]],
      [pane.paneId, 'missing', first],
      [pane.paneId, first, 'missing'],
      [pane.paneId, first, state.panes[1].tabIds[0]],
      [pane.paneId, first, first],
    ]) expect(reorderNoteTab(state, paneId, from, to)).toBe(state);
  });

  it('restores order and keeps next-tab and close-right actions consistent', () => {
    const state = fixture();
    const pane = state.panes[0];
    const reordered = reorderNoteTab(state, pane.paneId, pane.tabIds[0], pane.tabIds[2]);
    const restored = hydrateNoteWorkspaceLayout(state.scopeKey, toPersistedNoteWorkspaceLayout(reordered));
    expect(restored.panes.map(p => p.tabIds)).toEqual(reordered.panes.map(p => p.tabIds));
    expect(restored.drafts).toEqual(state.drafts);
    const selected = selectNoteTab(restored, pane.paneId, reordered.panes[0].tabIds[0]);
    expect(getActiveTab(focusAdjacentTab(selected, 'next'))?.tabId).toBe(reordered.panes[0].tabIds[1]);
    const closed = closeTabsToRight(selected, pane.paneId, reordered.panes[0].tabIds[1]);
    expect(closed.panes[0].tabIds).toEqual(reordered.panes[0].tabIds.slice(0, 2));
  });
});

describe('note workspace panes', () => {
  // Three notes, so splitting moves tabs instead of copying a lone one.
  function withNotes(count = 3) {
    return Array.from({ length: count }, (_, index) => note({ id: `n${index}`, title: `Note ${index}` }))
      .reduce((current, item) => openNoteTab(current, item), createEmptyNoteWorkspaceState('personal'));
  }

  function shape(node: PaneLayoutNode, names: Record<string, string>): unknown {
    return node.type === 'pane'
      ? names[node.paneId]
      : { [node.orientation === 'horizontal' ? 'row' : 'column']: node.children.map(child => shape(child, names)) };
  }

  it('splits right then down into an L, and finds panes by direction', () => {
    const start = withNotes();
    const left = start.activePaneId;
    const right = splitActivePane(start, 'right');
    const top = right.activePaneId;
    const l = splitActivePane(selectNoteTab(right, top, right.panes[1].tabIds[0]), 'down');
    const bottom = l.activePaneId;
    const names = { [left]: 'left', [top]: 'top', [bottom]: 'bottom' };

    expect(shape(l.layout, names)).toEqual({ row: ['left', { column: ['top', 'bottom'] }] });
    expect(focusPaneInDirection(l, 'up').activePaneId).toBe(top);
    expect(focusPaneInDirection(l, 'left').activePaneId).toBe(left);
    expect(focusPaneInDirection(focusNotePane(l, left), 'right').activePaneId).toBe(top);
    expect(focusPaneInDirection(l, 'down')).toBe(l);
  });

  it('closes a pane with its last tab, folding its split, and focuses the pane before it', () => {
    const l = splitActivePane(splitActivePane(withNotes(), 'right'), 'down');
    const bottom = l.activePaneId;
    const closed = closeNoteTab(l, l.panes.find(pane => pane.paneId === bottom)!.tabIds[0]);

    expect(closed.panes).toHaveLength(2);
    expect(layoutPaneIds(closed.layout)).not.toContain(bottom);
    expect(closed.layout).toMatchObject({ type: 'split', orientation: 'horizontal' });
    expect(closed.activePaneId).toBe(layoutPaneIds(closed.layout)[1]);
  });

  it('steps through tabs across panes in reading order, wrapping at the ends', () => {
    // Left pane keeps n0 and n1; the right pane gets n2.
    const split = splitActiveTabRight(withNotes());
    const [left, right] = layoutPaneIds(split.layout);
    const leftPane = split.panes.find(pane => pane.paneId === left)!;
    const atLastLeft = selectNoteTab(split, left, leftPane.tabIds.at(-1)!);

    const intoRight = focusAdjacentTab(atLastLeft, 'next');
    expect(intoRight.activePaneId).toBe(right);
    const backToLeft = focusAdjacentTab(intoRight, 'previous');
    expect([backToLeft.activePaneId, getActiveTab(backToLeft)?.tabId]).toEqual([left, leftPane.tabIds.at(-1)]);
    // Past the last tab of the last pane, it wraps to the first tab of the first pane.
    const wrapped = focusAdjacentTab(intoRight, 'next');
    expect([wrapped.activePaneId, getActiveTab(wrapped)?.tabId]).toEqual([left, leftPane.tabIds[0]]);
  });

  it(`stops at ${MAX_PANES} panes`, () => {
    let state = withNotes(MAX_PANES + 1);
    for (let split = 0; split < MAX_PANES + 2; split++) state = splitActivePane(state, split % 2 ? 'down' : 'right');
    expect(state.panes).toHaveLength(MAX_PANES);
    expect(layoutPaneIds(state.layout)).toHaveLength(MAX_PANES);
  });

  it.each(['flat', 'nested'])('preserves a full %s workspace through repeated persistence', kind => {
    let state = withNotes(MAX_PANES);
    for (let index = 1; index < MAX_PANES; index += 1) {
      state = splitActivePane(state, kind === 'nested' && index % 2 === 0 ? 'down' : 'right');
    }
    const original = toPersistedNoteWorkspaceLayout(state);
    const rects = paneRects(state.layout);
    for (let round = 0; round < 10; round += 1) {
      state = hydrateNoteWorkspaceLayout(state.scopeKey, JSON.parse(JSON.stringify(toPersistedNoteWorkspaceLayout(state))));
      expect(state.panes).toEqual(original.panes);
      expect(state.activePaneId).toBe(original.activePaneId);
      const restored = paneRects(state.layout);
      expect(restored.map(rect => rect.paneId)).toEqual(rects.map(rect => rect.paneId));
      restored.forEach((rect, index) => {
        for (const dimension of ['x', 'y', 'width', 'height'] as const) {
          expect(rect[dimension]).toBeCloseTo(rects[index][dimension], 10);
        }
      });
    }
  });

  it('zooms the active pane and leaves zoom when splitting or moving to another pane', () => {
    expect(toggleNotePaneZoom(withNotes()).zoomedPaneId).toBeNull();
    const split = splitActiveTabRight(withNotes());
    const zoomed = toggleNotePaneZoom(split);
    expect(zoomed.zoomedPaneId).toBe(split.activePaneId);
    expect(toggleNotePaneZoom(zoomed).zoomedPaneId).toBeNull();
    expect(focusPaneInDirection(zoomed, 'left').zoomedPaneId).toBeNull();
    expect(splitActivePane(zoomed, 'down').zoomedPaneId).toBeNull();
    // Closing the zoomed pane leaves nothing zoomed.
    const zoomedPane = zoomed.panes.find(pane => pane.paneId === zoomed.zoomedPaneId)!;
    expect(closeNoteTab(zoomed, zoomedPane.tabIds[0]).zoomedPaneId).toBeNull();
  });

  it('saves the layout, but not zoom, and upgrades side-by-side layouts from before', () => {
    const l = equalizeNotePanes(splitActivePane(splitActivePane(withNotes(), 'right'), 'down'));
    const restored = hydrateNoteWorkspaceLayout('personal', JSON.parse(JSON.stringify(toPersistedNoteWorkspaceLayout(toggleNotePaneZoom(l)))));
    expect(restored.layout).toEqual(l.layout);
    expect(restored.zoomedPaneId).toBeNull();

    const twoPanes = splitActiveTabRight(withNotes());
    const legacy = hydrateNoteWorkspaceLayout('personal', {
      version: 2,
      scopeKey: 'personal',
      tabs: twoPanes.tabs,
      drafts: {},
      panes: twoPanes.panes.map((pane, index) => ({ ...pane, size: index ? 70 : 30 })),
      activePaneId: twoPanes.activePaneId,
    });
    expect(legacy.layout).toMatchObject({ type: 'split', orientation: 'horizontal', sizes: [30, 70] });
    expect(layoutPaneIds(legacy.layout)).toEqual(twoPanes.panes.map(pane => pane.paneId));
  });

  it('equalizes a single split without disturbing nested splits', () => {
    const start = withNotes(3);
    const firstPaneId = start.activePaneId;
    const splitUp = splitActivePane(start, 'up');
    const topPaneId = splitUp.activePaneId;
    const rootSplitId = splitUp.layout.type === 'split' ? splitUp.layout.id : '';
    const resized = resizeNoteSplit(splitUp, rootSplitId, { [topPaneId]: 70, [firstPaneId]: 30 });
    expect(resized.layout).toMatchObject({ sizes: [70, 30] });

    const equalized = equalizeNoteSplit(resized, rootSplitId);
    expect(equalized.layout).toMatchObject({ sizes: [50, 50] });
  });

  it('moves or copies a tab across panes and inserts before target tab when specified', () => {
    const split = splitActiveTabRight(withNotes(3));
    const [leftPaneId, rightPaneId] = layoutPaneIds(split.layout);
    const leftPane = split.panes.find((pane) => pane.paneId === leftPaneId)!;
    const rightPane = split.panes.find((pane) => pane.paneId === rightPaneId)!;
    const [leftFirst, leftSecond] = leftPane.tabIds;
    const rightFirst = rightPane.tabIds[0];

    const copied = moveNoteTabToPane(split, leftFirst, rightPaneId, { overTabId: rightFirst, copy: true });
    expect(copied.panes.find((pane) => pane.paneId === leftPaneId)?.tabIds).toEqual([leftFirst, leftSecond]);
    const copiedRightTabs = copied.panes.find((pane) => pane.paneId === rightPaneId)!.tabIds;
    expect(copiedRightTabs).toHaveLength(2);
    expect(copiedRightTabs[1]).toBe(rightFirst);
    expect(copied.tabs[copiedRightTabs[0]]?.title).toBe('Note 0');

    const moved = moveNoteTabToPane(copied, leftFirst, rightPaneId, { overTabId: rightFirst });
    expect(moved.panes.find((pane) => pane.paneId === leftPaneId)?.tabIds).toEqual([leftSecond]);
    expect(moved.panes.find((pane) => pane.paneId === rightPaneId)?.tabIds).toEqual([copiedRightTabs[0], leftFirst, rightFirst]);
    expect(moved.activePaneId).toBe(rightPaneId);
  });

  it('splits a pane or workspace edge by dropping a tab (with move, re-dock, and copy)', () => {
    const start = withNotes(2);
    const primaryPane = start.panes[0];
    const [tabA, tabB] = primaryPane.tabIds;

    // Dropping tabA onto its own pane bottom edge moves it into a bottom pane
    const downSplit = splitPaneWithTab(start, tabA, { paneId: primaryPane.paneId, direction: 'down' });
    const [topPaneId, bottomPaneId] = layoutPaneIds(downSplit.layout);
    expect(topPaneId).toBe(primaryPane.paneId);
    expect(downSplit.panes.find((p) => p.paneId === topPaneId)?.tabIds).toEqual([tabB]);
    expect(downSplit.panes.find((p) => p.paneId === bottomPaneId)?.tabIds).toEqual([tabA]);

    // Dropping lone tabA onto the outer workspace left edge docks it on the left and removes empty bottom pane
    const redocked = splitPaneWithTab(downSplit, tabA, { edge: true, direction: 'left' });
    const [newLeftPaneId, remainingTopPaneId] = layoutPaneIds(redocked.layout);
    expect(redocked.panes).toHaveLength(2);
    expect(remainingTopPaneId).toBe(topPaneId);
    expect(redocked.panes.find((p) => p.paneId === newLeftPaneId)?.tabIds).toEqual([tabA]);

    // Alt-copy drop creates a 3rd pane without removing from source
    const copiedSplit = splitPaneWithTab(redocked, tabB, { paneId: newLeftPaneId, direction: 'up' }, { copy: true });
    expect(copiedSplit.panes).toHaveLength(3);
    expect(copiedSplit.panes.find((p) => p.paneId === topPaneId)?.tabIds).toEqual([tabB]);
  });
});


describe('openNoteInPlace (a book\'s tab turning chapters)', () => {
  const book = note({ id: 'book', title: 'Guide' });
  const alpha = note({ id: 'alpha', title: 'Alpha' });
  const beta = note({ id: 'beta', title: 'Beta' });
  const tabNote = (state: ReturnType<typeof createEmptyNoteWorkspaceState>) => {
    const tab = getActiveTab(state);
    return tab && 'noteId' in tab ? tab.noteId : null;
  };

  it('shows the note in the active tab, keeping one tab, and Back and Forward walk the notes it showed', () => {
    let state = openNoteTab(createEmptyNoteWorkspaceState('scope'), book);
    const tabId = getActiveTab(state)!.tabId;
    state = openNoteInPlace(state, alpha);
    state = openNoteInPlace(state, beta);
    expect(Object.keys(state.tabs)).toEqual([tabId]);
    expect(tabNote(state)).toBe('beta');

    state = navigateNoteWorkspace(state, 'back');
    expect(tabNote(state)).toBe('alpha');
    state = navigateNoteWorkspace(state, 'back');
    expect(tabNote(state)).toBe('book');
    state = navigateNoteWorkspace(state, 'forward');
    expect(tabNote(state)).toBe('alpha');
    expect(Object.keys(state.tabs)).toEqual([tabId]);
  });

  it('moves a note with unsaved edits to its own tab, edits included, and turns the tab', () => {
    let state = openNoteTab(createEmptyNoteWorkspaceState('scope'), book);
    const tabId = getActiveTab(state)!.tabId;
    state = updateNoteTabDraft(state, tabId, { title: 'Guide', content: 'edited' });
    state = openNoteInPlace(state, alpha);
    expect(getActiveTab(state)!.tabId).toBe(tabId);
    expect(tabNote(state)).toBe('alpha');
    expect(draftOf(state, tabId)).toBeUndefined();
    const kept = Object.values(state.tabs).find(tab => tab.tabId !== tabId)!;
    expect(kept).toEqual(expect.objectContaining({ noteId: 'book' }));
    expect(draftOf(state, kept.tabId)).toEqual(expect.objectContaining({ content: 'edited' }));
    expect(state.panes[0].tabIds).toEqual([tabId, kept.tabId]);
  });

  it('turns the tab without a second copy of its note when another tab shows it', () => {
    let state = splitActiveTabRight(openNoteTab(createEmptyNoteWorkspaceState('scope'), book));
    const [left, right] = state.panes.map((pane) => pane.tabIds[0]);
    state = updateNoteTabDraft(state, right, { title: 'Guide', content: 'edited' });
    state = openNoteInPlace(state, alpha);
    expect(Object.keys(state.tabs).sort()).toEqual([left, right].sort());
    expect(tabNote(state)).toBe('alpha');
    expect(draftOf(state, left).content).toBe('edited');
  });

  it('takes a note over from another tab, edits included', () => {
    let state = openNoteTab(createEmptyNoteWorkspaceState('scope'), alpha);
    const alphaTab = getActiveTab(state)!.tabId;
    state = updateNoteTabDraft(state, alphaTab, { title: 'Alpha', content: 'alpha edits' });
    state = openNoteTab(state, book);
    const bookTab = getActiveTab(state)!.tabId;
    state = openNoteInPlace(state, alpha);
    expect(getActiveTab(state)!.tabId).toBe(bookTab);
    expect(tabNote(state)).toBe('alpha');
    expect(Object.keys(state.tabs)).toEqual([bookTab]);
    expect(draftOf(state, bookTab)).toEqual(expect.objectContaining({ content: 'alpha edits' }));
  });

  it('keeps Back available when the tab stays put to keep its edits', () => {
    let state = openNoteTab(createEmptyNoteWorkspaceState('scope'), book);
    const tabId = getActiveTab(state)!.tabId;
    state = openNoteInPlace(state, alpha);
    state = updateNoteTabDraft(state, tabId, { title: 'Alpha', content: 'alpha edits' });
    const before = state;

    // Back would turn the tab to the book, but its edits belong to Alpha, so it stays.
    state = navigateNoteWorkspace(state, 'back');
    expect(tabNote(state)).toBe('alpha');
    expect(state).toBe(before);
    expect(state.backStack).toHaveLength(1);
  });

  it('turns the tab it was asked for, even after another tab became active', () => {
    const other = note({ id: 'other', title: 'Other' });
    let state = openNoteTab(createEmptyNoteWorkspaceState('scope'), book);
    const bookTab = getActiveTab(state)!.tabId;
    // The reader switches tabs while the chapter is still being found.
    state = openNoteTab(state, other);
    const otherTab = getActiveTab(state)!.tabId;
    state = openNoteInPlace(state, alpha, undefined, bookTab);
    expect(getActiveTab(state)!.tabId).toBe(bookTab);
    expect(tabNote(state)).toBe('alpha');
    expect(state.tabs[otherTab]).toEqual(expect.objectContaining({ noteId: 'other' }));
    expect(Object.keys(state.tabs).sort()).toEqual([bookTab, otherTab].sort());
  });

  it('opens the note in a tab of its own when the tab asked for has closed', () => {
    let state = openNoteTab(createEmptyNoteWorkspaceState('scope'), book);
    const bookTab = getActiveTab(state)!.tabId;
    state = closeNoteTab(state, bookTab);
    state = openNoteInPlace(state, alpha, undefined, bookTab);
    expect(tabNote(state)).toBe('alpha');
    expect(state.tabs[bookTab]).toBeUndefined();
  });
});

describe('preview tabs', () => {
  const titles = (state: ReturnType<typeof createEmptyNoteWorkspaceState>) => getActivePaneTitles(state);
  function getActivePaneTitles(state: ReturnType<typeof createEmptyNoteWorkspaceState>) {
    const pane = state.panes.find((candidate) => candidate.paneId === state.activePaneId)!;
    return pane.tabIds.map((tabId) => {
      const tab = state.tabs[tabId];
      return `${tab.title}${isPreviewNoteTab(tab) ? ' (preview)' : ''}`;
    });
  }

  it('replaces the preview tab with each note opened from the sidebar', () => {
    let state = openNoteTab(createEmptyNoteWorkspaceState('personal'), note({ id: 'a', title: 'A' }));
    state = openNotePreview(state, note({ id: 'b', title: 'B' }));
    expect(titles(state)).toEqual(['A', 'B (preview)']);
    const previewTabId = getActiveTab(state)!.tabId;

    state = openNotePreview(state, note({ id: 'c', title: 'C' }));
    expect(titles(state)).toEqual(['A', 'C (preview)']);
    // The same tab turns, so its place in the strip is kept.
    expect(getActiveTab(state)!.tabId).toBe(previewTabId);

    // A note already open is shown where it is, and the preview stays as it was.
    state = openNotePreview(state, note({ id: 'a', title: 'A' }));
    expect(titles(state)).toEqual(['A', 'C (preview)']);
    expect(getActiveTab(state)!.title).toBe('A');
  });

  it('keeps a preview tab once it is double-clicked or its note is edited', () => {
    let state = openNotePreview(createEmptyNoteWorkspaceState('personal'), note({ id: 'a', title: 'A' }));
    state = keepNoteTab(state, getActiveTab(state)!.tabId);
    state = openNotePreview(state, note({ id: 'b', title: 'B' }));
    expect(titles(state)).toEqual(['A', 'B (preview)']);

    const bTabId = getActiveTab(state)!.tabId;
    // A draft equal to what was saved is not an edit.
    state = updateNoteTabDraft(state, bTabId, { title: 'B', content: 'same', baseTitle: 'B', baseContent: 'same' });
    expect(titles(state)).toEqual(['A', 'B (preview)']);
    state = updateNoteTabDraft(state, bTabId, { title: 'B', content: 'changed', baseTitle: 'B', baseContent: 'same' });
    expect(titles(state)).toEqual(['A', 'B']);

    state = openNotePreview(state, note({ id: 'c', title: 'C' }));
    expect(titles(state)).toEqual(['A', 'B', 'C (preview)']);
  });

  it('does not replace a preview tab left with the only copy of a note\'s unsaved text', () => {
    const [first, second] = [note({ id: 'first', title: 'First' }), note({ id: 'second', title: 'Second' })];
    const opened = openNotePreview(createEmptyNoteWorkspaceState('scope'), first);
    const split = splitActiveTabRight(opened);
    const [left, right] = split.panes.map((pane) => pane.tabIds[0]);
    // Edited in the left tab, which is then closed: the right one is still a preview.
    const oneLeft = closeNoteTab(updateNoteTabDraft(split, left, { title: 'First', content: 'Edited' }), left);
    expect(isPreviewNoteTab(oneLeft.tabs[right])).toBe(true);
    const next = openNotePreview(oneLeft, second);
    expect(next.tabs[right]).toMatchObject({ noteId: 'first' });
    expect(draftOf(next, right).content).toBe('Edited');
  });

  it('keeps the preview flag through a save and restore of the layout', () => {
    const state = openNotePreview(createEmptyNoteWorkspaceState('personal'), note({ id: 'a', title: 'A' }));
    const restored = hydrateNoteWorkspaceLayout('personal', JSON.parse(JSON.stringify(toPersistedNoteWorkspaceLayout(state))));
    expect(titles(restored)).toEqual(['A (preview)']);
  });
});

describe('dropping a sidebar note on the workspace', () => {
  const alpha = note({ id: 'alpha', title: 'Alpha' });
  const beta = note({ id: 'beta', title: 'Beta' });
  const gamma = note({ id: 'gamma', title: 'Gamma' });

  it('opens a kept tab after the active one, or before the tab it was dropped on', () => {
    const start = openNoteTab(openNoteTab(createEmptyNoteWorkspaceState('personal'), alpha), beta);
    const paneId = start.activePaneId;
    const [alphaTab] = start.panes[0].tabIds;

    const after = openNoteAtDropTarget(start, gamma, { kind: 'pane', paneId });
    expect(after.panes[0].tabIds.map((id) => after.tabs[id].title)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(getActiveTab(after)?.title).toBe('Gamma');
    expect(isPreviewNoteTab(getActiveTab(after))).toBe(false);

    const before = openNoteAtDropTarget(start, gamma, { kind: 'pane', paneId, overTabId: alphaTab });
    expect(before.panes[0].tabIds.map((id) => before.tabs[id].title)).toEqual(['Gamma', 'Alpha', 'Beta']);
  });

  it('selects and keeps a tab the pane already has for the note', () => {
    const start = openNotePreview(openNoteTab(createEmptyNoteWorkspaceState('personal'), alpha), beta);
    const betaTab = start.panes[0].activeTabId!;
    const focused = selectNoteTab(start, start.activePaneId, start.panes[0].tabIds[0]);

    const next = openNoteAtDropTarget(focused, beta, { kind: 'pane', paneId: start.activePaneId });
    expect(next.panes[0].tabIds).toHaveLength(2);
    expect(next.panes[0].activeTabId).toBe(betaTab);
    expect(isPreviewNoteTab(next.tabs[betaTab])).toBe(false);
  });

  it('opens the note in the dropped pane even when another pane shows it', () => {
    const start = splitActiveTabRight(openNoteTab(createEmptyNoteWorkspaceState('personal'), alpha));
    const [left, right] = layoutPaneIds(start.layout);
    const withBeta = openNoteTab(start, beta, right);

    const next = openNoteAtDropTarget(withBeta, beta, { kind: 'pane', paneId: left });
    const leftPane = next.panes.find((pane) => pane.paneId === left)!;
    expect(leftPane.tabIds.map((id) => next.tabs[id].title)).toEqual(['Alpha', 'Beta']);
    expect(next.activePaneId).toBe(left);
  });

  it('shows the note on a pane\'s new-tab page instead of opening another tab', () => {
    const start = openBlankNoteTab(openNoteTab(createEmptyNoteWorkspaceState('personal'), alpha));
    const next = openNoteAtDropTarget(start, beta, { kind: 'pane', paneId: start.activePaneId });
    expect(next.panes[0].tabIds.map((id) => next.tabs[id].title)).toEqual(['Alpha', 'Beta']);
  });

  it('opens a new pane beside a pane or along the workspace edge', () => {
    const start = openNoteTab(createEmptyNoteWorkspaceState('personal'), alpha);
    const paneId = start.activePaneId;

    const below = openNoteAtDropTarget(start, beta, { kind: 'split', paneId, direction: 'down' });
    expect(below.panes).toHaveLength(2);
    expect(layoutPaneIds(below.layout)[0]).toBe(paneId);
    expect(getActiveTab(below)?.title).toBe('Beta');
    expect(below.panes.find((pane) => pane.paneId === paneId)!.tabIds).toHaveLength(1);

    const left = openNoteAtDropTarget(below, gamma, { kind: 'split', edge: true, direction: 'left' });
    expect(left.panes).toHaveLength(3);
    expect(layoutPaneIds(left.layout)[0]).toBe(left.activePaneId);
    expect(getActiveTab(left)?.title).toBe('Gamma');
  });

  it('ignores a split once the workspace has as many panes as it can', () => {
    let state = openNoteTab(createEmptyNoteWorkspaceState('personal'), alpha);
    while (state.panes.length < MAX_PANES) state = splitActiveTabRight(state);
    expect(openNoteAtDropTarget(state, beta, { kind: 'split', paneId: state.activePaneId, direction: 'right' })).toBe(state);
  });
});
