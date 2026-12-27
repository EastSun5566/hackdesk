import { getNoteIdentityKey, isSameNote, parseDraftKey, toDraftKey, type NoteIdentity } from '@/core/documents/document-key';
import { getLocalRevision } from '@/core/providers/vault-lists';
import type { NoteSummary } from '@/lib/electron-api';
import { MAX_NOTE_PANES } from '@/lib/electron-actions';

import {
  equalizeLayout,
  equalizeLayoutSplit,
  layoutPaneIds,
  paneInDirection,
  paneLeaf,
  parsePaneLayout,
  reconcileLayout,
  resizeLayoutSplit,
  splitLayoutAtEdge,
  splitLayoutPane,
  type PaneDirection,
  type PaneLayoutNode,
} from './pane-layout';

export { getNoteIdentityKey, type NoteIdentity };

/** What a tab shows: its title, and its note once it is saved. */
export type SelectedNote = { title: string } & (NoteIdentity | { [Key in keyof NoteIdentity]?: undefined });

/** How a tab shows its note, saved with the layout (RFC 0001, Views and tabs). */
type NoteTabView = {
  /** The plugin view the tab shows its note in; without one, the editor. */
  view?: string;
  /** What each view last kept, by view, so going to the editor and back keeps the place. */
  viewStates?: Record<string, unknown>;
};

export type SavedOpenNoteTab = NoteTabView & {
  kind?: 'note';
  tabId: string;
  noteId: string;
  provider: string;
  workspace: string | null;
  title: string;
  shortId: string | null;
  updatedAtMillis: number | null;
  localRevision?: string;
  /**
   * A preview tab, shown in italics: the next note opened from the sidebar takes its place. It
   * stays once its note is edited or the tab is double-clicked.
   */
  preview?: boolean;
  /**
   * The draft this tab's note was saved from. Saving a draft keeps its editor: see
   * getNoteTabEditorKey. A tab turned to another note is built anew and drops it.
   */
  createdFromDraftId?: string;
};

export type DraftOpenNoteTab = NoteTabView & {
  kind: 'draft';
  tabId: string;
  draftId: string;
  title: string;
  shortId: null;
  updatedAtMillis: null;
};

export type BlankOpenNoteTab = {
  kind: 'blank';
  tabId: string;
  title: string;
};

export type OpenNoteTab = SavedOpenNoteTab | DraftOpenNoteTab | BlankOpenNoteTab;

export const BLANK_NOTE_TAB_TITLE = 'New Tab';

export type NotePane = {
  paneId: string;
  tabIds: string[];
  activeTabId: string | null;
};

export type NoteNavigationTarget = {
  paneId: string;
  tabId: string;
  /**
   * The note the tab showed then. A tab can change notes in place (a book's tab turning to the next
   * chapter), so Back and Forward return the tab to this note.
   */
  note?: SavedOpenNoteTab;
};

export type NoteDocumentDraft = {
  title: string;
  content: string;
  baseTitle?: string;
  baseContent?: string;
  baseRevision?: string;
};

export type OpenDraftNoteOptions = {
  paneId?: string;
  title?: string;
  content?: string;
};

export type NoteWorkspaceState = {
  version: 3;
  scopeKey: string;
  tabs: Record<string, OpenNoteTab>;
  panes: NotePane[];
  /** How the panes are arranged; see pane-layout. */
  layout: PaneLayoutNode;
  /** The pane filling the editor area while the others wait hidden, kept only for this session. */
  zoomedPaneId: string | null;
  activePaneId: string;
  /** Unsaved text, one per note or new draft: every tab showing it shares the text. See getDraftKey. */
  drafts: Record<string, NoteDocumentDraft>;
  recentlyClosedTabs: OpenNoteTab[];
  backStack: NoteNavigationTarget[];
  forwardStack: NoteNavigationTarget[];
};

export type PersistedNoteWorkspaceLayout = Pick<
  NoteWorkspaceState,
  'version' | 'scopeKey' | 'tabs' | 'panes' | 'layout' | 'activePaneId'
> & {
  /** Keyed by tab id, as earlier versions of HackDesk wrote them and still read them. */
  drafts: Record<string, NoteDocumentDraft>;
};

export const NOTE_WORKSPACE_LAYOUT_PREFIX = 'hackdesk_note_workspace:';
export const MAX_PANES = MAX_NOTE_PANES;
const MAX_RECENTLY_CLOSED_TABS = 10;
const MAX_NAVIGATION_STACK = 50;

let nextId = 0;
/** The ids the update that runs now has made, and how many of them this run has used. */
let running: { ids: string[]; used: number } | null = null;

function createId(prefix: string) {
  const made = running?.ids[running.used];
  if (running) running.used += 1;
  if (made) return made;
  nextId += 1;
  const id = `${prefix}-${Date.now()}-${nextId}`;
  running?.ids.push(id);
  return id;
}

type WorkspaceUpdate = (state: NoteWorkspaceState) => NoteWorkspaceState;
const idsOfUpdates = new WeakMap<WorkspaceUpdate, string[]>();

/**
 * Runs an update: a function made for this one change, never one that is used again, which would get the
 * ids of the change before. Its new tabs and panes get the same ids each time it runs for this change:
 * React runs an update again when an earlier, less urgent one is still waiting. Other ids would draw
 * the panes anew, and their editors taking the focus would make React run it again, without end.
 */
export function updateWorkspaceState(state: NoteWorkspaceState, update: WorkspaceUpdate) {
  const ids = idsOfUpdates.get(update) ?? [];
  idsOfUpdates.set(update, ids);
  running = { ids, used: 0 };
  try {
    return update(state);
  } finally {
    running = null;
  }
}

const createTabId = () => createId('note-tab');
const createDraftId = () => createId('draft-note');
const createPaneId = () => createId('note-pane');

export function isDraftNoteTab(tab: OpenNoteTab | undefined | null): tab is DraftOpenNoteTab {
  return tab?.kind === 'draft';
}

/**
 * A new note's draft is worth keeping once it has text or a title of its own. An untouched
 * Untitled draft is not: it is neither persisted nor a reason to confirm closing.
 */
export function isMeaningfulDraft(draft: NoteDocumentDraft | undefined): boolean {
  if (!draft) return false;
  const title = draft.title.trim();
  return Boolean(draft.content.trim() || (title && title !== 'Untitled'));
}

export function isBlankNoteTab(tab: OpenNoteTab | undefined | null): tab is BlankOpenNoteTab {
  return tab?.kind === 'blank';
}

export const toTabNoteIdentity = ({ provider, workspace, noteId }: SavedOpenNoteTab): NoteIdentity => ({ provider, workspace, id: noteId });

export function getSavedTabNoteIdentity(tab: OpenNoteTab | undefined | null): NoteIdentity | null {
  return tab && !isDraftNoteTab(tab) && !isBlankNoteTab(tab) ? toTabNoteIdentity(tab) : null;
}

/** The key of the draft a tab shows. Tabs showing the same note, or copies of one new draft, share it. */
export function getDraftKey(tab: OpenNoteTab | undefined | null): string | null {
  if (isDraftNoteTab(tab)) return `draft:${tab.draftId}`;
  const identity = getSavedTabNoteIdentity(tab);
  return identity && toDraftKey(identity);
}

export function getTabDraft(
  { drafts }: Pick<NoteWorkspaceState, 'drafts'>,
  tab: OpenNoteTab | undefined | null,
): NoteDocumentDraft | undefined {
  const key = getDraftKey(tab);
  return key === null ? undefined : drafts[key];
}

export function noteIdentityMatches(
  left: NoteIdentity | undefined | null,
  right: NoteIdentity | undefined | null,
) {
  return Boolean(left && right && isSameNote(left, right));
}

function createInitialPane(paneId = createPaneId()): NotePane {
  return {
    paneId,
    tabIds: [],
    activeTabId: null,
  };
}

export function createEmptyNoteWorkspaceState(scopeKey: string): NoteWorkspaceState {
  const pane = createInitialPane('note-pane-primary');
  return {
    version: 3,
    scopeKey,
    tabs: {},
    panes: [pane],
    layout: paneLeaf(pane.paneId),
    zoomedPaneId: null,
    activePaneId: pane.paneId,
    drafts: {},
    recentlyClosedTabs: [],
    backStack: [],
    forwardStack: [],
  };
}

function getActivePane(state: NoteWorkspaceState) {
  return state.panes.find((pane) => pane.paneId === state.activePaneId) ?? state.panes[0];
}

export function getActiveTab(state: NoteWorkspaceState) {
  const pane = getActivePane(state);
  return pane?.activeTabId ? state.tabs[pane.activeTabId] ?? null : null;
}

export function getPaneActiveTab(state: NoteWorkspaceState, paneId: string) {
  const pane = state.panes.find((candidate) => candidate.paneId === paneId);
  return pane?.activeTabId ? state.tabs[pane.activeTabId] ?? null : null;
}

