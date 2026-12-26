import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';

import { parseDocumentKey, toDocumentKey } from '@/core/documents/document-key';
import type { AgentTab, AgentTabInput } from '@/lib/agent-bridge';
import type { NoteSummary } from '@/lib/electron-api';

import type { PaneDirection } from './pane-layout';

import {
  clearNoteTabDraft,
  closeNoteTab,
  closeOtherNoteTabs,
  closeTabsToRight,
  closeTabsByNoteIdentity,
  createEmptyNoteWorkspaceState,
  duplicateActiveNoteTab,
  openBlankNoteTab,
  focusAdjacentPane,
  focusAdjacentTab,
  focusNotePane,
  getActiveTab,
  getPaneActiveTab,
  getSavedTabNoteIdentity,
  getTabPane,
  getVisibleActiveTabs,
  moveActiveTabToOtherPane,
  moveNoteTabToPane,
  navigateNoteWorkspace,
  noteIdentityMatches,
  openDraftNoteTab,
  getTabByDraftKey,
  getTabByNoteIdentity,
  openTabInBackground,
  keepNoteTab,
  openNoteInPlace,
  openNotePreview,
  openNoteTab,
  openNoteAtDropTarget,
  type NoteDropTarget,
  reopenLastClosedTab,
  reorderNoteTab,
  resizeNoteSplit,
  equalizeNotePanes,
  equalizeNoteSplit,
  focusPaneInDirection,
  toggleNotePaneZoom,
  splitActivePane,
  splitPaneWithTab,
  getTabDraft,
  replaceNoteTabPlaceholder,
  selectNoteTab,
  setNoteTabViewState,
  showNoteTabView,
  splitActiveTabRight,
  syncNoteTabSummary,
  updateNoteTabDraft,
  updateWorkspaceState,
  type NoteDocumentDraft,
  type NoteIdentity,
  type NoteWorkspaceState,
  type OpenDraftNoteOptions,
  type OpenNoteTab,
  type SavedNoteDocument,
} from './note-workspace';
import { INITIAL_DRAFT_SCOPE_KEY, mergeInitialDrafts } from './initial-draft-workspace';
import type { UnsavedNotesConnection } from './unsaved-notes-connection';
import { getDocumentKey, useUnsavedNotes, type SavedInWorkspace } from './useUnsavedNotes';
import { finishMove, readWorkspace, writeWorkspace } from './workspace-storage';

function readInitialState(notes: UnsavedNotesConnection | null, scopeKey: string | null, initializeDraft = false) {
  const empty = createEmptyNoteWorkspaceState(scopeKey ?? '');
  if (!scopeKey) return empty;
  return readWorkspace(notes, scopeKey) ?? (initializeDraft ? openDraftNoteTab(empty) : empty);
}

const NONE: readonly string[] = [];
const noSubscription = () => () => undefined;