export function getActiveNavigationTarget(state: NoteWorkspaceState): NoteNavigationTarget | null {
  const pane = getActivePane(state);
  const tab = pane?.activeTabId ? state.tabs[pane.activeTabId] : null;
  if (!pane?.activeTabId || !tab) return null;
  return getSavedTabNoteIdentity(tab)
    ? { paneId: pane.paneId, tabId: pane.activeTabId, note: tab as SavedOpenNoteTab }
    : { paneId: pane.paneId, tabId: pane.activeTabId };
}

export function getVisibleActiveTabs(state: NoteWorkspaceState) {
  const seen = new Set<string>();
  const tabs: OpenNoteTab[] = [];

  for (const pane of state.panes.slice(0, MAX_PANES)) {
    if (!pane.activeTabId || seen.has(pane.activeTabId)) {
      continue;
    }

    const tab = state.tabs[pane.activeTabId];
    if (tab) {
      tabs.push(tab);
      seen.add(tab.tabId);
    }
  }

  return tabs;
}

export function getTabByNoteIdentity(state: NoteWorkspaceState, note: NoteIdentity) {
  const identityKey = getNoteIdentityKey(note);
  return Object.values(state.tabs).find((tab) => {
    const tabIdentity = getSavedTabNoteIdentity(tab);
    return tabIdentity ? getNoteIdentityKey(tabIdentity) === identityKey : false;
  }) ?? null;
}

export function getTabPane(state: NoteWorkspaceState, tabId: string) {
  return state.panes.find((pane) => pane.tabIds.includes(tabId)) ?? null;
}

function getTabTitle(note: Pick<NoteSummary, 'title'>) {
  return note.title.trim() || 'Untitled';
}

function createTabFromNote(note: NoteSummary, tabId = createTabId()): SavedOpenNoteTab {
  return {
    tabId,
    noteId: note.id,
    provider: note.provider,
    workspace: note.workspace,
    title: getTabTitle(note),
    shortId: note.shortId || null,
    updatedAtMillis: note.updatedAtMillis,
    localRevision: getLocalRevision(note),
  };
}

function createDraftTab(): DraftOpenNoteTab {
  return {
    kind: 'draft',
    tabId: createTabId(),
    draftId: createDraftId(),
    title: 'Untitled',
    shortId: null,
    updatedAtMillis: null,
  };
}

function createBlankTab(tabId = createTabId()): BlankOpenNoteTab {
  return {
    kind: 'blank',
    tabId,
    title: BLANK_NOTE_TAB_TITLE,
  };
}

function insertTabAfterActive(state: NoteWorkspaceState, paneId: string, tab: OpenNoteTab) {
  const pane = state.panes.find((candidate) => candidate.paneId === paneId) ?? getActivePane(state);
  const activeTabId = pane.activeTabId;
  const activeIndex = activeTabId ? pane.tabIds.indexOf(activeTabId) : -1;
  const nextTabIds = activeIndex >= 0
    ? [
      ...pane.tabIds.slice(0, activeIndex + 1),
      tab.tabId,
      ...pane.tabIds.slice(activeIndex + 1),
    ]
    : [...pane.tabIds, tab.tabId];

  return normalizeState({
    ...state,
    tabs: {
      ...state.tabs,
      [tab.tabId]: tab,
    },
    panes: state.panes.map((candidate) => candidate.paneId === pane.paneId
      ? { ...candidate, tabIds: nextTabIds, activeTabId: tab.tabId }
      : candidate),
    activePaneId: pane.paneId,
  });
}

function replaceActiveBlankTab(state: NoteWorkspaceState, paneId: string, tab: OpenNoteTab) {
  const pane = state.panes.find((candidate) => candidate.paneId === paneId) ?? getActivePane(state);
  const activeTabId = pane.activeTabId;
  const activeTab = activeTabId ? state.tabs[activeTabId] : null;
  if (!isBlankNoteTab(activeTab) || !activeTabId) {
    return null;
  }

  const replacedTab = { ...tab, tabId: activeTabId };

  return normalizeState({
    ...state,
    tabs: {
      ...state.tabs,
      [activeTabId]: replacedTab,
    },
    panes: state.panes.map((candidate) => candidate.paneId === pane.paneId
      ? { ...candidate, activeTabId }
      : candidate),
    activePaneId: pane.paneId,
  });
}

/** A pane goes when its last tab does, except the last pane, which stays to show the empty state. */
function normalizePanes(state: NoteWorkspaceState): NotePane[] {
  const tabs = state.tabs;
  const panes = state.panes.slice(0, MAX_PANES).map(({ paneId, tabIds: inputTabIds, activeTabId: inputActiveTabId }) => {
    const tabIds = inputTabIds.filter((tabId, index, ids) => tabs[tabId] && ids.indexOf(tabId) === index);
    const activeTabId = inputActiveTabId && tabIds.includes(inputActiveTabId)
      ? inputActiveTabId
      : tabIds[0] ?? null;
    return { paneId, tabIds, activeTabId };
  });
  const withTabs = panes.filter((pane) => pane.tabIds.length > 0);

  if (withTabs.length > 0) return withTabs;
  return panes.length > 0 ? [panes[0]] : [createInitialPane('note-pane-primary')];
}

function normalizeState(state: NoteWorkspaceState): NoteWorkspaceState {
  const panes = normalizePanes(state);
  const layout = reconcileLayout(state.layout, panes.map((pane) => pane.paneId));
  const paneOrder = layoutPaneIds(layout);
  const activePaneId = panes.some((pane) => pane.paneId === state.activePaneId)
    ? state.activePaneId
    : nearestRemainingPane(state, paneOrder);
  const zoomedPaneId = state.zoomedPaneId && panes.length > 1 && state.zoomedPaneId === activePaneId
    ? state.zoomedPaneId
    : null;
  // A draft goes with the last tab showing it.
  const shownDrafts = new Set(Object.values(state.tabs).map(getDraftKey));
  const drafts = Object.fromEntries(
    Object.entries(state.drafts).filter(([key]) => shownDrafts.has(key)),
  );

  const normalizedBase = { ...state, panes, layout, zoomedPaneId, activePaneId, drafts };

  return {
    ...normalizedBase,
    backStack: normalizeNavigationStack(normalizedBase, state.backStack),
    forwardStack: normalizeNavigationStack(normalizedBase, state.forwardStack),
  };
}

/** When the active pane closes, focus moves to the pane that came before it, as tabs do. */
function nearestRemainingPane(state: NoteWorkspaceState, paneOrder: string[]) {
  const previousOrder = state.layout ? layoutPaneIds(state.layout) : [];
  const closedIndex = previousOrder.indexOf(state.activePaneId);
  const before = previousOrder.slice(0, Math.max(closedIndex, 0)).reverse().find((paneId) => paneOrder.includes(paneId));
  return before ?? paneOrder[0];
}

function pushRecentlyClosedTab(state: NoteWorkspaceState, tab: OpenNoteTab) {
  if (isDraftNoteTab(tab) || isBlankNoteTab(tab)) {
    return state.recentlyClosedTabs;
  }

  const identityKey = getClosedTabKey(tab);
  return [
    tab,
    ...state.recentlyClosedTabs.filter((candidate) => (
      getClosedTabKey(candidate) !== identityKey
    )),
  ].slice(0, MAX_RECENTLY_CLOSED_TABS);
}

function getClosedTabKey(tab: OpenNoteTab) {
  if (isDraftNoteTab(tab)) {
    return `draft:${tab.draftId}`;
  }

  const identity = getSavedTabNoteIdentity(tab);
  return identity ? getNoteIdentityKey(identity) : `blank:${tab.tabId}`;
}

function navigationTargetKey(target: NoteNavigationTarget) {
  const note = target.note ? getSavedTabNoteIdentity(target.note) : null;
  return `${target.paneId}:${target.tabId}:${note ? getNoteIdentityKey(note) : ''}`;
}

function navigationTargetEquals(left: NoteNavigationTarget | null, right: NoteNavigationTarget | null) {
  return Boolean(left && right && navigationTargetKey(left) === navigationTargetKey(right));
}

function isValidNavigationTarget(state: Pick<NoteWorkspaceState, 'panes' | 'tabs'>, target: NoteNavigationTarget) {
  const pane = state.panes.find((candidate) => candidate.paneId === target.paneId);
  return Boolean(pane?.tabIds.includes(target.tabId) && state.tabs[target.tabId]);
}

function normalizeNavigationStack(state: Pick<NoteWorkspaceState, 'panes' | 'tabs'>, stack: NoteNavigationTarget[]) {
  const seen = new Set<string>();
  const targets: NoteNavigationTarget[] = [];

  for (const target of stack) {
    const key = navigationTargetKey(target);
    if (!seen.has(key) && isValidNavigationTarget(state, target)) {
      targets.push(target);
      seen.add(key);
    }
  }

  return targets.slice(0, MAX_NAVIGATION_STACK);
}

function pushNavigationTarget(stack: NoteNavigationTarget[], target: NoteNavigationTarget) {
  return [
    target,
    ...stack.filter((candidate) => !navigationTargetEquals(candidate, target)),
  ].slice(0, MAX_NAVIGATION_STACK);
}

function withNavigationHistory(previous: NoteWorkspaceState, next: NoteWorkspaceState) {
  const previousTarget = getActiveNavigationTarget(previous);
  const nextTarget = getActiveNavigationTarget(next);

  if (!previousTarget || !nextTarget || navigationTargetEquals(previousTarget, nextTarget)) {
    return next;
  }

  return {
    ...next,
    backStack: pushNavigationTarget(next.backStack, previousTarget),
    forwardStack: [],
  };
}

function activateNavigationTarget(state: NoteWorkspaceState, target: NoteNavigationTarget) {
  // A tab that turned to another note in place goes back to the note it showed, unless it now has
  // unsaved edits (they belong to the note it shows) or that note is open in another tab.
  const tab = state.tabs[target.tabId];
  const shown = getSavedTabNoteIdentity(tab);
  const wanted = target.note ? getSavedTabNoteIdentity(target.note) : null;
  if (wanted && shown && !noteIdentityMatches(shown, wanted)) {
    const elsewhere = getTabByNoteIdentity(state, wanted);
    if (elsewhere) {
      const pane = getTabPane(state, elsewhere.tabId);
      if (pane) return activateNavigationTarget(state, { paneId: pane.paneId, tabId: elsewhere.tabId });
    }
    if (!getTabDraft(state, tab) && target.note) {
      state = { ...state, tabs: { ...state.tabs, [target.tabId]: { ...target.note, tabId: target.tabId, preview: false } } };
    }
  }
  return normalizeState({
    ...state,
    activePaneId: target.paneId,
    panes: state.panes.map((pane) => pane.paneId === target.paneId
      ? { ...pane, activeTabId: target.tabId }
      : pane),
  });
}

export function navigateNoteWorkspace(state: NoteWorkspaceState, direction: 'back' | 'forward') {
  const currentTarget = getActiveNavigationTarget(state);
  if (!currentTarget) {
    return state;
  }

  const sourceStack = direction === 'back' ? state.backStack : state.forwardStack;
  const destinationStack = direction === 'back' ? state.forwardStack : state.backStack;
  const [target, ...remainingStack] = normalizeNavigationStack(state, sourceStack)
    .filter((candidate) => !navigationTargetEquals(candidate, currentTarget));

  if (!target) {
    return {
      ...state,
      backStack: direction === 'back' ? [] : state.backStack,
      forwardStack: direction === 'forward' ? [] : state.forwardStack,
    };
  }

  const next = activateNavigationTarget(state, target);
  // The tab kept the note it shows (it has unsaved edits there): nothing moved, so history stays.
  if (navigationTargetEquals(getActiveNavigationTarget(next), currentTarget)) return state;
  return {
    ...next,
    backStack: direction === 'back' ? remainingStack : pushNavigationTarget(destinationStack, currentTarget),
    forwardStack: direction === 'back' ? pushNavigationTarget(destinationStack, currentTarget) : remainingStack,
  };
}

export function openNoteTab(state: NoteWorkspaceState, note: NoteSummary, paneId = state.activePaneId) {
  const existingTab = getTabByNoteIdentity(state, note);
  if (existingTab) {
    // A new-tab page that only led to an already open note has done its job, as in a browser.
    const sourcePane = state.panes.find((candidate) => candidate.paneId === paneId) ?? getActivePane(state);
    const blankTabId = sourcePane.activeTabId && isBlankNoteTab(state.tabs[sourcePane.activeTabId]) ? sourcePane.activeTabId : null;
    const base = blankTabId ? closeNoteTab(state, blankTabId) : state;
    const pane = getTabPane(base, existingTab.tabId) ?? getActivePane(base);
    return selectNoteTab(base, pane.paneId, existingTab.tabId);
  }

  const pane = state.panes.find((candidate) => candidate.paneId === paneId) ?? getActivePane(state);
  const replaced = replaceActiveBlankTab(state, pane.paneId, createTabFromNote(note));
  if (replaced) {
    return withNavigationHistory(state, replaced);
  }

  const tab = createTabFromNote(note);
  const next = insertTabAfterActive(state, pane.paneId, tab);
  return withNavigationHistory(state, next);
}

export function isPreviewNoteTab(tab: OpenNoteTab | undefined | null): tab is SavedOpenNoteTab {
  return Boolean(tab && !isDraftNoteTab(tab) && !isBlankNoteTab(tab) && tab.preview);
}

/**
 * Opens a note from the sidebar in the pane's preview tab, replacing the note that tab showed, so
 * browsing does not leave a tab behind for every note looked at. A note already open in any tab is
 * shown there instead, and a preview tab holding unsaved edits is never replaced.
 */
export function openNotePreview(state: NoteWorkspaceState, note: NoteSummary, paneId = state.activePaneId) {
  if (getTabByNoteIdentity(state, note)) return openNoteTab(state, note, paneId);
  const pane = state.panes.find((candidate) => candidate.paneId === paneId) ?? getActivePane(state);
  const previewTabId = pane.tabIds.find((id) => isPreviewNoteTab(state.tabs[id]) && !getTabDraft(state, state.tabs[id]));
  const tab: SavedOpenNoteTab = { ...createTabFromNote(note, previewTabId), preview: true };
  if (previewTabId) {
    const next = normalizeState({
      ...state,
      tabs: { ...state.tabs, [previewTabId]: tab },
      panes: state.panes.map((candidate) => candidate.paneId === pane.paneId ? { ...candidate, activeTabId: previewTabId } : candidate),
      activePaneId: pane.paneId,
    });
    return withNavigationHistory(state, next);
  }
  const replaced = replaceActiveBlankTab(state, pane.paneId, tab);
  if (replaced) return withNavigationHistory(state, replaced);
  return withNavigationHistory(state, insertTabAfterActive(state, pane.paneId, tab));
}

/** Keeps a preview tab open: it stops being the one the next sidebar pick replaces. */
export function keepNoteTab(state: NoteWorkspaceState, tabId: string) {
  const tab = state.tabs[tabId];
  if (!isPreviewNoteTab(tab)) return state;
  const kept: SavedOpenNoteTab = { ...tab };
  delete kept.preview;
  return { ...state, tabs: { ...state.tabs, [tabId]: kept } };
}

/**
 * Shows a note in the pane's active tab instead of a new one: how a book's tab turns to a chapter.
 * Unsaved edits always stay with their note: a note with edits moves to a tab of its own (right
 * after this one) before this tab turns, and a note already open in another tab is taken over from
 * it, edits included. A tab holding no saved note opens a tab as usual.
 */
export function openNoteInPlace(
  state: NoteWorkspaceState,
  note: NoteSummary,
  paneId = state.activePaneId,
  /** The tab to turn, wherever it is; it defaults to the pane's active tab. */
  targetTabId?: string,
) {
  const targetPane = targetTabId ? state.panes.find((candidate) => candidate.tabIds.includes(targetTabId)) : undefined;
  // The tab closed while the note was being found: open the note as any other.
  if (targetTabId && !targetPane) return openNoteTab(state, note);
  const pane = targetPane ?? state.panes.find((candidate) => candidate.paneId === paneId) ?? getActivePane(state);
  const tabId = targetTabId ?? pane.activeTabId;
  const tab = tabId ? state.tabs[tabId] : null;
  const shown = getSavedTabNoteIdentity(tab);
  if (!tabId || !tab || !shown) return openNoteTab(state, note, pane.paneId);
  if (noteIdentityMatches(shown, note)) return state;

  let tabs = { ...state.tabs };
  let panes = state.panes;

  // The note shown now keeps its edits in a tab of its own, beside this one, unless another tab shows it.
  const shownElsewhere = Object.values(tabs).some((candidate) => candidate.tabId !== tabId && getDraftKey(candidate) === getDraftKey(tab));
  if (getTabDraft(state, tab) && !shownElsewhere) {
    const keptTab = { ...tab, tabId: createTabId() };
    tabs[keptTab.tabId] = keptTab;
    panes = panes.map((candidate) => candidate.paneId === pane.paneId
      ? { ...candidate, tabIds: candidate.tabIds.flatMap((id) => (id === tabId ? [id, keptTab.tabId] : [id])) }
      : candidate);
  }

  // A note open in another tab moves here. Blank and draft tabs carry no
  // saved identity, so only a saved tab can match; naming the exclusions narrows the type.
  const other = Object.values(tabs).find((candidate): candidate is SavedOpenNoteTab =>
    candidate.tabId !== tabId
    && candidate.kind !== 'blank'
    && candidate.kind !== 'draft'
    && noteIdentityMatches(getSavedTabNoteIdentity(candidate), note));
  if (other) {
    delete tabs[other.tabId];
    panes = panes.map((candidate) => {
      if (!candidate.tabIds.includes(other.tabId)) return candidate;
      const closedIndex = candidate.tabIds.indexOf(other.tabId);
      const tabIds = candidate.tabIds.filter((id) => id !== other.tabId);
      return {
        ...candidate,
        tabIds,
        activeTabId: candidate.activeTabId === other.tabId ? tabIds[Math.min(closedIndex, tabIds.length - 1)] ?? null : candidate.activeTabId,
      };
    });
  }

  tabs = { ...tabs, [tabId]: other ? { ...other, tabId, preview: false } : createTabFromNote(note, tabId) };
  const next = normalizeState({
    ...state,
    tabs,
    panes: panes.map((candidate) => candidate.paneId === pane.paneId ? { ...candidate, activeTabId: tabId } : candidate),
    activePaneId: pane.paneId,
  });
  return withNavigationHistory(state, next);
}