export function useNoteWorkspaceTabs(scopeKey: string | null, initializeDraft = false, { notes = null, onSaved, onDiscardedElsewhere }: {
  /** Keeps unsaved text in the main process, which shares it with the other windows. */
  notes?: UnsavedNotesConnection | null;
  onSaved?: (saved: SavedInWorkspace) => void;
  onDiscardedElsewhere?: (note: NoteIdentity, content: string) => void;
} = {}) {
  const [state, updateState] = useReducer(updateWorkspaceState, null, () => readInitialState(notes, scopeKey, initializeDraft));
  const stateRef = useRef(state);
  const [statesByScope, setStatesByScope] = useState<Record<string, NoteWorkspaceState>>({});
  // Scopes whose latest in-memory state could not be written. Their drafts stay
  // in memory only, so the UI must not claim they are backed up.
  const [backupFailedScopes, setBackupFailedScopes] = useState<ReadonlySet<string>>(() => new Set());
  const persist = useCallback((next: NoteWorkspaceState, { reportFailure = true } = {}) => {
    if (!next.scopeKey) return true;
    const saved = writeWorkspace(notes, next);
    if (!saved && !reportFailure) return false;
    setBackupFailedScopes((current) => {
      if (saved !== current.has(next.scopeKey)) return current;
      const updated = new Set(current);
      if (saved) updated.delete(next.scopeKey);
      else updated.add(next.scopeKey);
      return updated;
    });
    return saved;
  }, [notes]);
  const flush = useCallback(() => persist(stateRef.current), [persist]);

  // Update this hook's state before children commit, without mutating refs during render.
  if (state.scopeKey !== (scopeKey ?? '')) {
    if (state.scopeKey) setStatesByScope({ ...statesByScope, [state.scopeKey]: state });
    updateState(() => (scopeKey && statesByScope[scopeKey]) || readInitialState(notes, scopeKey, initializeDraft));
  }
  // Draft tabs transferInitialDrafts moved out. A commit can still show them: React renders an update
  // queued before the move, such as focusing the editor, on its own and ahead of the move.
  const movedDraftTabIdsRef = useRef<ReadonlySet<string>>(new Set());
  // Scope cleanup runs before the next committed state replaces this ref.
  useLayoutEffect(() => () => { flush(); }, [scopeKey, flush]);
  useLayoutEffect(() => {
    // Taking such a state would back the moved drafts up again under the initial key when the scope
    // changes, and the next launch would move them again over the edits made since.
    if (state.scopeKey === INITIAL_DRAFT_SCOPE_KEY && Object.keys(state.tabs).some(id => movedDraftTabIdsRef.current.has(id))) return;
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (!scopeKey) return;
    const timeout = window.setTimeout(flush, 250);
    window.addEventListener('pagehide', flush);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('pagehide', flush);
    };
  }, [state, scopeKey, flush]);

  const statesByScopeRef = useRef(statesByScope);
  useLayoutEffect(() => { statesByScopeRef.current = statesByScope; }, [statesByScope]);
  // Latest committed state of any workspace, for work that finishes after switching.
  const getWorkspaceSnapshot = useCallback((key: string) => (
    stateRef.current.scopeKey === key ? stateRef.current : statesByScopeRef.current[key] ?? null
  ), []);

  // Unsaved text that was stored with the tabs of a workspace has just been given to the main process.
  const moveStoredDrafts = useCallback(async () => {
    if (!notes) return;
    for (const key of await finishMove(notes)) {
      const workspace = getWorkspaceSnapshot(key);
      if (workspace) persist(workspace);
    }
  }, [getWorkspaceSnapshot, notes, persist]);
  useEffect(() => { void moveStoredDrafts(); }, [moveStoredDrafts, scopeKey, statesByScope]);

  const notKept = useSyncExternalStore(notes?.subscribe ?? noSubscription, () => notes?.getState().notKept ?? NONE);
  const failedScopes = useMemo(() => new Set([...backupFailedScopes, ...notKept.map((key) => parseDocumentKey(key)[0])]), [backupFailedScopes, notKept]);
  const retryBackup = useCallback(async () => {
    let saved = flush();
    for (const key of backupFailedScopes) {
      const savedState = key === stateRef.current.scopeKey ? undefined : statesByScope[key];
      if (savedState) saved = persist(savedState) && saved;
    }
    if (notes && !(await notes.flush())) return false;
    await moveStoredDrafts();
    return saved;
  }, [backupFailedScopes, flush, moveStoredDrafts, notes, persist, statesByScope]);

  const transferInitialDrafts = useCallback((targetKey: string, selectedTabId?: string | null) => {
    const source = stateRef.current;
    if (source.scopeKey !== INITIAL_DRAFT_SCOPE_KEY) return;
    const target = getWorkspaceSnapshot(targetKey) ?? readInitialState(notes, targetKey);
    const next = mergeInitialDrafts(source, target, selectedTabId);
    const empty = createEmptyNoteWorkspaceState(INITIAL_DRAFT_SCOPE_KEY);
    // Preserve the last input before copying; never clear the source before the target is backed up.
    if (!persist(source) || !persist(next) || !persist(empty)) {
      throw new Error('HackDesk could not back up these drafts. Your text is still here.');
    }
    movedDraftTabIdsRef.current = new Set([...movedDraftTabIdsRef.current, ...Object.keys(source.tabs)]);
    stateRef.current = empty;
    updateState(() => empty);
    statesByScopeRef.current = { ...statesByScopeRef.current, [targetKey]: next };
    setStatesByScope(statesByScopeRef.current);
  }, [getWorkspaceSnapshot, notes, persist]);

  const updateWorkspace = useCallback((key: string | null, update: (current: NoteWorkspaceState) => NoteWorkspaceState) => {
    if (!key) return;
    if (stateRef.current.scopeKey === key) {
      updateState(update);
      return;
    }
    // An operation finished while another workspace is visible: keep its result and back it up now,
    // so returning or restarting sees it. The ref moves at once, so updates in one tick chain.
    const next = update(statesByScopeRef.current[key] ?? readInitialState(notes, key));
    statesByScopeRef.current = { ...statesByScopeRef.current, [key]: next };
    setStatesByScope(statesByScopeRef.current);
    persist(next);
  }, [notes, persist]);

  const workspaces = useMemo(() => [
    ...Object.entries(statesByScope).filter(([key]) => key !== state.scopeKey).map(([, workspace]) => workspace), state,
  ], [state, statesByScope]);
  const { shareDiscard, isOpenElsewhere } = useUnsavedNotes({ notes, workspaces, updateWorkspace, onSaved, onDiscardedElsewhere });

  const activeTab = useMemo(() => getActiveTab(state), [state]);
  const visibleActiveTabs = useMemo(() => getVisibleActiveTabs(state), [state]);

  const openNote = useCallback((note: NoteSummary, paneId?: string) => {
    updateWorkspace(scopeKey, (current) => openNoteTab(current, note, paneId));
  }, [scopeKey, updateWorkspace]);

  /** Opens a note dragged from the sidebar where it was dropped (see openNoteAtDropTarget). */
  const openNoteAt = useCallback((note: NoteSummary, target: NoteDropTarget) => {
    updateWorkspace(scopeKey, (current) => openNoteAtDropTarget(current, note, target));
  }, [scopeKey, updateWorkspace]);

  /** Opens a note from the sidebar in the pane's preview tab (see openNotePreview). */
  const openNoteAsPreview = useCallback((note: NoteSummary, paneId?: string) => {
    updateWorkspace(scopeKey, (current) => openNotePreview(current, note, paneId));
  }, [scopeKey, updateWorkspace]);

  /** Keeps a preview tab open, as double-clicking it does. */
  const keepTab = useCallback((tabId: string) => {
    updateWorkspace(scopeKey, (current) => keepNoteTab(current, tabId));
  }, [scopeKey, updateWorkspace]);

  /** Keeps the tab showing a note, as double-clicking the note in the sidebar does. */
  const keepNote = useCallback((note: NoteIdentity) => {
    updateWorkspace(scopeKey, (current) => {
      const tab = getTabByNoteIdentity(current, note);
      return tab ? keepNoteTab(current, tab.tabId) : current;
    });
  }, [scopeKey, updateWorkspace]);

  /**
   * Shows the note in an open tab rather than a new one, as a book's tab turns chapters: the tab
   * named, or the active one.
   */
  const showNoteInActiveTab = useCallback((note: NoteSummary, tabId?: string) => {
    updateWorkspace(scopeKey, (current) => openNoteInPlace(current, note, undefined, tabId));
  }, [scopeKey, updateWorkspace]);

  const openDraftNote = useCallback((options?: string | OpenDraftNoteOptions) => {
    if (!stateRef.current.scopeKey) return;
    updateState((current) => openDraftNoteTab(current, options));
  }, []);

  const openRecoverableDraftNote = useCallback(async (options: OpenDraftNoteOptions) => {
    const { scopeKey: key } = stateRef.current;
    if (!key) throw new Error('Local Vault is still loading. Your text is still here.');
    // Quick Hack text is accepted only after it is backed up. On failure the
    // popup keeps it and the workspace, including its existing backup, is unchanged.
    const failure = 'HackDesk could not back up this capture. Your text is still here.';
    // Runs once more when the text is on disk, and then makes the same tab.
    const open = (current: NoteWorkspaceState) => openDraftNoteTab(current, options);
    const next = updateWorkspaceState(stateRef.current, open);
    if (!notes?.copy.isSharing) {
      if (!persist(next, { reportFailure: false })) throw new Error(failure);
      stateRef.current = next;
      updateState(() => next);
      return;
    }
    const tab = getActiveTab(next);
    const documentKey = getDocumentKey(key, tab)!;
    notes.copy.open(documentKey, getTabDraft(next, tab)!);
    if (!(await notes.flush())) {
      notes.copy.discard(documentKey);
      throw new Error(failure);
    }
    updateWorkspace(key, (current) => updateWorkspaceState(current, open));
  }, [notes, persist, updateWorkspace]);

  /**
   * Finds a tab with the note an agent edits, in the workspace on screen or else in another one this window has
   * loaded, or opens one in the background in `homeKey`.
   */
  const openAgentTab = useCallback(({ draftKey, title, scopeKey: unsavedIn, mayOpen }: AgentTabInput, homeKey: string | null): AgentTab => {
    const current = stateRef.current.scopeKey;
    if (!notes?.copy.isInSync || !homeKey || !current) return { problem: 'not-ready' };
    const found = (key: string, opened: boolean) => ({ key: toDocumentKey(key, draftKey), windowId: notes.copy.windowId, opened, onScreen: key === current });
    const hasTab = (key: string) => {
      const workspace = getWorkspaceSnapshot(key);
      return workspace !== null && getTabByDraftKey(workspace, draftKey) !== undefined;
    };
    const loaded = unsavedIn === null ? [current, ...Object.keys(statesByScopeRef.current)] : [unsavedIn];
    const shownIn = loaded.find(hasTab);
    if (shownIn !== undefined) return found(shownIn, false);
    const key = unsavedIn ?? homeKey;
    // Another window shows it.
    if (unsavedIn !== null && notes.copy.isOpenElsewhere(toDocumentKey(key, draftKey))) return found(key, false);
    if (!mayOpen) return { problem: 'full' };
    updateWorkspace(key, (workspace) => openTabInBackground(workspace, draftKey, title));
    return found(key, true);
  }, [getWorkspaceSnapshot, notes, updateWorkspace]);

  const showTabView = useCallback((tabId: string, viewId: string | null) => {
    updateState((current) => showNoteTabView(current, tabId, viewId));
  }, []);

  const setTabViewState = useCallback((tabId: string, viewId: string, viewState: unknown) => {
    updateState((current) => setNoteTabViewState(current, tabId, viewId, viewState));
  }, []);

  const selectTab = useCallback((paneId: string, tabId: string) => {
    updateState((current) => selectNoteTab(current, paneId, tabId));
  }, []);

  const reorderTab = useCallback((paneId: string, tabId: string, overTabId: string) => {
    updateState((current) => reorderNoteTab(current, paneId, tabId, overTabId));
  }, []);

  const focusPane = useCallback((paneId: string) => {
    updateState((current) => focusNotePane(current, paneId));
  }, []);

  const closeTab = useCallback((tabId: string) => {
    updateState((current) => closeNoteTab(current, tabId));
  }, []);

  const closeOtherTabs = useCallback((paneId: string, keepTabId: string) => {
    updateState((current) => closeOtherNoteTabs(current, paneId, keepTabId));
  }, []);

  const closeTabsRight = useCallback((paneId: string, tabId: string) => {
    updateState((current) => closeTabsToRight(current, paneId, tabId));
  }, []);

  const closeByNoteIdentity = useCallback((note: NoteIdentity) => {
    updateWorkspace(scopeKey, (current) => closeTabsByNoteIdentity(current, note));
  }, [scopeKey, updateWorkspace]);

  const reopenLastClosed = useCallback(() => {
    updateState((current) => reopenLastClosedTab(current));
  }, []);

  const duplicateActiveTab = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    updateState((current) => duplicateActiveNoteTab(current, targetPaneId));
  }, []);

  const openBlankTab = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    updateState((current) => openBlankNoteTab(current, targetPaneId));
  }, []);

  const splitActivePaneDown = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    updateState((current) => splitActivePane(current, 'down', targetPaneId));
  }, []);

  const focusPaneToward = useCallback((direction: PaneDirection) => {
    updateState((current) => focusPaneInDirection(current, direction));
  }, []);

  const togglePaneZoom = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    updateState((current) => toggleNotePaneZoom(current, targetPaneId));
  }, []);

  const equalizePanes = useCallback(() => {
    updateState((current) => equalizeNotePanes(current));
  }, []);

  const equalizeSplit = useCallback((splitId: string) => {
    updateState((current) => equalizeNoteSplit(current, splitId));
  }, []);

  const splitActiveTab = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    updateState((current) => splitActiveTabRight(current, targetPaneId));
  }, []);

  const moveActiveTabToOtherPaneAction = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    updateState((current) => moveActiveTabToOtherPane(current, targetPaneId));
  }, []);

  const moveTabToPane = useCallback((
    tabId: string,
    targetPaneId: string,
    options?: { overTabId?: string; copy?: boolean },
  ) => {
    updateState((current) => moveNoteTabToPane(current, tabId, targetPaneId, options));
  }, []);

  const splitTabToNewPane = useCallback((
    tabId: string,
    target: { paneId?: string; edge?: boolean; direction: PaneDirection },
    options?: { copy?: boolean },
  ) => {
    updateState((current) => splitPaneWithTab(current, tabId, target, options));
  }, []);

  const navigateBack = useCallback(() => {
    updateState((current) => navigateNoteWorkspace(current, 'back'));
  }, []);

  const navigateForward = useCallback(() => {
    updateState((current) => navigateNoteWorkspace(current, 'forward'));
  }, []);

  const focusNextPane = useCallback(() => {
    updateState((current) => focusAdjacentPane(current, 'next'));
  }, []);

  const focusPreviousPane = useCallback(() => {
    updateState((current) => focusAdjacentPane(current, 'previous'));
  }, []);

  const focusNextTab = useCallback(() => {
    updateState((current) => focusAdjacentTab(current, 'next'));
  }, []);

  const focusPreviousTab = useCallback(() => {
    updateState((current) => focusAdjacentTab(current, 'previous'));
  }, []);

  /**
   * Pass a function to build the draft from the one in state when React applies the update: a
   * handler's own render can be behind it, for example right after a save replaced the draft.
   */
  const updateDraft = useCallback((tabId: string, draft: NoteDocumentDraft | ((current: NoteDocumentDraft | undefined) => NoteDocumentDraft)) => {
    updateState((current) => updateNoteTabDraft(current, tabId, typeof draft === 'function' ? draft(getTabDraft(current, current.tabs[tabId])) : draft));
  }, []);

  const clearDraft = useCallback((tabId: string) => {
    shareDiscard(stateRef.current.scopeKey, stateRef.current.tabs[tabId]);
    updateState((current) => clearNoteTabDraft(current, tabId));
  }, [shareDiscard]);

  const resizeSplit = useCallback((splitId: string, sizes: Record<string, number>) => {
    updateState((current) => resizeNoteSplit(current, splitId, sizes));
  }, []);

  const syncNoteSummary = useCallback((note: NoteSummary) => {
    updateWorkspace(scopeKey, (current) => syncNoteTabSummary(current, note));
  }, [scopeKey, updateWorkspace]);

  const syncNoteSummaries = useCallback((notes: NoteSummary[]) => {
    updateState((current) => notes.reduce((nextState, note) => syncNoteTabSummary(nextState, note), current));
  }, []);

  const replaceTabPlaceholder = useCallback((
    key: string,
    tabId: string,
    placeholder: string,
    replacement: string,
    savedDocument?: SavedNoteDocument,
  ) => {
    updateWorkspace(key, (current) => replaceNoteTabPlaceholder(current, tabId, placeholder, replacement, savedDocument));
  }, [updateWorkspace]);

  /** Whether another window has the tab's note open too, so closing it here loses nothing. */
  const isTabOpenElsewhere = useCallback((tab: OpenNoteTab) => isOpenElsewhere(stateRef.current.scopeKey, tab), [isOpenElsewhere]);

  const getPaneTab = useCallback((paneId: string) => getPaneActiveTab(state, paneId), [state]);
  const getTabHostPane = useCallback((tabId: string) => getTabPane(state, tabId), [state]);

  const getTabsMatching = useCallback((note: NoteIdentity) => (
    Object.values(state.tabs).filter((tab) => noteIdentityMatches(getSavedTabNoteIdentity(tab), note))
  ), [state.tabs]);

  return {
    state,
    flush,
    backupFailed: failedScopes.size > 0,
    backupFailedInCurrentWorkspace: failedScopes.has(state.scopeKey),
    backupFailedInOtherWorkspace: [...failedScopes].some((key) => key !== state.scopeKey),
    retryBackup,
    activeTab,
    visibleActiveTabs,
    openNote,
    openNoteAsPreview,
    keepTab,
    keepNote,
    showNoteInActiveTab,
    openDraftNote,
    openRecoverableDraftNote,
    openAgentTab,
    focusPane,
    showTabView,
    setTabViewState,
    selectTab,
    reorderTab,
    closeTab,
    closeOtherTabs,
    closeTabsToRight: closeTabsRight,
    closeByNoteIdentity,
    reopenLastClosed,
    duplicateActiveTab,
    openBlankTab,
    splitActiveTab,
    splitActivePaneDown,
    focusPaneToward,
    togglePaneZoom,
    equalizePanes,
    equalizeSplit,
    moveActiveTabToOtherPane: moveActiveTabToOtherPaneAction,
    moveTabToPane,
    openNoteAt,
    splitTabToNewPane,
    navigateBack,
    navigateForward,
    focusNextPane,
    focusPreviousPane,
    focusNextTab,
    focusPreviousTab,
    updateDraft,
    clearDraft,
    resizeSplit,
    syncNoteSummary,
    syncNoteSummaries,
    getWorkspaceSnapshot,
    transferInitialDrafts,
    replaceTabPlaceholder,
    getPaneTab,
    getTabHostPane,
    getTabsMatching,
    isTabOpenElsewhere,
  };
}