function normalizeOpenDraftNoteOptions(options?: string | OpenDraftNoteOptions): OpenDraftNoteOptions {
  return typeof options === 'string' ? { paneId: options } : options ?? {};
}

export function openDraftNoteTab(state: NoteWorkspaceState, options?: string | OpenDraftNoteOptions) {
  const draftOptions = normalizeOpenDraftNoteOptions(options);
  const paneId = draftOptions.paneId ?? state.activePaneId;
  const pane = state.panes.find((candidate) => candidate.paneId === paneId) ?? getActivePane(state);
  const tab = createDraftTab();
  const draftTitle = draftOptions.title?.trim() || tab.title;
  const draftEntry = {
    title: draftTitle,
    content: draftOptions.content ?? '',
  };
  const replaced = replaceActiveBlankTab(state, pane.paneId, tab);
  const base = replaced ?? insertTabAfterActive(state, pane.paneId, tab);
  const withDraft = { ...base, drafts: { ...base.drafts, [`draft:${tab.draftId}`]: draftEntry } };
  return withNavigationHistory(state, withDraft);
}

/** How a tab shows its note, from a saved layout too, where it may be anything. */
function getTabView({ view, viewStates }: NoteTabView): NoteTabView {
  return {
    ...(typeof view === 'string' ? { view } : {}),
    ...(viewStates && typeof viewStates === 'object' && !Array.isArray(viewStates) ? { viewStates } : {}),
  };
}

/** Shows a tab's note in a plugin's view, or with `null` in the editor. */
export function showNoteTabView(state: NoteWorkspaceState, tabId: string, viewId: string | null): NoteWorkspaceState {
  const tab = state.tabs[tabId];
  if (!tab || isBlankNoteTab(tab) || (tab.view ?? null) === viewId) return state;
  return { ...state, tabs: { ...state.tabs, [tabId]: { ...tab, view: viewId ?? undefined } } };
}

/** Keeps what a view wants to find again in this tab. */
export function setNoteTabViewState(state: NoteWorkspaceState, tabId: string, viewId: string, viewState: unknown): NoteWorkspaceState {
  const tab = state.tabs[tabId];
  if (!tab || isBlankNoteTab(tab)) return state;
  return { ...state, tabs: { ...state.tabs, [tabId]: { ...tab, viewStates: { ...tab.viewStates, [viewId]: viewState } } } };
}

/** Turns every tab showing a new draft into a tab of the note it was saved as. */
/** The editor joins lines with \n, and a note keeps the line endings it had. */
function isSameDraft(one: NoteDocumentDraft, other: NoteDocumentDraft) {
  const linesOf = ({ content }: NoteDocumentDraft) => content.replace(/\r\n?/g, '\n');
  return one.title === other.title && linesOf(one) === linesOf(other);
}

export function materializeDraftNoteTab(state: NoteWorkspaceState, draftId: string, note: NoteSummary, submittedDraft?: NoteDocumentDraft) {
  const draftTabs = Object.values(state.tabs).filter((tab): tab is DraftOpenNoteTab => isDraftNoteTab(tab) && tab.draftId === draftId);
  if (draftTabs.length === 0) {
    return state;
  }

  const tabs = { ...state.tabs };
  for (const tab of draftTabs) {
    tabs[tab.tabId] = { ...createTabFromNote(note, tab.tabId), ...getTabView(tab), createdFromDraftId: draftId };
  }

  const drafts = { ...state.drafts };
  const currentDraft = getTabDraft(state, draftTabs[0]);
  if (submittedDraft && currentDraft && !isSameDraft(currentDraft, submittedDraft)) {
    drafts[toDraftKey(note)] = {
      ...currentDraft,
      title: currentDraft.title === submittedDraft.title ? getTabTitle(note) : currentDraft.title,
      baseTitle: getTabTitle(note),
      baseContent: submittedDraft.content,
      baseRevision: getLocalRevision(note),
    };
  }

  // The new draft's own entry goes: no tab shows it any more.
  return normalizeState({ ...state, tabs, drafts });
}

/**
 * Identifies the editor a tab shows. It changes when the tab turns to another note, so the editor
 * starts fresh there, but not when the tab's draft is saved as a note: the same text stays in the
 * same editor, with its focus, selection and undo history.
 */
export function getNoteTabEditorKey(tab: OpenNoteTab) {
  if (isBlankNoteTab(tab)) return `${tab.tabId}:`;
  if (isDraftNoteTab(tab)) return `${tab.tabId}:draft:${tab.draftId}`;
  if (tab.createdFromDraftId) return `${tab.tabId}:draft:${tab.createdFromDraftId}`;
  return `${tab.tabId}:${getNoteIdentityKey(toTabNoteIdentity(tab))}`;
}

export function selectNoteTab(state: NoteWorkspaceState, paneId: string, tabId: string) {
  if (!state.tabs[tabId]) {
    return state;
  }

  const next = normalizeState({
    ...state,
    panes: state.panes.map((pane) => pane.paneId === paneId && pane.tabIds.includes(tabId)
      ? { ...pane, activeTabId: tabId }
      : pane),
    activePaneId: paneId,
  });
  return withNavigationHistory(state, next);
}

export function reorderNoteTab(state: NoteWorkspaceState, paneId: string, tabId: string, overTabId: string) {
  const pane = state.panes.find((candidate) => candidate.paneId === paneId);
  if (!pane) return state;
  const from = pane.tabIds.indexOf(tabId);
  const to = pane.tabIds.indexOf(overTabId);
  if (from < 0 || to < 0 || from === to) return state;
  const tabIds = [...pane.tabIds];
  tabIds.splice(to, 0, tabIds.splice(from, 1)[0]);
  return {
    ...state,
    panes: state.panes.map((candidate) => candidate === pane ? { ...pane, tabIds } : candidate),
  };
}

export function focusNotePane(state: NoteWorkspaceState, paneId: string) {
  // Moving to another pane leaves zoom, so that pane can be seen.
  const next = state.panes.some((pane) => pane.paneId === paneId)
    ? { ...state, activePaneId: paneId, zoomedPaneId: state.zoomedPaneId === paneId ? state.zoomedPaneId : null }
    : state;
  return withNavigationHistory(state, next);
}

export function closeNoteTab(state: NoteWorkspaceState, tabId: string) {
  if (!state.tabs[tabId]) {
    return state;
  }

  const tabs = { ...state.tabs };
  const closedTab = tabs[tabId];
  delete tabs[tabId];

  const panes = state.panes.map((pane) => {
    if (!pane.tabIds.includes(tabId)) {
      return pane;
    }

    const closedIndex = pane.tabIds.indexOf(tabId);
    const tabIds = pane.tabIds.filter((candidate) => candidate !== tabId);
    const nextActiveTabId = pane.activeTabId === tabId
      ? tabIds[Math.min(closedIndex, tabIds.length - 1)] ?? null
      : pane.activeTabId;
    return { ...pane, tabIds, activeTabId: nextActiveTabId };
  });

  return normalizeState({
    ...state,
    tabs,
    panes,
    recentlyClosedTabs: pushRecentlyClosedTab(state, closedTab),
  });
}

export function closeOtherNoteTabs(state: NoteWorkspaceState, paneId: string, keepTabId: string) {
  const targetPane = state.panes.find((pane) => pane.paneId === paneId);
  if (!state.tabs[keepTabId] || !targetPane?.tabIds.includes(keepTabId)) {
    return state;
  }

  const closingTabIds = new Set(targetPane.tabIds.filter((tabId) => tabId !== keepTabId));
  const recentlyClosedTabs = targetPane.tabIds
    .filter((tabId) => closingTabIds.has(tabId))
    .map((tabId) => state.tabs[tabId])
    .filter((tab): tab is OpenNoteTab => Boolean(tab))
    .reduce((nextRecentlyClosedTabs, tab) => pushRecentlyClosedTab({ ...state, recentlyClosedTabs: nextRecentlyClosedTabs }, tab), state.recentlyClosedTabs);
  const tabs = Object.fromEntries(
    Object.entries(state.tabs).filter(([tabId]) => !closingTabIds.has(tabId)),
  );

  return normalizeState({
    ...state,
    tabs,
    panes: state.panes.map((pane) => pane.paneId === paneId
      ? { ...pane, tabIds: [keepTabId], activeTabId: keepTabId }
      : pane),
    activePaneId: paneId,
    recentlyClosedTabs,
  });
}

export function closeTabsToRight(state: NoteWorkspaceState, paneId: string, tabId: string) {
  const targetPane = state.panes.find((pane) => pane.paneId === paneId);
  const tabIndex = targetPane?.tabIds.indexOf(tabId) ?? -1;
  if (!targetPane || tabIndex < 0) {
    return state;
  }

  const closingTabIds = new Set(targetPane.tabIds.slice(tabIndex + 1));
  if (closingTabIds.size === 0) {
    return state;
  }

  const recentlyClosedTabs = targetPane.tabIds
    .filter((candidate) => closingTabIds.has(candidate))
    .map((candidate) => state.tabs[candidate])
    .filter((tab): tab is OpenNoteTab => Boolean(tab))
    .reduce((nextRecentlyClosedTabs, tab) => pushRecentlyClosedTab({ ...state, recentlyClosedTabs: nextRecentlyClosedTabs }, tab), state.recentlyClosedTabs);
  const tabs = Object.fromEntries(
    Object.entries(state.tabs).filter(([candidate]) => !closingTabIds.has(candidate)),
  );

  return normalizeState({
    ...state,
    tabs,
    panes: state.panes.map((pane) => pane.paneId === paneId
      ? { ...pane, tabIds: pane.tabIds.filter((candidate) => !closingTabIds.has(candidate)) }
      : pane),
    recentlyClosedTabs,
  });
}

export function closeTabsByNoteIdentity(state: NoteWorkspaceState, note: NoteIdentity) {
  const identityKey = getNoteIdentityKey(note);
  const closed = Object.values(state.tabs)
    .filter((tab) => {
      const tabIdentity = getSavedTabNoteIdentity(tab);
      return tabIdentity ? getNoteIdentityKey(tabIdentity) === identityKey : false;
    })
    .reduce((nextState, tab) => closeNoteTab(nextState, tab.tabId), state);
  return {
    ...closed,
    recentlyClosedTabs: closed.recentlyClosedTabs.filter((tab) => (
      getSavedTabNoteIdentity(tab)
        ? getNoteIdentityKey(getSavedTabNoteIdentity(tab) as NoteIdentity) !== identityKey
        : true
    )),
  };
}

export function openBlankNoteTab(state: NoteWorkspaceState, paneId = state.activePaneId) {
  const targetPane = state.panes.find((pane) => pane.paneId === paneId) ?? getActivePane(state);
  const tab = createBlankTab();
  const next = insertTabAfterActive(state, targetPane.paneId, tab);
  return withNavigationHistory(state, next);
}

export function duplicateActiveNoteTab(state: NoteWorkspaceState, paneId = state.activePaneId) {
  const activePane = state.panes.find((pane) => pane.paneId === paneId) ?? getActivePane(state);
  const activeTabId = activePane.activeTabId;
  const activeTab = activeTabId ? state.tabs[activeTabId] : null;
  if (!activeTab || !activeTabId) {
    return state;
  }

  if (isBlankNoteTab(activeTab)) {
    return openBlankNoteTab(state, activePane.paneId);
  }

  const duplicateTab = { ...activeTab, tabId: createTabId() };
  const activeIndex = activePane.tabIds.indexOf(activeTabId);
  const nextTabIds = activeIndex >= 0
    ? [
      ...activePane.tabIds.slice(0, activeIndex + 1),
      duplicateTab.tabId,
      ...activePane.tabIds.slice(activeIndex + 1),
    ]
    : [...activePane.tabIds, duplicateTab.tabId];

  const next = normalizeState({
    ...state,
    tabs: {
      ...state.tabs,
      [duplicateTab.tabId]: duplicateTab,
    },
    panes: state.panes.map((pane) => pane.paneId === activePane.paneId
      ? { ...pane, tabIds: nextTabIds, activeTabId: duplicateTab.tabId }
      : pane),
    activePaneId: activePane.paneId,
  });
  return withNavigationHistory(state, next);
}

export function reopenLastClosedTab(state: NoteWorkspaceState) {
  const [lastClosedTab, ...remainingClosedTabs] = state.recentlyClosedTabs;
  if (!lastClosedTab) {
    return state;
  }

  const pane = getActivePane(state);
  const reopenedTab = { ...lastClosedTab, tabId: createTabId() };
  const next = normalizeState({
    ...state,
    tabs: {
      ...state.tabs,
      [reopenedTab.tabId]: reopenedTab,
    },
    panes: state.panes.map((candidate) => candidate.paneId === pane.paneId
      ? {
        ...candidate,
        tabIds: [...candidate.tabIds, reopenedTab.tabId],
        activeTabId: reopenedTab.tabId,
      }
      : candidate),
    activePaneId: pane.paneId,
    recentlyClosedTabs: remainingClosedTabs,
  });
  return withNavigationHistory(state, next);
}

/**
 * Opens the active tab in a new pane beside the target pane. A tab alone in its pane is copied,
 * so neither pane is left empty; otherwise it moves.
 */
export function splitActivePane(state: NoteWorkspaceState, direction: PaneDirection, paneId = state.activePaneId) {
  const activePane = state.panes.find((pane) => pane.paneId === paneId) ?? getActivePane(state);
  const activeTabId = activePane?.activeTabId;
  if (!activePane || !activeTabId || state.panes.length >= MAX_PANES) {
    return state;
  }

  const nextPane = createInitialPane();
  const layout = splitLayoutPane(state.layout, activePane.paneId, nextPane.paneId, direction);
  if (activePane.tabIds.length === 1) {
    const sourceTab = state.tabs[activeTabId];
    const clonedTab = { ...sourceTab, tabId: createTabId() };
    const next = normalizeState({
      ...state,
      tabs: {
        ...state.tabs,
        [clonedTab.tabId]: clonedTab,
      },
      panes: [...state.panes, { ...nextPane, tabIds: [clonedTab.tabId], activeTabId: clonedTab.tabId }],
      layout,
      zoomedPaneId: null,
      activePaneId: nextPane.paneId,
    });
    return withNavigationHistory(state, next);
  }

  const next = normalizeState({
    ...state,
    panes: [
      ...state.panes.map((pane) => pane.paneId === activePane.paneId
        ? { ...pane, tabIds: pane.tabIds.filter((tabId) => tabId !== activeTabId) }
        : pane),
      { ...nextPane, tabIds: [activeTabId], activeTabId },
    ],
    layout,
    zoomedPaneId: null,
    activePaneId: nextPane.paneId,
  });
  return withNavigationHistory(state, next);
}

export function splitActiveTabRight(state: NoteWorkspaceState, paneId = state.activePaneId) {
  return splitActivePane(state, 'right', paneId);
}

function insertTabIdAt(tabIds: readonly string[], tabId: string, overTabId?: string) {
  const next = [...tabIds];
  const insertAt = overTabId ? next.indexOf(overTabId) : -1;
  if (insertAt >= 0) {
    next.splice(insertAt, 0, tabId);
  } else {
    next.push(tabId);
  }
  return next;
}

/**
 * Moves or copies a tab into the target pane, optionally before a specific tab in that pane.
 * Dragging onto a tab in the same pane without `copy` delegates to in-pane reordering.
 */
export function moveNoteTabToPane(
  state: NoteWorkspaceState,
  tabId: string,
  targetPaneId: string,
  options: { overTabId?: string; copy?: boolean } = {},
) {
  const sourceTab = state.tabs[tabId];
  const sourcePane = getTabPane(state, tabId);
  const targetPane = state.panes.find((candidate) => candidate.paneId === targetPaneId);
  if (!sourceTab || !sourcePane || !targetPane) {
    return state;
  }

  const { overTabId, copy = false } = options;

  if (!copy && sourcePane.paneId === targetPane.paneId) {
    if (overTabId) {
      return reorderNoteTab(state, targetPane.paneId, tabId, overTabId);
    }
    const withoutTab = targetPane.tabIds.filter((candidate) => candidate !== tabId);
    const reordered = [...withoutTab, tabId];
    if (reordered.every((candidate, index) => candidate === targetPane.tabIds[index])) {
      return state;
    }
    return {
      ...state,
      panes: state.panes.map((pane) => (
        pane.paneId === targetPane.paneId ? { ...pane, tabIds: reordered } : pane
      )),
    };
  }

  if (copy) {
    const clonedTab = { ...sourceTab, tabId: createTabId() };
    const next = normalizeState({
      ...state,
      tabs: {
        ...state.tabs,
        [clonedTab.tabId]: clonedTab,
      },
      panes: state.panes.map((pane) => pane.paneId === targetPane.paneId
        ? {
          ...pane,
          tabIds: insertTabIdAt(pane.tabIds, clonedTab.tabId, overTabId),
          activeTabId: clonedTab.tabId,
        }
        : pane),
      activePaneId: targetPane.paneId,
      zoomedPaneId: state.zoomedPaneId === targetPane.paneId ? state.zoomedPaneId : null,
    });
    return withNavigationHistory(state, next);
  }

  const next = normalizeState({
    ...state,
    panes: state.panes.map((pane) => {
      if (pane.paneId === sourcePane.paneId) {
        const closedIndex = pane.tabIds.indexOf(tabId);
        const tabIds = pane.tabIds.filter((candidate) => candidate !== tabId);
        const activeTabId = pane.activeTabId === tabId
          ? tabIds[Math.min(closedIndex, tabIds.length - 1)] ?? null
          : pane.activeTabId;
        return { ...pane, tabIds, activeTabId };
      }

      if (pane.paneId === targetPane.paneId) {
        const filtered = pane.tabIds.filter((candidate) => candidate !== tabId);
        return {
          ...pane,
          tabIds: insertTabIdAt(filtered, tabId, overTabId),
          activeTabId: tabId,
        };
      }

      return pane;
    }),
    activePaneId: targetPane.paneId,
    zoomedPaneId: state.zoomedPaneId === targetPane.paneId ? state.zoomedPaneId : null,
  });
  return withNavigationHistory(state, next);
}

/**
 * Splits a pane or the outer workspace perimeter by dropping a dragged tab.
 * Moves the tab unless `copy` is requested or moving it would leave a lone pane without a partner.
 */
export function splitPaneWithTab(
  state: NoteWorkspaceState,
  tabId: string,
  target: { paneId?: string; edge?: boolean; direction: PaneDirection },
  options: { copy?: boolean } = {},
) {
  const sourceTab = state.tabs[tabId];
  const sourcePane = getTabPane(state, tabId);
  if (!sourceTab || !sourcePane || state.panes.length >= MAX_PANES) {
    return state;
  }

  const anchorPaneId = target.paneId ?? sourcePane.paneId;
  if (!target.edge && !state.panes.some((pane) => pane.paneId === anchorPaneId)) {
    return state;
  }

  const shouldCopy = Boolean(options.copy)
    || (sourcePane.tabIds.length === 1 && (target.edge ? state.panes.length === 1 : anchorPaneId === sourcePane.paneId));

  const nextPane = createInitialPane();
  const layout = target.edge
    ? splitLayoutAtEdge(state.layout, nextPane.paneId, target.direction)
    : splitLayoutPane(state.layout, anchorPaneId, nextPane.paneId, target.direction);

  if (shouldCopy) {
    const clonedTab = { ...sourceTab, tabId: createTabId() };
    const next = normalizeState({
      ...state,
      tabs: {
        ...state.tabs,
        [clonedTab.tabId]: clonedTab,
      },
      panes: [...state.panes, { ...nextPane, tabIds: [clonedTab.tabId], activeTabId: clonedTab.tabId }],
      layout,
      zoomedPaneId: null,
      activePaneId: nextPane.paneId,
    });
    return withNavigationHistory(state, next);
  }

  const next = normalizeState({
    ...state,
    panes: [
      ...state.panes.map((pane) => {
        if (pane.paneId !== sourcePane.paneId) return pane;
        const closedIndex = pane.tabIds.indexOf(tabId);
        const tabIds = pane.tabIds.filter((candidate) => candidate !== tabId);
        const activeTabId = pane.activeTabId === tabId
          ? tabIds[Math.min(closedIndex, tabIds.length - 1)] ?? null
          : pane.activeTabId;
        return { ...pane, tabIds, activeTabId };
      }),
      { ...nextPane, tabIds: [tabId], activeTabId: tabId },
    ],
    layout,
    zoomedPaneId: null,
    activePaneId: nextPane.paneId,
  });
  return withNavigationHistory(state, next);
}

/** Where a note dragged in from the sidebar lands: into a pane (before a tab, or after its active one), or a new split. */
export type NoteDropTarget =
  | { kind: 'pane'; paneId: string; overTabId?: string }
  | { kind: 'split'; paneId?: string; edge?: boolean; direction: PaneDirection };

/**
 * Opens a note where it was dropped, as a kept tab rather than a preview. A pane that already
 * shows the note just selects that tab; one on a new-tab page shows the note there instead. The
 * note may already be open in another pane: a drop asks for it here, as copying a tab does.
 */
export function openNoteAtDropTarget(state: NoteWorkspaceState, note: NoteSummary, target: NoteDropTarget) {
  if (target.kind === 'split') {
    if (state.panes.length >= MAX_PANES) return state;
    if (!target.edge && !state.panes.some((pane) => pane.paneId === target.paneId)) return state;
    const tab = createTabFromNote(note);
    const nextPane = createInitialPane();
    const layout = target.edge || !target.paneId
      ? splitLayoutAtEdge(state.layout, nextPane.paneId, target.direction)
      : splitLayoutPane(state.layout, target.paneId, nextPane.paneId, target.direction);
    const next = normalizeState({
      ...state,
      tabs: { ...state.tabs, [tab.tabId]: tab },
      panes: [...state.panes, { ...nextPane, tabIds: [tab.tabId], activeTabId: tab.tabId }],
      layout,
      zoomedPaneId: null,
      activePaneId: nextPane.paneId,
    });
    return withNavigationHistory(state, next);
  }

  const pane = state.panes.find((candidate) => candidate.paneId === target.paneId);
  if (!pane) return state;
  const existingTabId = pane.tabIds.find((tabId) => {
    const identity = getSavedTabNoteIdentity(state.tabs[tabId]);
    return identity ? noteIdentityMatches(identity, note) : false;
  });
  if (existingTabId) {
    return selectNoteTab(isPreviewNoteTab(state.tabs[existingTabId]) ? keepNoteTab(state, existingTabId) : state, pane.paneId, existingTabId);
  }
  const tab = createTabFromNote(note);
  const replaced = target.overTabId ? null : replaceActiveBlankTab(state, pane.paneId, tab);
  if (replaced) return withNavigationHistory(state, { ...replaced, zoomedPaneId: state.zoomedPaneId === pane.paneId ? state.zoomedPaneId : null });
  const inserted = target.overTabId
    ? normalizeState({
      ...state,
      tabs: { ...state.tabs, [tab.tabId]: tab },
      panes: state.panes.map((candidate) => candidate.paneId === pane.paneId
        ? { ...candidate, tabIds: insertTabIdAt(candidate.tabIds, tab.tabId, target.overTabId), activeTabId: tab.tabId }
        : candidate),
      activePaneId: pane.paneId,
    })
    : insertTabAfterActive(state, pane.paneId, tab);
  return withNavigationHistory(state, { ...inserted, zoomedPaneId: state.zoomedPaneId === pane.paneId ? state.zoomedPaneId : null });
}

/** Moves the active tab of the target pane to the next pane in reading order, wrapping around. */
export function moveActiveTabToOtherPane(state: NoteWorkspaceState, paneId = state.activePaneId) {
  const activePane = state.panes.find((pane) => pane.paneId === paneId) ?? getActivePane(state);
  const activeTabId = activePane?.activeTabId;
  const order = layoutPaneIds(state.layout);
  const targetPaneId = order.length > 1 ? order[(order.indexOf(activePane?.paneId ?? '') + 1) % order.length] : null;
  if (!activePane || !activeTabId || !targetPaneId || targetPaneId === activePane.paneId) {
    return state;
  }

  return moveNoteTabToPane(state, activeTabId, targetPaneId);
}

/** Applies the sizes one split reports, keyed by each child's panel id. */
export function resizeNoteSplit(state: NoteWorkspaceState, splitId: string, sizes: Record<string, number>) {
  return { ...state, layout: resizeLayoutSplit(state.layout, splitId, sizes) };
}

export function equalizeNotePanes(state: NoteWorkspaceState) {
  return { ...state, layout: equalizeLayout(state.layout) };
}

export function equalizeNoteSplit(state: NoteWorkspaceState, splitId: string) {
  const layout = equalizeLayoutSplit(state.layout, splitId);
  return layout === state.layout ? state : { ...state, layout };
}

export function focusAdjacentPane(state: NoteWorkspaceState, direction: 'next' | 'previous') {
  const order = layoutPaneIds(state.layout);
  if (order.length <= 1) {
    return state;
  }

  const currentIndex = Math.max(0, order.indexOf(state.activePaneId));
  const nextIndex = direction === 'next'
    ? (currentIndex + 1) % order.length
    : (currentIndex - 1 + order.length) % order.length;

  return focusNotePane(state, order[nextIndex]);
}

export function focusPaneInDirection(state: NoteWorkspaceState, direction: PaneDirection) {
  const paneId = paneInDirection(state.layout, state.activePaneId, direction);
  return paneId ? focusNotePane(state, paneId) : state;
}

/** The target pane fills the editor area, or the others come back. One pane has nothing to zoom from. */
export function toggleNotePaneZoom(state: NoteWorkspaceState, paneId = state.activePaneId) {
  if (state.panes.length <= 1) return state;
  if (state.zoomedPaneId) {
    return { ...state, zoomedPaneId: null };
  }
  const targetPaneId = state.panes.some((pane) => pane.paneId === paneId) ? paneId : state.activePaneId;
  return { ...state, zoomedPaneId: targetPaneId, activePaneId: targetPaneId };
}

/**
 * Steps through every tab as one sequence, pane by pane in reading order: past the end of a pane it
 * continues into the next pane, and past the last tab it wraps to the first.
 */
export function focusAdjacentTab(state: NoteWorkspaceState, direction: 'next' | 'previous') {
  const sequence = layoutPaneIds(state.layout).flatMap((paneId) => (
    state.panes.find((pane) => pane.paneId === paneId)?.tabIds.map((tabId) => ({ paneId, tabId })) ?? []
  ));
  if (sequence.length <= 1) {
    return state;
  }

  const activePane = getActivePane(state);
  const currentIndex = Math.max(0, sequence.findIndex((entry) => (
    entry.paneId === activePane?.paneId && entry.tabId === activePane.activeTabId
  )));
  const next = sequence[direction === 'next'
    ? (currentIndex + 1) % sequence.length
    : (currentIndex - 1 + sequence.length) % sequence.length];

  return selectNoteTab(state, next.paneId, next.tabId);
}

export function updateNoteTabDraft(state: NoteWorkspaceState, tabId: string, draft: NoteDocumentDraft) {
  const key = getDraftKey(state.tabs[tabId]);
  if (key === null) {
    return state;
  }

  // Changing a preview tab's note keeps the tab; a draft equal to what was saved changes nothing.
  const edited = draft.content !== draft.baseContent || draft.title !== draft.baseTitle;
  const next = {
    ...state,
    drafts: {
      ...state.drafts,
      [key]: draft,
    },
  };
  return edited ? keepNoteTab(next, tabId) : next;
}

export type SavedNoteDocument = { title: string; content: string; baseRevision?: string | null };

function replaceFirst(content: string, search: string, replacement: string) {
  const index = content.indexOf(search);
  return index < 0 ? null : content.slice(0, index) + replacement + content.slice(index + search.length);
}

/**
 * Replaces one exact placeholder in the draft a tab shows, keeping everything else the
 * user typed. Without a draft, a saved document that still holds the
 * placeholder becomes a new draft. Otherwise the state is returned unchanged.
 */
export function replaceNoteTabPlaceholder(
  state: NoteWorkspaceState,
  tabId: string,
  placeholder: string,
  replacement: string,
  savedDocument?: SavedNoteDocument,
) {
  const draft = getTabDraft(state, state.tabs[tabId]);
  if (draft) {
    const content = replaceFirst(draft.content, placeholder, replacement);
    return content === null ? state : updateNoteTabDraft(state, tabId, { ...draft, content });
  }

  const content = savedDocument ? replaceFirst(savedDocument.content, placeholder, replacement) : null;
  if (!savedDocument || content === null) return state;
  return updateNoteTabDraft(state, tabId, {
    title: savedDocument.title,
    content,
    baseTitle: savedDocument.title,
    baseContent: savedDocument.content,
    ...(savedDocument.baseRevision ? { baseRevision: savedDocument.baseRevision } : {}),
  });
}

export function getTabByDraftKey(state: NoteWorkspaceState, draftKey: string) {
  return Object.values(state.tabs).find((tab) => getDraftKey(tab) === draftKey);
}

/** Takes in unsaved text that changed in another window. */
export function showSharedDraft(state: NoteWorkspaceState, draftKey: string, draft: NoteDocumentDraft) {
  const tab = getTabByDraftKey(state, draftKey);
  return tab ? updateNoteTabDraft(state, tab.tabId, draft) : state;
}

/** Drops unsaved text that was discarded in another window. */
export function clearSharedDraft(state: NoteWorkspaceState, draftKey: string) {
  const tab = getTabByDraftKey(state, draftKey);
  return tab ? clearNoteTabDraft(state, tab.tabId) : state;
}

export function clearNoteTabDraft(state: NoteWorkspaceState, tabId: string) {
  const key = getDraftKey(state.tabs[tabId]);
  if (key === null || !state.drafts[key]) {
    return state;
  }

  const drafts = { ...state.drafts };
  delete drafts[key];
  return { ...state, drafts };
}

/**
 * Takes a finished save into the note's draft and tabs. The draft goes when it is what was saved;
 * text typed since stays, now based on the saved text.
 */
export function reconcileSavedNote(
  state: NoteWorkspaceState,
  { identity, submittedDraft, note }: { identity: NoteIdentity; submittedDraft: NoteDocumentDraft; note: NoteSummary },
) {
  const matching = savedTabsOf(state, identity);
  if (matching.length === 0) {
    return state;
  }

  const key = toDraftKey(identity);
  const drafts = { ...state.drafts };
  const currentDraft = drafts[key];
  if (currentDraft && isSameDraft(currentDraft, submittedDraft)) {
    delete drafts[key];
  } else if (currentDraft) {
    drafts[key] = {
      ...currentDraft,
      baseTitle: submittedDraft.title,
      baseContent: submittedDraft.content,
      baseRevision: getLocalRevision(note) ?? currentDraft.baseRevision,
    };
  }

  return { ...state, drafts, tabs: withNoteSummary(state.tabs, matching, note, getLocalRevision(note)) };
}

function savedTabsOf(state: NoteWorkspaceState, identity: NoteIdentity) {
  return Object.values(state.tabs).filter((tab): tab is SavedOpenNoteTab => (
    noteIdentityMatches(getSavedTabNoteIdentity(tab), identity)
  ));
}

function withNoteSummary(tabs: NoteWorkspaceState['tabs'], matching: SavedOpenNoteTab[], note: NoteSummary, localRevision: string | undefined) {
  return {
    ...tabs,
    ...Object.fromEntries(matching.map((tab) => [tab.tabId, {
      ...tab,
      title: getTabTitle(note),
      shortId: note.shortId || tab.shortId,
      updatedAtMillis: note.updatedAtMillis,
      localRevision: localRevision ?? tab.localRevision,
    }])),
  };
}

export function syncNoteTabSummary(state: NoteWorkspaceState, note: NoteSummary) {
  const matching = savedTabsOf(state, note);
  if (!matching.length) return state;
  const key = toDraftKey(note);
  const draft = state.drafts[key];
  const renamedFile = getLocalRevision(note) && matching.some((tab) => tab.shortId !== note.shortId);
  const drafts = renamedFile && typeof draft?.baseTitle === 'string'
    ? {
      ...state.drafts,
      [key]: {
        ...draft,
        title: draft.title === draft.baseTitle ? getTabTitle(note) : draft.title,
        baseTitle: getTabTitle(note),
      },
    }
    : state.drafts;
  const savedLocalRevision = note.content !== null ? getLocalRevision(note) : undefined;
  return { ...state, drafts, tabs: withNoteSummary(state.tabs, matching, note, savedLocalRevision) };
}

/** `isStoredHere` says which unsaved text is stored with the tabs. The rest is kept by the main process. */
export function toPersistedNoteWorkspaceLayout(state: NoteWorkspaceState, isStoredHere: (draftKey: string) => boolean = () => true): PersistedNoteWorkspaceLayout {
  const meaningfulDrafts = Object.fromEntries(Object.values(state.tabs).flatMap((tab) => {
    const draft = getTabDraft(state, tab);
    if (!draft) return [];
    const meaningful = isDraftNoteTab(tab)
      ? isMeaningfulDraft(draft)
      : draft.title !== draft.baseTitle || draft.content !== draft.baseContent;
    return meaningful ? [[tab.tabId, draft]] : [];
  }));
  const persistedTabs = Object.fromEntries(
    Object.entries(state.tabs).filter(([tabId, tab]) => (
      !isBlankNoteTab(tab)
      && (!isDraftNoteTab(tab) || Boolean(meaningfulDrafts[tabId]))
    )),
  );
  const panes = state.panes.map((pane) => {
    const tabIds = pane.tabIds.filter((tabId) => persistedTabs[tabId]);
    return {
      ...pane,
      tabIds,
      activeTabId: pane.activeTabId && persistedTabs[pane.activeTabId]
        ? pane.activeTabId
        : tabIds[0] ?? null,
    };
  });

  return {
    version: 3,
    scopeKey: state.scopeKey,
    tabs: persistedTabs,
    drafts: Object.fromEntries(Object.entries(meaningfulDrafts).filter(([tabId]) => isStoredHere(getDraftKey(state.tabs[tabId])!))),
    panes,
    layout: state.layout,
    activePaneId: panes.some((pane) => pane.paneId === state.activePaneId)
      ? state.activePaneId
      : panes[0]?.paneId ?? 'note-pane-primary',
  };
}

/** Earlier versions stored more than the hash of a Local Vault's note. */
function readStoredRevision(value: unknown): string | undefined {
  const revision = typeof value === 'object' && value !== null && 'contentHash' in value ? value.contentHash : value;
  return typeof revision === 'string' ? revision : undefined;
}

function normalizePersistedDraft(value: unknown): NoteDocumentDraft | null {
  if (!value || typeof value !== 'object') return null;
  const draft = value as Partial<NoteDocumentDraft>;
  if (typeof draft.title !== 'string' || typeof draft.content !== 'string') return null;
  const baseRevision = readStoredRevision(draft.baseRevision);
  return {
    title: draft.title,
    content: draft.content,
    ...(typeof draft.baseTitle === 'string' ? { baseTitle: draft.baseTitle } : {}),
    ...(typeof draft.baseContent === 'string' ? { baseContent: draft.baseContent } : {}),
    ...(baseRevision ? { baseRevision } : {}),
  };
}

/** Unsaved text the main process keeps, and whether a window has the note open. */
export type KeptDraft = { draft: NoteDocumentDraft; isOpen: boolean };
type KeptDrafts = ReadonlyMap<string, KeptDraft>;

const sameContent = (one: string, other: string) => one.replace(/\r\n?/g, '\n') === other.replace(/\r\n?/g, '\n');

/**
 * Reads drafts stored per tab into one per note. Earlier versions let two tabs of a note hold
 * different unsaved text; the second one then becomes a new draft, so neither text is lost. So does
 * text that differs from what the main process keeps of the note.
 */
function shareTabDrafts(storedTabs: Record<string, OpenNoteTab>, storedDrafts: Record<string, unknown>, kept: KeptDrafts) {
  const tabs = { ...storedTabs };
  const drafts: Record<string, NoteDocumentDraft> = {};
  for (const tab of Object.values(storedTabs)) {
    const key = getDraftKey(tab);
    const keptDraft = key === null ? undefined : kept.get(key);
    if (keptDraft) drafts[key!] = keptDraft.draft;
  }
  for (const [tabId, tab] of Object.entries(storedTabs)) {
    const draft = normalizePersistedDraft(storedDrafts[tabId]);
    const key = getDraftKey(tab);
    if (!draft || key === null) continue;
    const shared = drafts[key];
    if (!shared) {
      drafts[key] = draft;
    } else if (shared.title !== draft.title || !sameContent(shared.content, draft.content)) {
      const ownTab: DraftOpenNoteTab = { ...createDraftTab(), tabId };
      tabs[tabId] = ownTab;
      drafts[`draft:${ownTab.draftId}`] = { title: draft.title, content: draft.content };
    }
  }
  return { tabs, drafts };
}

/** A tab for a note known only by its draft key; the rest shows once the note has loaded. */
function createTabFromDraftKey(draftKey: string, { title, baseTitle, baseRevision }: Omit<NoteDocumentDraft, 'content'>): OpenNoteTab {
  const identity = parseDraftKey(draftKey);
  return identity ? {
    kind: 'note',
    tabId: createTabId(),
    noteId: identity.id,
    provider: identity.provider,
    workspace: identity.workspace,
    title: baseTitle ?? title,
    shortId: null,
    updatedAtMillis: null,
    ...(baseRevision ? { localRevision: baseRevision } : {}),
  } : { ...createDraftTab(), draftId: draftKey.slice('draft:'.length), title };
}

/** Opens a note that has no tab yet in one behind the active tab. */
export function openTabInBackground(state: NoteWorkspaceState, draftKey: string, title: string): NoteWorkspaceState {
  if (getTabByDraftKey(state, draftKey)) return state;
  const pane = getActivePane(state);
  const tab = createTabFromDraftKey(draftKey, { title });
  return {
    ...state,
    tabs: { ...state.tabs, [tab.tabId]: tab },
    panes: state.panes.map((candidate) => (candidate === pane
      ? { ...pane, tabIds: [...pane.tabIds, tab.tabId], activeTabId: pane.activeTabId ?? tab.tabId }
      : candidate)),
  };
}

/** Gives unsaved text that has no tab one, unless another window has it: its window closed, or its tabs were not stored. */
function openKeptDrafts(state: NoteWorkspaceState, kept: KeptDrafts): NoteWorkspaceState {
  const shown = new Set(Object.values(state.tabs).map(getDraftKey));
  const missing = [...kept].filter(([draftKey, { isOpen }]) => !isOpen && !shown.has(draftKey)).map(([draftKey, { draft }]): [string, OpenNoteTab] => {
    return [draftKey, createTabFromDraftKey(draftKey, draft)];
  });
  if (missing.length === 0) return state;
  const pane = getActivePane(state);
  const tabIds = missing.map(([, tab]) => tab.tabId);
  return {
    ...state,
    tabs: { ...state.tabs, ...Object.fromEntries(missing.map(([, tab]) => [tab.tabId, tab])) },
    drafts: { ...state.drafts, ...Object.fromEntries(missing.map(([draftKey]) => [draftKey, kept.get(draftKey)!.draft])) },
    panes: state.panes.map((candidate) => (candidate === pane
      ? { ...pane, tabIds: [...pane.tabIds, ...tabIds], activeTabId: pane.activeTabId ?? tabIds[0] }
      : candidate)),
  };
}

export function hydrateNoteWorkspaceLayout(scopeKey: string, layout: unknown, kept: KeptDrafts = new Map()): NoteWorkspaceState {
  return openKeptDrafts(readNoteWorkspaceLayout(scopeKey, layout, kept), kept);
}

function readNoteWorkspaceLayout(scopeKey: string, layout: unknown, kept: KeptDrafts): NoteWorkspaceState {
  if (!layout || typeof layout !== 'object') {
    return createEmptyNoteWorkspaceState(scopeKey);
  }

  const value = layout as Partial<PersistedNoteWorkspaceLayout>;
  const layoutVersion = (layout as { version?: number }).version;
  if ((layoutVersion !== 1 && layoutVersion !== 2 && layoutVersion !== 3) || value.scopeKey !== scopeKey || !value.tabs || !Array.isArray(value.panes)) {
    return createEmptyNoteWorkspaceState(scopeKey);
  }

  const persistedDrafts = layoutVersion !== 1 && value.drafts && typeof value.drafts === 'object' ? value.drafts : {};
  const tabs = Object.fromEntries(
    Object.entries(value.tabs).filter((entry): entry is [string, OpenNoteTab] => {
      const [tabId, tab] = entry;
      if (isDraftNoteTab(tab)) {
        const draft = persistedDrafts[tabId];
        return Boolean(
          typeof tabId === 'string'
          && tab.tabId === tabId
          && typeof tab.draftId === 'string'
          && (kept.has(getDraftKey(tab)!) || (draft && typeof draft.title === 'string' && typeof draft.content === 'string'))
        );
      }
      if (isBlankNoteTab(tab)) {
        return false;
      }
      return Boolean(
        tab
        && !isDraftNoteTab(tab)
        && typeof tabId === 'string'
        && typeof tab.tabId === 'string'
        && tab.tabId === tabId
        && typeof tab.noteId === 'string'
        && typeof tab.provider === 'string'
        && (typeof tab.workspace === 'string' || tab.workspace === null)
        && typeof tab.title === 'string'
      );
    }).map(([tabId, tab]) => [tabId, isBlankNoteTab(tab) || isDraftNoteTab(tab) ? tab : { ...tab, localRevision: readStoredRevision(tab.localRevision) }] as const)
      .map(([tabId, tab]) => [tabId, isBlankNoteTab(tab) ? tab : { ...tab, view: undefined, viewStates: undefined, ...getTabView(tab) }]),
  );

  const panes = value.panes
    .filter((pane): pane is NotePane => Boolean(
      pane
      && typeof pane.paneId === 'string'
      && Array.isArray(pane.tabIds)
      && pane.tabIds.every((tabId) => typeof tabId === 'string')
      && (typeof pane.activeTabId === 'string' || pane.activeTabId === null),
    ))
    .slice(0, MAX_PANES);

  return normalizeState({
    version: 3,
    scopeKey,
    ...shareTabDrafts(tabs, persistedDrafts, kept),
    panes,
    layout: parsePaneLayout(value.layout) ?? legacyPaneLayout(value.panes) ?? paneLeaf(panes[0]?.paneId ?? 'note-pane-primary'),
    zoomedPaneId: null,
    activePaneId: typeof value.activePaneId === 'string' ? value.activePaneId : panes[0]?.paneId ?? 'note-pane-primary',
    recentlyClosedTabs: [],
    backStack: [],
    forwardStack: [],
  });
}

/** Earlier layouts kept up to two panes side by side, each with its own size. */
function legacyPaneLayout(panes: unknown[]): PaneLayoutNode | null {
  const sized = panes.flatMap((pane) => {
    const candidate = pane as { paneId?: unknown; size?: unknown } | null;
    return typeof candidate?.paneId === 'string' ? [{ paneId: candidate.paneId, size: Number(candidate.size) }] : [];
  });
  if (sized.length === 0) return null;
  if (sized.length === 1) return paneLeaf(sized[0].paneId);
  return parsePaneLayout({
    type: 'split',
    id: 'note-split-root',
    orientation: 'horizontal',
    children: sized.map((pane) => paneLeaf(pane.paneId)),
    sizes: sized.map((pane) => pane.size),
  });
}
