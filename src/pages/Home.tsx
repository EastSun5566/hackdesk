import { KeyboardNavigation } from './electron-home/KeyboardNavigation';
import { getNoteFeatures, getWorkspaceFeatures, getWorkspaceProvider, workspaceHas } from '@/core/providers/features';
import { LocalVaultNameContext, NoteSummaryLookupContext, TeamNameLookupContext } from '@/pages/electron-home/NoteSummaryCard';
import { ConfirmDialogHost } from '@/components/ConfirmDialogHost';
import { DialogReturnFocusProvider } from '@/components/ui/dialog';
import { getElectronAction, getResolvedActionShortcut } from '@/lib/electron-actions';
import { ActionShortcutContext } from './electron-home/ActionShortcutContext';
import { KeyboardShortcutsDialog } from './electron-home/KeyboardShortcutsDialog';
import { KeyHintBar } from './electron-home/KeyHintBar';
import { LeaderMenu } from './electron-home/LeaderMenu';
import { DraftDestinationDialog } from './electron-home/DraftDestinationDialog';
import { INITIAL_DRAFT_SCOPE_KEY } from './electron-home/initial-draft-workspace';
import { createStartupState, createStartupStore, isOnDrafts } from './electron-home/workbench-startup';
import { getLeaderLevel } from '@/lib/leader-keys';
import { BookSessionContext, useBookSession } from './electron-home/useBookSession';
import { TemplatePickerDialog } from './electron-home/TemplatePickerDialog';
import { useNoteTemplates } from './electron-home/useNoteTemplates';
import { type InPlaceTarget } from './electron-home/useNoteLinkOpener';
import { toast } from '@/components/ui/toast';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type SetStateAction } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useTheme } from '@/components/theme-provider';
import { parseDraftKey, toDocumentKey } from '@/core/documents/document-key';
import { serveMicrophone } from '@/features/microphone/recorder';
import type { AgentTabInput } from '@/lib/agent-bridge';
import { getDesktopAPI } from '@/lib/desktop-api';
import { DEFAULT_NOTE_FINDER_STATE } from '@/lib/electron-note-finder';
import type { DocumentSummary, ElectronSafeSettings, NoteSummary, RepositoryValue } from '@/lib/electron-api';
import { UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';
import { getNoteCurrentFolderId } from '@/lib/hackmd-note-dnd';
import { recentNoteMatches } from '@/lib/electron-recent-notes';
import type { FolderSearchResult } from '@/lib/folder-search';
import { defaultSettings, getActiveLocalVaultPath, getActiveLocalWorkspace, getLocalVaults, getLocalWorkspaces } from '@/lib/settings';

import { ElectronHomeOverlays } from './electron-home/ElectronHomeOverlays';
import { runPluginCommand, usePluginContributions } from './electron-home/plugins';
import { usePluginDocuments } from './electron-home/usePluginDocuments';
import { usePluginFolders } from './electron-home/usePluginFolders';
import { usePluginNotes } from './electron-home/usePluginNotes';
import { usePluginProviders } from './electron-home/usePluginProviders';
import { readNote as readRemoteNote } from './electron-home/read-note';
import { usePluginWorkbench } from './electron-home/usePluginWorkbench';
import { useUserPlugins } from './electron-home/user-plugins';
import { listSettingsTabs } from './electron-home/SettingsDialogConfig';
import { getActionCommands, getChoiceCommands } from './electron-home/workbench-commands';
import { ElectronHomeWorkspace, NOTE_NAVIGATOR_PANEL_ID } from './electron-home/ElectronHomeWorkspace';
import { readNewTabOpens } from './electron-home/new-tab-preference';
import { useSplitStatusLine } from './electron-home/split-status-line-preference';
import { useStatusLineVisible } from './electron-home/status-line-preference';
import { useElectronSettings } from './electron-home/useElectronSettings';
import { useLocalVaultSession } from './electron-home/useLocalVaultSession';
import { readVaultDocument, toShownVaultLists } from './electron-home/local-vault-adapter';
import type { WorkspaceScope } from './electron-home/types';
import { useElectronHackmdQueries } from './electron-home/useElectronHackmdQueries';
import { useElectronFocusZones } from './electron-home/useElectronFocusZones';
import { useOpenNoteTarget } from './electron-home/useOpenNoteTarget';
import { useElectronHomeModel } from './electron-home/useElectronHomeModel';
import { applyEditorTranslucency, applySidebarTranslucency, applyWindowVibrancy } from './electron-home/sidebar-translucency-preference';
import { useElectronHomeRecentNotes } from './electron-home/useElectronHomeRecentNotes';
import { useElectronHomeRefresh } from './electron-home/useElectronHomeRefresh';
import { useFolderPicker } from './electron-home/FolderPickerDialog';
import { useElectronLocalVault } from './electron-home/useElectronLocalVault';
import {
  useElectronHomeSelection,
  useElectronHomeSelectionRefs,
} from './electron-home/useElectronHomeSelection';
import {
  getQuickCaptureDraftError,
  useElectronHomeShellEffects,
  type QuickCaptureDraftResult,
} from './electron-home/useElectronHomeShellEffects';
import { cacheSavedNote, useElectronNoteMutations } from './electron-home/useElectronNoteMutations';
import { useDocumentCommands } from './electron-home/useDocumentCommands';
import { useLocalDocumentRecovery } from './electron-home/useLocalDocumentRecovery';
import { useRemoteDocumentRecovery } from './electron-home/useRemoteDocumentRecovery';
import { useNoteWorkspaceTabs } from './electron-home/useNoteWorkspaceTabs';
import { connectUnsavedNotes, type UnsavedNotesConnection } from './electron-home/unsaved-notes-connection';
import { peekWorkspace } from './electron-home/workspace-storage';
import { HomeFallback } from './HomeFallback';
import { createClosedFolderDialogState, createClosedRenameFolderDialogState } from './electron-home/workbench-overlays';
import { useWorkbenchOverlays } from './electron-home/useWorkbenchOverlays';
import { OverlayStoreProvider } from './electron-home/WorkbenchOverlaysContext';
import {
  useWorkbenchActions,
} from './electron-home/useWorkbenchActions';
import { useWorkbenchActionHandlers } from './electron-home/useWorkbenchActionHandlers';
import { useWorkbenchAutoSelection } from './electron-home/useWorkbenchAutoSelection';
import { useWorkbenchClosePolicy } from './electron-home/useWorkbenchClosePolicy';
import { useWorkspaceBackupNotice } from './electron-home/useWorkspaceBackupNotice';
import { useDraftTextActions } from './electron-home/useDraftTextActions';
import { useTabImageUploads } from './electron-home/useTabImageUploads';
import { useWorkbenchDocuments } from './electron-home/useWorkbenchDocuments';
import { useElectronHomeStatus } from './electron-home/useElectronHomeStatus';
import { useWorkbenchFinder } from './electron-home/useWorkbenchFinder';
import { useWorkbenchFolderCommands } from './electron-home/useWorkbenchFolderCommands';
import { useWorkbenchNavigator } from './electron-home/useWorkbenchNavigator';
import { getNoteSearchScope, useNoteTextSearch } from './electron-home/useNoteTextSearch';
import { buildAgentEditorSnapshot, readActiveEditorSelection } from './electron-home/agent-editor-snapshot';
import { AgentEditsProvider } from './electron-home/AgentEdits';
import { AgentQuestionHost } from './electron-home/AgentQuestionHost';
import { useAgentActions } from './electron-home/useAgentActions';
import { useWorkbenchEditorRequests } from './electron-home/useWorkbenchEditorRequests';
import { useWorkbenchPanelState } from './electron-home/useWorkbenchPanelState';
import { useWorkbenchShortcuts } from './electron-home/useWorkbenchShortcuts';
import { useWorkbenchTabLifecycle } from './electron-home/useWorkbenchTabLifecycle';
import { useHomeLocalVaultActions } from './electron-home/useHomeLocalVaultActions';
import { localVaultFolderName } from './electron-home/workspace-root-labels';
import { useOpenPathRequests } from './electron-home/useOpenPathRequests';
import { useAddFiles } from './electron-home/useAddFiles';
import { useFileDragOut } from './electron-home/useFileDragOut';
import { useMoveHistory } from './electron-home/useMoveHistory';
import { useHomeOverlayProps } from './electron-home/useHomeOverlayProps';
import { createTreeItemCommands } from './electron-home/tree-item-commands';
import { useHomeWorkspaceProps } from './electron-home/useHomeWorkspaceProps';
import { useWorkspaceFolderTrees } from './electron-home/useWorkspaceFolderTrees';
import { findTemplatesFolder } from '@/lib/note-templates';
import { getSavedTabNoteIdentity, getTabDraft, isBlankNoteTab, isDraftNoteTab, noteIdentityMatches, type DraftOpenNoteTab, type NoteIdentity, type OpenNoteTab } from './electron-home/note-workspace';
import { closedSyncKeys, draftSyncKey, EMPTY_SYNC_ACTIVITY, isSyncSaving, noteSyncKey, syncActivityReducer } from './electron-home/note-sync-activity';
import { EMPTY_FOLDERS, EMPTY_NOTES, getNoteQueryKey, getScopeStorageKey, unwrapRepositoryValue } from './electron-home/repository';
import {
  DEFAULT_WORKSPACE_SCOPE,
  getInitialWorkspaceScope,
  hasWindowWorkspaceScope,
  useWorkbenchWorkspaceState,
} from './electron-home/useWorkbenchWorkspaceState';
import { getWorkspaceNavigationTeams } from './electron-home/workspace-navigation';

const EMPTY_LOCAL_VAULTS: { id: string; path: string }[] = [];
const EMPTY_VAULT_IDS: string[] = [];

const showCommandPalette = () => runPluginCommand('hackdesk.palette.show');
const showQuickOpen = () => runPluginCommand('hackdesk.search.quick-open');

/** The workbench, once the main process has told which notes have unsaved text. */
export function Home() {
  const notes = connectUnsavedNotes(getDesktopAPI());
  const isReady = useSyncExternalStore(notes?.subscribe ?? noSubscription, () => notes?.getState().isReady ?? true);
  return isReady ? <Workbench unsavedNotes={notes} /> : <HomeFallback />;
}

const noSubscription = () => () => undefined;

function Workbench({ unsavedNotes }: { unsavedNotes: UnsavedNotesConnection | null }) {
  const { presets, presetId, resolvedMode, setPresetId, setTheme, theme } = useTheme();
  const queryClient = useQueryClient();
  const api = getDesktopAPI();
  const settingsQuery = useElectronSettings(api);
  const initialWorkspaceScope = useMemo(() => getInitialWorkspaceScope(), []);
  const { pluginProviders, isLoadingPluginProviders } = usePluginProviders(api);
  // Launch to workspace: drafts before setup, the first save, the initial workspace (workbench-startup).
  // The steps live in a store that records them as they are taken, not in useReducer alone: a
  // command's own update can render first (TanStack Query's mutation state renders synchronously),
  // running the driver again before a dispatched step reaches React, which would repeat the step.
  const [startupStore] = useState(() => createStartupStore(createStartupState(
    Object.keys(peekWorkspace(unsavedNotes, INITIAL_DRAFT_SCOPE_KEY)?.tabs ?? {}).length > 0,
    initialWorkspaceScope,
  )));
  // React state follows the store, so a step renders together with the state updates it comes with
  // (moving the drafts also switches the scope). A useSyncExternalStore read would render the step on
  // its own, first, and show the window between the two for a render.
  const [startup, setStartup] = useState(startupStore.getState);
  useEffect(() => {
    const sync = () => setStartup(startupStore.getState());
    // Catch up on any step taken before this subscribed, so the driver's agreement check always holds.
    sync();
    return startupStore.subscribe(sync);
  }, [startupStore]);
  const settingsReady = settingsQuery.data !== undefined;
  const usingInitialDrafts = isOnDrafts(startup, settingsQuery.data && {
    hasToken: settingsQuery.data.hasHackmdApiToken,
    hasLocalVault: settingsQuery.data.hasLocalVault,
  });
  const beforeVaultChange = useRef<() => void>(() => {});
  const folderPicker = useFolderPicker(api);
  const vaultSession = useLocalVaultSession(api, settingsQuery.data, beforeVaultChange, folderPicker.pickFolder);
  const hackmdAccountId = settingsQuery.data?.hackmdAccounts?.activeAccountId ?? null;
  const { recentNotes, removeRecentNoteEntry, trackRecentNote, syncLocalRecentNotes } = useElectronHomeRecentNotes(window.localStorage, vaultSession.vaultId, hackmdAccountId, pluginProviders);
  const selectionRefs = useElectronHomeSelectionRefs();
  const panelState = useWorkbenchPanelState();
  const { store: overlayStore, overlays, controls: overlayControls, closeTopOverlay } = useWorkbenchOverlays();
  const { shortcutHelp } = overlays;
  const openLeaderMenu = useCallback(() => overlayControls.set('leaderPath', []), [overlayControls]);
  // The named set the open folder belongs to: its folders share one scope (tabs, search).
  const openLocalWorkspace = getActiveLocalWorkspace(settingsQuery.data);
  const localWorkspaceId = openLocalWorkspace && settingsQuery.data?.localVault.activeVaultId
    && openLocalWorkspace.vaultIds.includes(settingsQuery.data.localVault.activeVaultId)
    ? openLocalWorkspace.id
    : null;
  const workspaceState = useWorkbenchWorkspaceState({
    initialWorkspaceScope,
    hackmdAccountId,
    localVaultId: vaultSession.vaultId,
    localWorkspaceId,
    initialDrafts: usingInitialDrafts,
    settingsReady,
    manualEmptyWorkspaceRef: selectionRefs.manualEmptyWorkspaceRef,
    unsavedNotes,
  });
  const {
    expandedFolderIds,
    scope,
    scopeStorageKey,
    selectedFolderId,
    setExpandedFolderIds,
    setSelectedFolderId,
    setWorkspaceScope: setWorkspaceScopeState,
  } = workspaceState;
  useEffect(() => { overlayControls.set('history', false); }, [scopeStorageKey, overlayControls]);
  const {
    navigatorCollapsed,
    navigatorWidth,
    expandNavigator,
    isPaneInspectorCollapsed,
    setNavigatorCollapsed,
    setNavigatorWidth,
    toggleInspectorCollapsed,
    toggleNavigatorCollapsed,
  } = panelState;
  // Hack Mode hides everything but the note. It is not saved, so the app always opens as usual.
  const [hackMode, setHackMode] = useState(false);
  const splitStatusLine = useSplitStatusLine();
  const statusLineVisible = useStatusLineVisible();
  // Hiding the sidebar unmounts the switcher, so it must not come back open. In Hack Mode the
  // sidebar is hidden with everything else, so the key leaves Hack Mode and shows it.
  const toggleSidebar = useCallback(() => {
    overlayControls.set('workspaceSwitcher', false);
    if (hackMode) {
      setHackMode(false);
      expandNavigator();
      return;
    }
    toggleNavigatorCollapsed();
  }, [expandNavigator, hackMode, overlayControls, toggleNavigatorCollapsed]);
  const noteWorkspace = useNoteWorkspaceTabs(scopeStorageKey, usingInitialDrafts && settingsQuery.data?.shouldShowHackmdOnboarding === true, {
    notes: unsavedNotes,
    onSaved: ({ scopeKey, note, identity = note }) => {
      cacheSavedNote(queryClient, scopeKey === scopeStorageKey ? scope : null, note, identity);
      clearSaveFailure(identity);
    },
    onDiscardedElsewhere: (note, content) => {
      // The other window may have read a newer note. A Local Vault note is read again once its file changes.
      const queryKey = getNoteQueryKey(note);
      const known = unwrapRepositoryValue(queryClient.getQueryData<RepositoryValue<DocumentSummary>>(queryKey));
      if (known && known.content !== content) void queryClient.invalidateQueries({ queryKey });
    },
  });
  const activePaneId = noteWorkspace.state.activePaneId;
  const inspectorCollapsed = isPaneInspectorCollapsed(activePaneId);
  const currentScopeKeyRef = useRef(scopeStorageKey);
  useLayoutEffect(() => { currentScopeKeyRef.current = scopeStorageKey; }, [scopeStorageKey]);

  const flushWorkspace = noteWorkspace.flush;
  const transferInitialDrafts = noteWorkspace.transferInitialDrafts;
  useLayoutEffect(() => { beforeVaultChange.current = flushWorkspace; }, [flushWorkspace]);
  const activeTab = noteWorkspace.activeTab;
  const { editorRequests, consumeEditorRequest, requestEditorFocus, requestEditorFocusOn, bumpEditorSearchRequest, bumpAttachImageRequest, bumpRenameRequest, showEditor } = useWorkbenchEditorRequests(
    scopeStorageKey && activeTab ? {
      scopeKey: scopeStorageKey,
      paneId: noteWorkspace.state.activePaneId,
      tabId: activeTab.tabId,
      documentId: getSavedTabNoteIdentity(activeTab)?.id
        ?? (isDraftNoteTab(activeTab) ? activeTab.draftId : isBlankNoteTab(activeTab) ? activeTab.tabId : activeTab.noteId),
    } : null,
  );
  // Stable, so the selection, palette and book callbacks built on it are not rebuilt every render.
  const { openNote: openNoteTab, openNoteAsPreview, showNoteInActiveTab } = noteWorkspace;
  const openNoteInWorkspace = useCallback((note: NoteSummary, options?: { inPlace?: InPlaceTarget; preview?: boolean }) => {
    const inPlace = options?.inPlace;
    if (inPlace) {
      showNoteInActiveTab(note, typeof inPlace === 'object' ? inPlace.tabId : undefined);
    } else if (options?.preview) {
      openNoteAsPreview(note);
    } else {
      openNoteTab(note);
    }
  }, [openNoteAsPreview, openNoteTab, showNoteInActiveTab]);
  const {
    autoSelectSuppressionRef,
    handleNoteKeep,
    handleNoteSelect,
    manualEmptyWorkspaceRef,
    requestSelectNote,
    selectedNote,
  } = useElectronHomeSelection({
    activeTab,
    activePaneId: noteWorkspace.state.activePaneId,
    getNotePaneId: note => {
      const existing = noteWorkspace.getTabsMatching(note)[0];
      return existing ? noteWorkspace.getTabHostPane(existing.tabId)?.paneId : undefined;
    },
    getTabPaneId: tabId => noteWorkspace.getTabHostPane(tabId)?.paneId,
    requestEditorFocusOn,
    scopeStorageKey,
    openNoteInWorkspace,
    keepNoteInWorkspace: noteWorkspace.keepNote,
    selectionRefs,
    trackRecentNote,
  });
  const {
    activeFinderState,
    deferredFinderState,
    finderActive,
    focusWorkspaceSearch,
    setFinderState,
  } = useWorkbenchFinder({
    initialScopeStorageKey: workspaceState.initialScopeStorageKey,
    scopeStorageKey,
    selectedFolderId,
    setNavigatorCollapsed,
  });
  const setWorkspaceScope = useCallback((nextScope: WorkspaceScope) => {
    // Drafts wait for a workspace of HackMD's or a local folder; a plugin's leaves them where they are.
    if (usingInitialDrafts && nextScope.type !== 'plugin') {
      const configured = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
      const next = nextScope.type === 'local' ? { ...nextScope, vaultId: nextScope.vaultId ?? vaultSession.vaultId ?? undefined } : nextScope;
      const targetKey = next.type === 'local' || configured?.hasHackmdApiToken
        ? getScopeStorageKey(next, configured?.hackmdAccounts?.activeAccountId) : null;
      if (!targetKey) return;
      transferInitialDrafts(targetKey, startup.pendingSave);
      startupStore.dispatch({ type: 'drafts_moved' });
    } else {
      flushWorkspace();
    }
    startupStore.dispatch({ type: 'scope_opened', scope: nextScope });
    setWorkspaceScopeState(nextScope);
  }, [flushWorkspace, transferInitialDrafts, queryClient, setWorkspaceScopeState, startup.pendingSave, startupStore, usingInitialDrafts, vaultSession.vaultId]);
  const handleOnboardingConnected = useCallback(() => {
    setWorkspaceScope(DEFAULT_WORKSPACE_SCOPE);
  }, [setWorkspaceScope]);
  const { focusZone, focusNextZone, focusedZone, getLastFocusedTarget, hasPendingFocus } = useElectronFocusZones();
  // A dismissed dialog hands focus back to the open note's editor, so writing can go on (#322),
  // unless the command it ran is about to move focus somewhere else.
  const getDialogReturnFocus = useCallback(() => (hasPendingFocus() ? false : document.querySelector<HTMLElement>(
    '[data-active-pane="true"] [data-hackdesk-focus="editor"] [data-hackdesk-focus-target="true"]',
  )), [hasPendingFocus]);
  const { showTabView: showNoteTabView } = noteWorkspace;
  /** Changes how a tab shows its note, and gives the keyboard to what it shows now. */
  const showTabView = useCallback((tabId: string, viewId: string | null) => {
    showNoteTabView(tabId, viewId);
    requestEditorFocus();
  }, [requestEditorFocus, showNoteTabView]);
  const openKeyboardShortcuts = useCallback(() => {
    overlayControls.set('shortcutHelp', { region: focusedZone, target: getLastFocusedTarget() });
  }, [focusedZone, getLastFocusedTarget, overlayControls]);
  // Note Details floats over each pane: opening it moves focus inside, and closing it from inside
  // returns to the note rather than leaving focus nowhere.
  const toggleNoteDetails = useCallback((paneId?: string) => {
    const targetPaneId = paneId ?? activePaneId;
    const wasCollapsed = isPaneInspectorCollapsed(targetPaneId);
    const active = document.activeElement;
    const leavingDetails = !active || active === document.body || Boolean(active.closest('[data-hackdesk-focus="inspector"]'));
    toggleInspectorCollapsed(targetPaneId);
    if (targetPaneId === activePaneId) {
      if (wasCollapsed) focusZone('inspector');
      else if (leavingDetails) focusZone('editor');
    }
  }, [activePaneId, focusZone, isPaneInspectorCollapsed, toggleInspectorCollapsed]);
  const toggleHackMode = useCallback(() => {
    if (hackMode) {
      setHackMode(false);
      return;
    }
    setHackMode(true);
    const shortcut = getResolvedActionShortcut('toggle-hack-mode', settingsQuery.data?.shortcuts, api?.platform ?? navigator.platform);
    toast.info(shortcut ? `Hack Mode · Press ${shortcut.split(', ')[0]} to leave` : 'Hack Mode');
    if (!document.activeElement?.closest('[data-hackdesk-focus="editor"]')) focusZone('editor');
  }, [api?.platform, focusZone, hackMode, settingsQuery.data?.shortcuts]);
  const togglePaneZoom = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    const zooming = !noteWorkspace.state.zoomedPaneId;
    noteWorkspace.togglePaneZoom(targetPaneId);
    if (!zooming) return;
    const shortcut = getResolvedActionShortcut('toggle-pane-zoom', settingsQuery.data?.shortcuts, api?.platform ?? navigator.platform);
    toast.info(shortcut ? `Pane zoomed · Press ${shortcut.split(', ')[0]} to restore` : 'Pane zoomed');
  }, [api?.platform, noteWorkspace, settingsQuery.data?.shortcuts]);
  // Actions that need the hidden sidebar leave Hack Mode first.
  const focusZoneShowingSidebar = useCallback((...[zone, options]: Parameters<typeof focusZone>) => {
    if (zone === 'navigator') setHackMode(false);
    focusZone(zone, options);
  }, [focusZone]);
  const activeDocumentNotes = useMemo(() => (
    noteWorkspace.visibleActiveTabs
      .map(getSavedTabNoteIdentity)
      .filter((note): note is NonNullable<typeof note> => Boolean(note))
  ), [noteWorkspace.visibleActiveTabs]);

  const {
    settings,
    hasToken,
    user,
    teams,
    currentNotes: remoteNotes,
    currentFolders: remoteFolders,
    documentsByKey: remoteDocumentsByKey,
    documentQueries: remoteDocumentQueries,
    queries: remoteQueries,
  } = useElectronHackmdQueries({
    api,
    settingsQuery,
    pluginProviders,
    isLoadingPluginProviders,
    scope,
    selectedNote,
    activeDocumentNotes,
  });
  // Every folder of the open set, each with its own tree; their notes open like the open folder's.
  const workspaceFolders = useWorkspaceFolderTrees({
    api,
    openVaultId: vaultSession.vaultId,
    activeVaultId: settingsQuery.data?.localVault.activeVaultId ?? null,
    enabled: !!localWorkspaceId && scope.type === 'local',
    vaultIds: localWorkspaceId && scope.type === 'local' ? openLocalWorkspace?.vaultIds ?? [] : EMPTY_VAULT_IDS,
    vaults: settingsQuery.data?.localVault.vaults ?? EMPTY_LOCAL_VAULTS,
  });
  const otherVaultLists = useMemo(
    () => workspaceFolders.flatMap((folder) => (folder.lists ? [folder.lists] : [])),
    [workspaceFolders],
  );
  const localDocuments = useElectronLocalVault({
    api,
    enabled: !!vaultSession.lists && !vaultSession.isChanging && scope.type === 'local',
    lists: vaultSession.lists,
    otherLists: otherVaultLists,
    selectedNote,
    activeDocumentNotes,
  });
  const localVault = { ...localDocuments, listsQuery: vaultSession.listsQuery };
  const { listsForNote } = localDocuments;
  // A tab can hold a note from any folder of the set, so changes on disk are watched in all of them.
  const workspaceLocalNotes = useMemo(() => {
    const others = otherVaultLists.filter((other) => other.workspace !== vaultSession.vaultId);
    return others.length
      ? [...localVault.currentNotes, ...others.flatMap((other) => toShownVaultLists(other).notes)]
      : localVault.currentNotes;
  }, [localVault.currentNotes, otherVaultLists, vaultSession.vaultId]);
  const localVaultActions = useHomeLocalVaultActions({
    api,
    folders: vaultSession.folders,
    localVaultId: vaultSession.vaultId,
    queryClient,
    scopeType: scope.type,
    refetchLocalVault: async () => {
      if (vaultSession.isChanging) throw new Error('Local Vault is still loading. Try again when it is ready.');
      await localVault.listsQuery.refetch();
    },
    setWorkspaceScope,
  });
  const currentNotes = usingInitialDrafts ? EMPTY_NOTES : scope.type === 'local' ? localVault.currentNotes : remoteNotes;
  /** The notes of every folder in the sidebar; `currentNotes` has the open folder's. */
  const listedNotes = scope.type === 'local' && !usingInitialDrafts ? workspaceLocalNotes : currentNotes;
  const currentFolders = usingInitialDrafts ? EMPTY_FOLDERS : scope.type === 'local' ? localVault.currentFolders : remoteFolders;
  const documentsByKey = scope.type === 'local' ? localVault.documentsByKey : remoteDocumentsByKey;
  useEffect(() => { syncLocalRecentNotes(localVault.currentNotes); }, [localVault.currentNotes, syncLocalRecentNotes]);
  const documentQueries = scope.type === 'local' ? localVault.documentQueries : remoteDocumentQueries;
  const queries = remoteQueries;
  const isWorkspaceFetching = scope.type === 'local'
    ? localVault.listsQuery.isFetching
    : queries.notesQuery.isFetching;
  const isWorkspaceLoading = scope.type === 'local'
    ? vaultSession.isLoading || localVault.listsQuery.isError || !!vaultSession.error
    : queries.notesQuery.isLoading || (scope.type === 'plugin' && isLoadingPluginProviders);
  const hasConfiguredLocalVault = settings?.hasLocalVault === true;
  const canUseCurrentWorkspace = !usingInitialDrafts && (
    scope.type === 'local' ? !!vaultSession.lists && !vaultSession.isChanging
      : scope.type === 'plugin' ? pluginProviders.some(({ scheme }) => scheme === scope.provider)
        : hasToken
  );
  const workspaceProblem = canUseCurrentWorkspace ? null
    : scope.type === 'local' ? 'Local Vault is not open.'
      : scope.type === 'plugin' ? `${scope.label} is turned off.`
        : 'Connect HackMD in Settings first.';
  const handleHackmdDisconnected = useCallback(() => {
    if (settings?.hasLocalVault) {
      const activePath = getActiveLocalVaultPath(settings);
      setWorkspaceScope({
        type: 'local',
        label: activePath ? localVaultFolderName(activePath) : 'Local Vault',
        vaultId: settings.localVault.activeVaultId ?? undefined,
      });
      return;
    }
    setWorkspaceScope(DEFAULT_WORKSPACE_SCOPE);
  }, [settings, setWorkspaceScope]);

  const { switchLocalVault, activateLocalWorkspace } = localVaultActions;

  const {
    displayScope,
    folderTree,
    selectedParentFolderIdForMutation,
  } = useElectronHomeModel({
    currentFolders,
    currentNotes,
    scope,
    localVaultPath: settingsQuery.data ? getActiveLocalVaultPath(settingsQuery.data) : null,
    localWorkspaceName: (() => {
      const workspace = getActiveLocalWorkspace(settingsQuery.data);
      const activeVaultId = settingsQuery.data?.localVault.activeVaultId;
      return workspace && activeVaultId && workspace.vaultIds.includes(activeVaultId) ? workspace.name : null;
    })(),
    selectedFolderId,
    syncOpenNoteSummaries: noteWorkspace.syncNoteSummaries,
    teams,
  });
  // Tabs show the same hover card as the tree, so they look notes up by ID.
  const noteSummariesById = useMemo(() => new Map(folderTree.allNotes.map((entry) => [entry.note.id, entry])), [folderTree.allNotes]);
  const lookupNoteSummary = useCallback((noteId: string) => noteSummariesById.get(noteId), [noteSummariesById]);
  const teamNamesByPath = useMemo(() => new Map(teams.map((team) => [team.path, team.name])), [teams]);
  const lookupTeamName = useCallback((teamPath: string) => teamNamesByPath.get(teamPath), [teamNamesByPath]);
  // Folders start collapsed: the stored set is the folders you opened, and every other folder in
  // the tree reads as collapsed. Callers keep working in collapsed terms through this adapter.
  const allFolderIds = useMemo(() => [...folderTree.nodesById.keys()], [folderTree.nodesById]);
  const collapsedFolderIds = useMemo(
    () => new Set(allFolderIds.filter((id) => !expandedFolderIds.has(id))),
    [allFolderIds, expandedFolderIds],
  );
  const setCollapsedFolderIds = useCallback((update: SetStateAction<Set<string>>) => {
    setExpandedFolderIds((currentExpanded) => {
      const currentCollapsed = new Set(allFolderIds.filter((id) => !currentExpanded.has(id)));
      const nextCollapsed = typeof update === 'function' ? update(currentCollapsed) : update;
      if (nextCollapsed === currentCollapsed) return currentExpanded;
      const next = new Set(currentExpanded);
      for (const id of allFolderIds) {
        if (nextCollapsed.has(id)) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, [allFolderIds, setExpandedFolderIds]);

  // Each note's own save, delete and upload progress; one tab's work never shows on another (#360).
  const [syncActivity, dispatchSyncActivity] = useReducer(syncActivityReducer, EMPTY_SYNC_ACTIVITY);
  const clearSaveFailure = useCallback((identity: NoteIdentity) => {
    dispatchSyncActivity({ type: 'save_failure_cleared', key: noteSyncKey(identity) });
  }, []);
  // When a note's or draft's last tab closes, its save is over: the edits were discarded or saved
  // another way, and a save still in flight must not mark the note when it settles. Switching
  // workspace swaps the tabs without closing them, so it keeps them.
  const { scopeKey: tabsScopeKey, tabs: openTabs } = noteWorkspace.state;
  const previousTabsRef = useRef({ scope: tabsScopeKey, tabs: openTabs });
  useEffect(() => {
    const previous = previousTabsRef.current;
    previousTabsRef.current = { scope: tabsScopeKey, tabs: openTabs };
    if (previous.scope !== tabsScopeKey) return;
    for (const key of closedSyncKeys(previous.tabs, openTabs)) {
      dispatchSyncActivity({ type: 'save_abandoned', key });
    }
  }, [openTabs, tabsScopeKey]);
  // Save commands wait only for the active tab's own save, not for another tab's.
  const activeTabIdentity = activeTab && !isDraftNoteTab(activeTab) ? getSavedTabNoteIdentity(activeTab) : null;
  const isSavingActiveTab = activeTab
    ? isSyncSaving(syncActivity, isDraftNoteTab(activeTab) ? draftSyncKey(activeTab.draftId) : activeTabIdentity ? noteSyncKey(activeTabIdentity) : '')
    : false;
  const mutations = useElectronNoteMutations({
    api,
    onSyncActivity: dispatchSyncActivity,
    scope,
    selectedParentFolderId: selectedParentFolderIdForMutation,
    onSettingsSaved: () => overlayControls.close('settings'),
    onNoteCreated: (note) => {
      if (currentScopeKeyRef.current !== scopeStorageKey) {
        noteWorkspace.openNote(note);
        trackRecentNote(note);
        return;
      }
      overlayControls.set('createNote', { open: false, title: '' });
      void requestSelectNote(note, { trackRecent: true });
    },
    saveText: unsavedNotes && scopeStorageKey !== null
      ? (draftKey, ...rest) => unsavedNotes.save(toDocumentKey(scopeStorageKey, draftKey), ...rest)
      : undefined,
    localVaultId: vaultSession.isChanging ? null : vaultSession.vaultId,
    onTextSaved: (note) => {
      // `onSaved` above knows only the workspace on screen.
      if (currentScopeKeyRef.current !== scopeStorageKey) cacheSavedNote(queryClient, scope, note, note);
      trackRecentNote(note);
    },
    onNoteUpdated: (note) => {
      noteWorkspace.syncNoteSummary(note);
      trackRecentNote(note);
    },
    onFolderCreated: (folder) => {
      if (currentScopeKeyRef.current !== scopeStorageKey) return;
      overlayControls.set('createFolder', createClosedFolderDialogState());
      if (folder.id) {
        setSelectedFolderId(folder.id);
      }
    },
    onFolderRenamed: (folder) => {
      if (currentScopeKeyRef.current !== scopeStorageKey) return;
      overlayControls.set('renameFolder', createClosedRenameFolderDialogState());
      if (folder.id) {
        setSelectedFolderId(folder.id);
      }
    },
    onFolderDeleted: (_folderId, parentFolderId) => {
      if (currentScopeKeyRef.current !== scopeStorageKey) return;
      overlayControls.set('deleteFolder', null);
      setSelectedFolderId(parentFolderId ?? UNFILED_FOLDER_ID);
    },
    onNoteDeleted: (note) => {
      dispatchSyncActivity({ type: 'save_abandoned', key: noteSyncKey(note) });
      removeRecentNoteEntry(note);
      noteWorkspace.closeByNoteIdentity(note);
      if (currentScopeKeyRef.current === scopeStorageKey) overlayControls.set('deleteNote', null);
    },
    onNoteMoved: (note) => {
      noteWorkspace.syncNoteSummary(note);
      // The selected folder goes with the open note, so the tree goes on to highlight that note.
      if (noteIdentityMatches(selectedNote, note)) setSelectedFolderId(note.folderPaths?.at(-1)?.id ?? UNFILED_FOLDER_ID);
    },
  });
  const saveDraftNote = useCallback((tab: DraftOpenNoteTab, input: { title?: string; content?: string }, newTitle?: string) => {
    if (usingInitialDrafts) {
      if (!flushWorkspace()) {
        toast.error('HackDesk could not back up this draft. Your text is still here.');
        return;
      }
      startupStore.dispatch({ type: 'save_requested', tabId: tab.tabId });
      overlayControls.set('destination', true);
    } else {
      mutations.saveNoteMutation.mutate({ draftId: tab.draftId, draft: { title: input.title ?? 'Untitled', content: input.content ?? '' }, newTitle });
    }
  }, [flushWorkspace, mutations.saveNoteMutation, overlayControls, startupStore, usingInitialDrafts]);
  // Runs the startup plan whenever what it reads changes; the store records each step as it is taken,
  // so a step never runs twice.
  const hasActiveTab = Boolean(activeTab);
  const liveScopeKey = noteWorkspace.state.scopeKey;
  const { getWorkspaceSnapshot } = noteWorkspace;
  useEffect(() => {
    // Plan only from the steps this render shows: one taken since has not reached the scope and tabs
    // read below yet, and the render it causes runs this again.
    if (startupStore.getState() !== startup) return;
    const activeVaultPath = settings ? getActiveLocalVaultPath(settings) : null;
    const commands = startupStore.advance({
      settings: settings && {
        hasToken: settings.hasHackmdApiToken,
        hasLocalVault: settings.hasLocalVault,
        activeVaultId: settings.localVault.activeVaultId ?? null,
        activeVaultLabel: activeVaultPath ? localVaultFolderName(activeVaultPath) : 'Local Vault',
        vaultIds: getLocalVaults(settings).map((vault) => vault.id),
        workspaceIds: getLocalWorkspaces(settings).map((workspace) => workspace.id),
        activeWorkspaceId: settings.localVault.activeWorkspaceId ?? null,
      },
      vault: { id: vaultSession.vaultId, changing: vaultSession.isChanging },
      scopeType: scope.type,
      initialScope: initialWorkspaceScope,
      openedOntoScope: hasWindowWorkspaceScope(),
      liveScopeKey,
      scopeKey: scopeStorageKey,
      hasActiveTab,
    });
    for (const command of commands) {
      switch (command.type) {
        case 'focus_editor':
          focusZone('editor');
          break;
        case 'move_drafts':
          try { setWorkspaceScope(command.to); }
          catch (error) { toast.error(error instanceof Error ? error.message : 'Failed to move drafts.'); }
          break;
        case 'open_scope':
          setWorkspaceScope(command.scope);
          break;
        case 'switch_vault':
          void switchLocalVault(command.vaultId).catch((error) => {
            toast.error(error instanceof Error ? error.message : 'Failed to open the vault in a new window.');
          });
          break;
        case 'activate_workspace':
          void activateLocalWorkspace(command.workspaceId).catch((error) => {
            toast.error(error instanceof Error ? error.message : 'Failed to open the workspace in a new window.');
          });
          break;
        case 'save_draft': {
          // The plan only saves once the shown workspace's tabs are live, so they are these.
          const workspace = scopeStorageKey ? getWorkspaceSnapshot(scopeStorageKey) : null;
          const tab = workspace?.tabs[command.tabId];
          if (!isDraftNoteTab(tab)) break;
          const draft = workspace ? getTabDraft(workspace, tab) : undefined;
          mutations.saveNoteMutation.mutate({ draftId: tab.draftId, draft: { title: draft?.title ?? tab.title, content: draft?.content ?? '' } });
          requestEditorFocus();
          break;
        }
      }
    }
  }, [activateLocalWorkspace, focusZone, getWorkspaceSnapshot, hasActiveTab, initialWorkspaceScope, liveScopeKey, mutations.saveNoteMutation, requestEditorFocus, scope.type, scopeStorageKey, setWorkspaceScope, settings, startup, startupStore, switchLocalVault, vaultSession.isChanging, vaultSession.vaultId]);
  const localDocumentRecovery = useLocalDocumentRecovery({
    api,
    clearDraft: noteWorkspace.clearDraft,
    documentQueries: localVault.documentQueries,
    drafts: noteWorkspace.state.drafts,
    enabled: scope.type === 'local' && !!vaultSession.vaultId && !vaultSession.isChanging,
    getTabsMatching: noteWorkspace.getTabsMatching,
    notes: workspaceLocalNotes,
    openNote: noteWorkspace.openNote,
    listsForNote,
    clearSaveFailure,
    syncNoteSummary: noteWorkspace.syncNoteSummary,
    tabs: noteWorkspace.state.tabs,
    trackRecentNote,
  });
  const remoteDocumentRecovery = useRemoteDocumentRecovery({
    clearDraft: noteWorkspace.clearDraft,
    documentQueries: remoteDocumentQueries,
    getTabsMatching: noteWorkspace.getTabsMatching,
    clearSaveFailure,
  });
  const textSearch = useNoteTextSearch(scope, finderActive ? deferredFinderState.query : '', folderTree);
  const moveHistory = useMoveHistory({
    // A folder's id is only its path in the Local Vault, and a set of them shares its storage key.
    scopeKey: scope.type === 'local' ? vaultSession.vaultId : scopeStorageKey,
    tree: folderTree,
    keepsFolderOrder: workspaceHas(scope, 'folderOrder'),
    moveNote: mutations.moveNoteMutation.mutateAsync,
    moveFolder: mutations.moveFolderMutation.mutateAsync,
  });
  const workbenchNavigator = useWorkbenchNavigator({
    deferredFinderState,
    expandNavigator,
    finderActive,
    focusNavigator: () => focusZone('navigator'),
    moveNote: (operation) => {
      const move = { note: operation.note.note, targetFolderId: operation.targetFolderId };
      void moveHistory.run([{ name: 'move-note', variables: move }]).then(([moved]) => {
        if (!moved?.note || currentScopeKeyRef.current !== scopeStorageKey) return;
        setSelectedFolderId(move.targetFolderId ?? UNFILED_FOLDER_ID);
        void requestSelectNote(moved.note, { trackRecent: true });
      });
    },
    requestSelectNote,
    selectedFolderId,
    setCollapsedFolderIds,
    setFinderState,
    setSelectedFolderId,
    textSearch,
    tree: folderTree,
  });
  const {
    canModifySelectedFolder,
    handleShowFinderResults,
    revealFolderIds,
    revealNoteEntry,
    selectedFolder,
    selectedFolderLabel,
    selectedParentFolderId,
    visibleEntries,
  } = workbenchNavigator;
  // The note header's location: a folder opens, is selected and takes focus in the tree; the
  // workspace selects none and focuses the sidebar. Any search, filter, scope or sort shows results
  // instead of the tree, so the finder goes back to its defaults first.
  const revealFolder = useCallback((folderIds: string[]) => {
    const folderId = folderIds.at(-1);
    setFinderState(DEFAULT_NOTE_FINDER_STATE);
    expandNavigator();
    revealFolderIds(folderIds);
    setSelectedFolderId(folderId ?? null);
    if (!folderId) {
      focusZone('navigator');
      return;
    }
    // The opened folders, and the tree in place of search results, render over the next frames.
    const focusRow = (framesLeft: number) => window.requestAnimationFrame(() => {
      const row = window.document.querySelector<HTMLElement>(`[data-folder-tree-folder-id="${CSS.escape(folderId)}"] [role="treeitem"]`);
      if (row) row.focus();
      else if (framesLeft > 0) focusRow(framesLeft - 1);
      else focusZone('navigator');
    });
    focusRow(10);
  }, [expandNavigator, focusZone, revealFolderIds, setFinderState, setSelectedFolderId]);
  const { getAutoSelectSuppressionKey } = useWorkbenchAutoSelection({
    autoSelectSuppressionRef,
    hasActiveDocument: Boolean(activeTab),
    isDeleting: mutations.deleteNoteMutation.isPending || mutations.deleteFolderMutation.isPending,
    manualEmptyWorkspaceRef,
    requestSelectNote,
    scopeStorageKey,
    selectedFolderId,
    selectedNote,
    visibleEntries,
  });
  const workbenchDocuments = useWorkbenchDocuments({
    activeTab,
    clearDraft: noteWorkspace.clearDraft,
    documentQueriesByKey: documentQueries.byKey,
    documentsByKey,
    drafts: noteWorkspace.state.drafts,
    latestLocalRevisionByNoteId: localDocumentRecovery.latestLocalRevisionByNoteId,
    readLatestDocument: documentQueries.readLatest,
    syncActivity,
    tabs: noteWorkspace.state.tabs,
    updateDraft: noteWorkspace.updateDraft,
  });
  const {
    documentContent,
    documentTitle,
    getTabIdentity,
    getTabSyncState,
    getTabTitle,
    getTabUnavailable,
    isTabDirty,
    noteDirty,
    selectedDocument,
  } = workbenchDocuments;

  // A note that HackMD (or a plugin) says is gone isn't offered again. The Local Vault's own list tells for its notes.
  useEffect(() => {
    for (const tab of Object.values(openTabs)) {
      const unavailable = getTabUnavailable(tab);
      if (unavailable?.kind !== 'missing' || unavailable.hasDraft) continue;
      const identity = getTabIdentity(tab);
      if (identity.provider === 'vault' || !recentNotes.some((recent) => recentNoteMatches(identity, recent))) continue;
      removeRecentNoteEntry(identity);
    }
  }, [openTabs, getTabIdentity, getTabUnavailable, recentNotes, removeRecentNoteEntry]);

  const refreshWorkspace = useElectronHomeRefresh({
    localVaultQuery: localVault.listsQuery,
    queries,
    scopeType: scope.type,
  });

  const noteTemplates = useNoteTemplates({
    api,
    folderTree,
    openDraftNote: (draft) => {
      noteWorkspace.openDraftNote(draft);
      focusZone('editor');
    },
    saveAsTemplate: mutations.saveAsTemplateMutation.mutate,
  });

  const folderCommands = useWorkbenchFolderCommands({
    currentFolders,
    folderTree,
    hasLocalVault: hasConfiguredLocalVault,
    hasToken,
    canStartDraft: usingInitialDrafts,
    moveFolder: (move) => void moveHistory.run([{ name: 'move-folder', variables: move }]),
    onChooseLocalVault: () => {
      void localVaultActions.chooseLocalVault();
    },
    openDraftNote: () => {
      noteWorkspace.openDraftNote();
      focusZone('editor');
    },
    openTemplatePicker: () => noteTemplates.setPickerOpen(true),
    scope,
    setSelectedFolderId,
    overlayControls,
  });

  const findLocalNote = useCallback((noteId: string) => {
    const owner = listsForNote({ provider: 'vault', workspace: null, id: noteId });
    const found = owner?.notes.find((candidate) => candidate.id === noteId);
    return owner && found ? { vaultId: owner.workspace, relativePath: found.path } : null;
  }, [listsForNote]);
  const vaultLists = useMemo(
    () => (vaultSession.lists ? [vaultSession.lists, ...otherVaultLists] : otherVaultLists),
    [otherVaultLists, vaultSession.lists],
  );
  const { getNoteUri, getTabUri, readNote } = usePluginDocuments({
    api,
    activeTab,
    tabs: noteWorkspace.state.tabs,
    findLocalNote,
    vaultLists,
    workbenchDocuments,
  });
  const handleExportNoteMarkdown = useCallback((target: NoteSummary) => {
    const uri = getNoteUri(target);
    if (uri) runPluginCommand('hackdesk.export.markdown', { uri });
    else toast.error(`${target.title} is no longer in its folder.`);
  }, [getNoteUri]);

  const {
    handleCopyNoteContent,
    handleCopyNoteLink,
    handleCopyNoteMarkdownLink,
    handleDeleteRequest,
    handleDuplicateNote,
    handleImportMarkdownNote,
    handleOpenEditor,
    handleOpenExternal,
  } = useDocumentCommands({
    api,
    documentContent,
    duplicateNote: mutations.duplicateNoteMutation.mutate,
    importMarkdownNote: mutations.importMarkdownNoteMutation.mutate,
    selectedDocument,
    selectedNote,
    selectedParentFolderId,
    overlayControls,
    trackRecentNote,
  });

  const {
    openNoteTarget,
    switchWorkspaceScope,
  } = useOpenNoteTarget({
    localVaultId: vaultSession.vaultId,
    listedNotes,
    expandNavigator,
    focusNavigator: () => focusZone('navigator'),
    isWorkspaceFetching,
    isWorkspaceLoading,
    removeRecentNoteEntry,
    requestSelectNote,
    revealNoteEntry,
    scope,
    setWorkspaceScope,
    teams,
    tree: folderTree,
  });
  usePluginFolders({ tree: folderTree, selectedFolderId, revealFolder });
  const { showNote } = usePluginNotes({
    api,
    listed: listedNotes,
    tree: folderTree,
    recentNotes,
    workspaceName: displayScope.label,
    searchScope: getNoteSearchScope(scope),
    vaultLists,
    workspace: noteWorkspace.state,
    getNoteUri,
    getTabUri,
    getTabDocument: workbenchDocuments.getTabDocument,
    readNote,
    openNoteTarget,
    selectTab: noteWorkspace.selectTab,
  });
  const bookSession = useBookSession({
    document: selectedDocument,
    activeTabId: noteWorkspace.activeTab?.tabId ?? null,
    tabs: noteWorkspace.state.tabs,
    openNoteTarget,
    openExternal: handleOpenExternal,
  });

  const {
    confirmCloseUnsafeTabs,
    planClose,
    requestCloseOtherTabs,
    requestCloseTab,
    requestCloseTabsToRight,
  } = useWorkbenchTabLifecycle({
    activePaneId: noteWorkspace.state.activePaneId,
    autoSelectSuppressionRef,
    closeOtherTabs: noteWorkspace.closeOtherTabs,
    closeTab: noteWorkspace.closeTab,
    closeTabsToRight: noteWorkspace.closeTabsToRight,
    focusEditor: () => focusZone('editor'),
    getAutoSelectSuppressionKey,
    getTabSyncState,
    getTabTitle,
    isTabDirty,
    isTabOpenElsewhere: noteWorkspace.isTabOpenElsewhere,
    manualEmptyWorkspaceRef,
    panes: noteWorkspace.state.panes,
    selectTab: noteWorkspace.selectTab,
    tabs: noteWorkspace.state.tabs,
    visibleEntries,
  });

  const activePaneTabIds = noteWorkspace.state.panes.find(pane => pane.paneId === noteWorkspace.state.activePaneId)?.tabIds ?? [];
  const actionHandlers = useWorkbenchActionHandlers({
    activePaneTabIds,
    openLeaderMenu,
    book: bookSession,
    chooseLocalVault: () => {
      void localVaultActions.chooseLocalVault();
    },
    copyNoteLink: handleCopyNoteLink,
    copyNoteMarkdownLink: handleCopyNoteMarkdownLink,
    duplicateNote: handleDuplicateNote,
    openMoveNotePicker: () => overlayControls.set('picker', { mode: 'move-note', search: '' }),
    openShare: () => overlayControls.set('share', true),
    reorderTab: noteWorkspace.reorderTab,
    revealLocalNote: localVaultActions.revealLocalNote,
    revealLocalVault: localVaultActions.openLocalVault,
    openKeyboardShortcuts,
    focusNextRegion: focusNextZone,
    activePaneId: noteWorkspace.state.activePaneId,
    activeTab,
    bumpAttachImageRequest,
    bumpRenameRequest,
    bumpEditorSearchRequest,
    api,
    createFolder: folderCommands.handleCreateFolder,
    createNote: folderCommands.handleCreateNote,
    createNoteFromTemplate: folderCommands.handleCreateNoteFromTemplate,
    saveAsTemplate: () => noteTemplates.saveDocumentAsTemplate(selectedDocument, { title: documentTitle, content: documentContent }),
    deleteNote: handleDeleteRequest,
    documentContent,
    documentTitle,
    duplicateActiveTab: noteWorkspace.duplicateActiveTab,
    openBlankTab: noteWorkspace.openBlankTab,
    runPluginCommand,
    showTabView,
    focusNextPane: noteWorkspace.focusNextPane,
    focusPaneToward: noteWorkspace.focusPaneToward,
    togglePaneZoom,
    equalizePanes: noteWorkspace.equalizePanes,
    splitActivePaneDown: noteWorkspace.splitActivePaneDown,
    focusNextTab: noteWorkspace.focusNextTab,
    focusPreviousPane: noteWorkspace.focusPreviousPane,
    focusPreviousTab: noteWorkspace.focusPreviousTab,
    focusWorkspaceSearch: () => {
      setHackMode(false);
      focusWorkspaceSearch();
    },
    focusZone: focusZoneShowingSidebar,
    importMarkdownNote: handleImportMarkdownNote,
    isSavingNote: isSavingActiveTab,
    moveActiveTabToOtherPane: noteWorkspace.moveActiveTabToOtherPane,
    navigateBack: noteWorkspace.navigateBack,
    navigateForward: noteWorkspace.navigateForward,
    noteDirty,
    refreshWorkspace,
    renameFolder: folderCommands.handleRenameFolder,
    requestCloseOtherTabs,
    requestCloseTab,
    requestCloseTabsToRight,
    requestDeleteFolder: folderCommands.handleDeleteFolderRequest,
    reopenLastClosedTab: noteWorkspace.reopenLastClosed,
    saveNote: (note, input) => {
      if (!activeTab || isDraftNoteTab(activeTab)) {
        return;
      }
      mutations.saveNoteMutation.mutate({ note, draft: { ...getTabDraft(noteWorkspace.state, activeTab), title: input.title, content: input.content } });
    },
    saveDraftNote,
    setEditorMode: (mode) => {
      mutations.updateSettingsMutation.mutate({
        title: settings?.title ?? defaultSettings.title,
        editor: { mode },
      });
      focusZone('editor');
    },
    selectedDocument,
    selectedFolderId: selectedFolder?.id ?? null,
    overlayControls,
    splitActiveTab: noteWorkspace.splitActiveTab,
    switchToHistory: () => overlayControls.set('history', true),
    toggleInspector: toggleNoteDetails,
    toggleKeyHints: () => {
      const keyboardNavigation = settings?.keyboardNavigation ?? defaultSettings.keyboardNavigation;
      mutations.updateSettingsMutation.mutate({
        title: settings?.title ?? defaultSettings.title,
        keyboardNavigation: { ...keyboardNavigation, keyHintsVisible: !(keyboardNavigation.keyHintsVisible ?? true) },
      });
    },
    toggleNavigator: toggleSidebar,
    toggleTheme: () => setTheme(resolvedMode === 'dark' ? 'light' : 'dark'),
    openWorkspaceSwitcher: () => {
      setHackMode(false);
      expandNavigator();
      overlayControls.set('workspaceSwitcher', true);
    },
    toggleHackMode,
    // Sort, scope and filters live in the sidebar's View options menu; show the sidebar and open it.
    openViewOptions: () => {
      setHackMode(false);
      expandNavigator();
      window.requestAnimationFrame(() => {
        window.document.querySelector<HTMLButtonElement>('#note-navigator-panel button[aria-label="View options"]')?.click();
      });
    },
    trackRecentNote,
  });

  const { actionContext, runAction } = useWorkbenchActions({
    canStartDraft: usingInitialDrafts,
    bookContentsHidden: bookSession.contentsHidden,
    bookOpen: bookSession.book !== null,
    hasLocalVault: hasConfiguredLocalVault,
    canModifySelectedFolder,
    editorMode: settings?.editor?.mode ?? defaultSettings.editor.mode,
    hasActiveTab: Boolean(activeTab),
    handlers: actionHandlers,
    inspectorCollapsed,
    isSavingNote: isSavingActiveTab,
    keyHintsVisible: settings?.keyboardNavigation?.keyHintsVisible ?? true,
    hackMode,
    navigatorCollapsed,
    noteDirty,
    noteFeatures: getNoteFeatures(selectedNote),
    selectedFolderId,
    selectedNoteId: selectedNote?.id ?? null,
    workspaceFeatures: getWorkspaceFeatures(scope),
    workspaceProblem,
    workspaceState: noteWorkspace.state,
  });

  // A shortcut with nothing to do does nothing, as in other editors, instead of explaining itself.
  const runShortcutAction = useCallback((id: Parameters<typeof runAction>[0]) => runAction(id, { quiet: true }), [runAction]);
  const runPaletteAction = useCallback((id: Parameters<typeof runAction>[0]) => {
    const context = getElectronAction(id).keyboardContext;
    if (context === 'region' || context === 'scroll') {
      const target = getLastFocusedTarget();
      window.requestAnimationFrame(() => {
        if (target?.isConnected) target.focus();
        runAction(id);
      });
      return true;
    }
    return runAction(id);
  }, [runAction, getLastFocusedTarget]);
  const { settings: pluginSettings } = usePluginContributions();
  const handlePickerClosed = usePluginWorkbench({
    overlayStore,
    listActions: () => getActionCommands(actionContext, {
      shortcuts: settings?.shortcuts,
      platform: api?.platform ?? navigator.platform,
      characterShortcutsEnabled: settings?.keyboardNavigation?.characterShortcutsEnabled ?? true,
    }),
    listChoices: () => getChoiceCommands({
      hasHackmdApiToken: settings?.hasHackmdApiToken === true,
      themeMode: theme,
      themePresetId: presetId,
      themePresets: presets,
      settingsTabs: listSettingsTabs(pluginSettings),
      connectHackmd: () => overlayControls.set('onboarding', true),
      disconnectHackmd: () => overlayControls.set('disconnectHackmd', true),
      openSettings: overlayControls.openSettings,
      selectThemeMode: setTheme,
      selectThemePreset: setPresetId,
    }),
    runAction: runPaletteAction,
    showEditor: async () => {
      // A blank tab and a note that could not be loaded have no editor.
      const hasEditor = !activeTab || !(isBlankNoteTab(activeTab) || (getTabUnavailable(activeTab) && !workbenchDocuments.getTabDocument(activeTab)));
      if (!hasEditor) throw new Error('Open a note first.');
      await showEditor();
    },
    showFinderResults: handleShowFinderResults,
  });

  useUserPlugins(() => overlayControls.openSettings('plugins'));

  useWorkbenchClosePolicy({
    api,
    backupFailed: noteWorkspace.backupFailed,
    closeTransientLayer: closeTopOverlay,
    confirmCloseUnsafeTabs,
    openTabs: noteWorkspace.state.tabs,
  });

  const openQuickCaptureDraft = useCallback(async (content: string): Promise<QuickCaptureDraftResult> => {
    if (!content.trim()) {
      return { accepted: false, error: 'Write something before capturing.' };
    }

    const guardError = getQuickCaptureDraftError({
      scope,
      hasToken,
      hasConfiguredLocalVault,
      isLocalVaultReady: !!vaultSession.vaultId && !vaultSession.isChanging,
    });
    if (guardError) {
      return { accepted: false, error: guardError };
    }

    try {
      await noteWorkspace.openRecoverableDraftNote({ content });
    } catch (error) {
      return { accepted: false, error: error instanceof Error ? error.message : 'HackDesk could not save this capture. Your text is still here.' };
    }
    focusZone('editor');
    return { accepted: true };
  }, [
    focusZone,
    hasConfiguredLocalVault,
    hasToken,
    noteWorkspace,
    vaultSession.vaultId,
    vaultSession.isChanging,
    scope,
  ]);

  // Folders start collapsed, so open the ones above the open note: it stays visible in the tree.
  const selectedNoteFolderIds = useMemo(() => folderTree.allNotes
    .find((candidate) => candidate.note.id === selectedNote?.id)?.folderPath.map((folder) => folder.id) ?? [],
  [folderTree.allNotes, selectedNote?.id]);
  useEffect(() => {
    if (!selectedNoteFolderIds.length) return;
    setExpandedFolderIds((current) => (selectedNoteFolderIds.every((id) => current.has(id))
      ? current
      : new Set([...current, ...selectedNoteFolderIds])));
  }, [selectedNoteFolderIds, setExpandedFolderIds]);

  useEffect(() => serveMicrophone(), []);

  // Translucency needs the vibrancy material only the macOS window has.
  const platform = api?.platform;
  useEffect(() => {
    if (!platform) return;
    applyWindowVibrancy(platform);
    applySidebarTranslucency();
    applyEditorTranslucency();
  }, [platform]);

  const getAgentEditorSnapshot = useCallback(() => buildAgentEditorSnapshot({
    state: noteWorkspace.state,
    windowScope: getNoteSearchScope(scope),
    findLocalNote,
    getTabTitle,
    getTabContent: workbenchDocuments.getTabContent,
    isTabDirty,
    readSelection: readActiveEditorSelection,
  }), [findLocalNote, getTabTitle, isTabDirty, noteWorkspace.state, scope, workbenchDocuments.getTabContent]);

  const agentActions = useAgentActions({
    actionContext,
    runAction,
    operations: {
      activeTab,
      selectedDocument,
      shown: { title: documentTitle, content: documentContent },
      folderTree,
      selectedFolder,
      selectedParentFolderId,
      workspaceProvider: getWorkspaceProvider(scope),
      templates: noteTemplates.templates,
      saveDraft: usingInitialDrafts ? null : ({ draftId }, draft) => mutations.saveNoteMutation.mutateAsync({ draftId, draft }),
      saveNote: (note, draft, newTitle) => (
        mutations.saveNoteMutation.mutateAsync({ note, draft: { ...(activeTab && getTabDraft(noteWorkspace.state, activeTab)), ...draft }, newTitle })
      ),
      duplicateNote: mutations.duplicateNoteMutation.mutateAsync,
      saveAsTemplate: (draft) => mutations.saveAsTemplateMutation.mutateAsync({ ...draft, templatesFolderId: findTemplatesFolder(folderTree)?.id ?? null }),
      openTemplate: noteTemplates.openTemplate,
      moveNote: (note, targetFolderId) => moveHistory.runOne({ name: 'move-note', variables: { note, targetFolderId } }),
      deleteNote: (note) => mutations.deleteItem({ note }),
      updateNote: (note, input) => mutations.updateNoteMutation.mutateAsync({ note, input }),
      createFolder: (name, parent) => mutations.createFolderMutation.mutateAsync({ name, parent }),
      renameFolder: (folderId, name) => mutations.renameFolderMutation.mutateAsync({ folderId, input: { name } }),
      deleteFolder: (folder) => mutations.deleteItem({ folder }),
      getNoteUri,
      planClose: (which, tab) => planClose(which, noteWorkspace.state.activePaneId, tab.tabId),
      clearOfflineCopies: async () => { await api?.noteIndex?.clear(); },
    },
    getSnapshot: getAgentEditorSnapshot,
    showNote,
    showWorkspace: (workspace, folder) => {
      overlayControls.close('trash');
      overlayControls.close('history');
      if (workspace.type === 'local') return folder === undefined ? undefined : switchLocalVault(folder);
      const { teamPath } = workspace;
      switchWorkspaceScope(teamPath === null
        ? { type: 'personal', label: 'My Workspace' }
        : { type: 'team', label: teams.find((team) => team.path === teamPath)?.name ?? teamPath, teamPath });
    },
  });

  const { openAgentTab: openAgentTabIn } = noteWorkspace;
  const openAgentTab = useCallback((input: AgentTabInput) => {
    const { vault } = input;
    if (!vault || (scope.type === 'local' && findLocalNote(parseDraftKey(input.draftKey)!.id))) return openAgentTabIn(input, scopeStorageKey);
    const sharesWorkspace = localWorkspaceId && openLocalWorkspace?.vaultIds.includes(vault.settingsId);
    return openAgentTabIn(input, getScopeStorageKey({
      type: 'local', label: '', vaultId: vault.vaultId, ...(sharesWorkspace ? { workspaceId: localWorkspaceId } : {}),
    }));
  }, [findLocalNote, localWorkspaceId, openAgentTabIn, openLocalWorkspace, scope.type, scopeStorageKey]);

  // The window can act on a request from outside: open a path, or take a Quick Hack capture.
  const readyForOutsideRequests = settingsReady && !vaultSession.isChanging && (startup.workspaceResolved || usingInitialDrafts);
  const requestOpenPath = useOpenPathRequests({
    ready: readyForOutsideRequests,
    shownVaultId: scope.type === 'local' ? vaultSession.vaultId : null,
    loading: isWorkspaceLoading || isWorkspaceFetching,
    findNoteTitle: useCallback((noteId: string) => noteSummariesById.get(noteId)?.note.title, [noteSummariesById]),
    switchLocalVault,
    addLocalVaultFolder: localVaultActions.addLocalVaultFolder,
    openNote: useCallback(({ vaultId, noteId, title }: { vaultId: string; noteId: string; title: string }) => {
      openNoteTarget({ vaultId, noteId, provider: 'vault', workspace: null, title, shortId: noteId, lastOpenedAtMillis: Date.now() });
    }, [openNoteTarget]),
  });

  const itemCommands = createTreeItemCommands({
    tree: folderTree,
    scope,
    overlayControls,
    runMoves: (moves) => void moveHistory.run(moves),
    deleteItems: mutations.deleteItems,
    requestDeleteNote: handleDeleteRequest,
    requestDeleteFolder: folderCommands.handleDeleteFolderRequest,
  });
  const handleFilesAdd = useAddFiles({ api, scope, addFiles: mutations.addFilesMutation.mutate, openPath: requestOpenPath });
  const fileDragOut = useFileDragOut({
    api,
    localVaultId: vaultSession.vaultId,
    moveItems: itemCommands.moveItems,
    addFiles: (files, folderId, from) => void handleFilesAdd(files, folderId, from),
  });

  useElectronHomeShellEffects({
    api,
    expandedFolderIds,
    openQuickCaptureDraft,
    getAgentEditorSnapshot,
    agentActions,
    openAgentTab,
    openPath: requestOpenPath,
    runAction,
    folderStateKey: workspaceState.folderStateKey,
    // A configured vault is still opening until it has an id; the capture waits for it.
    captureReady: readyForOutsideRequests && (scope.type !== 'local' || !hasConfiguredLocalVault || Boolean(vaultSession.vaultId)),
  });

  const openHackmdTokenSetup = useCallback(() => {
    overlayControls.set('onboarding', true);
  }, [overlayControls]);
  const openSettingsTab = overlayControls.openSettings;
  const { handleNoteMove } = workbenchNavigator;
  const moveToPickedFolder = (folder: FolderSearchResult) => {
    // What the picker was opened for; closing it clears that (and hands back to New Note).
    const action = overlayStore.getState().picker?.target;
    const targetFolderId = folder.id === UNFILED_FOLDER_ID ? null : folder.id;
    if (action?.type === 'create') { setSelectedFolderId(targetFolderId ?? UNFILED_FOLDER_ID); return; }
    if (action?.type === 'items') { itemCommands.moveItems(action.items, targetFolderId); return; }
    const entry = folderTree.allNotes.find(candidate => candidate.note.id === (action?.type === 'note' ? action.note.id : selectedNote?.id));
    if (!entry) {
      toast.info('Select a note in this workspace first.');
      return;
    }
    handleNoteMove({ note: entry, targetFolderId, changed: getNoteCurrentFolderId(entry) !== targetFolderId });
  };

  const workspaceNavigation = useMemo(() => getWorkspaceNavigationTeams(
    teams,
    settings?.workspaceNavigation?.pinnedTeamIds ?? null,
  ), [settings?.workspaceNavigation?.pinnedTeamIds, teams]);
  const switchWorkspaceAtIndex = useCallback((workspaceIndex: number) => {
    if (workspaceIndex === 0) {
      switchWorkspaceScope({ type: 'personal', label: 'My Workspace' });
      return true;
    }

    const team = workspaceNavigation.pinnedTeams[workspaceIndex - 1];
    if (!team || workspaceIndex > 8) {
      return false;
    }

    switchWorkspaceScope({ type: 'team', label: team.name, teamPath: team.path });
    return true;
  }, [switchWorkspaceScope, workspaceNavigation.pinnedTeams]);

  useWorkbenchShortcuts({
    activeFinderState,
    closeTransientLayer: closeTopOverlay,
    characterShortcutsEnabled: settings?.keyboardNavigation?.characterShortcutsEnabled ?? true,
    handleCreateNote: folderCommands.handleCreateNote,
    noteDirty,
    openLeaderMenu,
    platform: api?.platform ?? navigator.platform,
    refreshWorkspace,
    runAction: runShortcutAction,
    selectedFolderId,
    setFinderState,
    setSelectedFolderId,
    shortcuts: settings?.shortcuts,
    switchWorkspaceAtIndex,
  });

  const backupNotice = useWorkspaceBackupNotice({ api, workspace: noteWorkspace });
  const { copyDraftText, exportDraftText } = useDraftTextActions(api);
  const readBackgroundTabDocument = useCallback(async (originScopeKey: string, tab: OpenNoteTab) => {
    const identity = getSavedTabNoteIdentity(tab);
    if (!api || !identity) return undefined;
    if (identity.provider === 'vault') {
      // Only a note of the scope on screen: any folder of an open set, read from the folder that
      // holds it. A tab left behind in another scope is never read here.
      const owner = listsForNote(identity);
      if (!owner || originScopeKey !== currentScopeKeyRef.current) return undefined;
      return readVaultDocument(api, identity, owner);
    }
    const result = await readRemoteNote(api, identity);
    return result.source === 'error' ? undefined : result.data;
  }, [api, listsForNote]);
  const { attachImageToTab, cancelImageUpload, uploadingTabIds } = useTabImageUploads({
    scopeKey: noteWorkspace.state.scopeKey,
    getTabDocument: workbenchDocuments.getTabDocument,
    getWorkspaceSnapshot: noteWorkspace.getWorkspaceSnapshot,
    replaceTabPlaceholder: noteWorkspace.replaceTabPlaceholder,
    readTabDocument: readBackgroundTabDocument,
    uploadImage: (note, input, signal) => mutations.uploadNoteImageMutation.mutateAsync({ note, input, signal }),
  });
  const retryDocumentLoad = useCallback((tab: OpenNoteTab) => {
    const identity = getSavedTabNoteIdentity(tab);
    if (!identity) return;
    void Promise.resolve(documentQueries.refetchByIdentity(identity)).catch(() => undefined);
  }, [documentQueries]);
  const homeStatus = useElectronHomeStatus({
    isLocalVaultLoading: vaultSession.isLoading,
    isLocalVaultFetching: vaultSession.listsQuery.isFetching || vaultSession.isChanging,
    canCreate: usingInitialDrafts || canUseCurrentWorkspace,
    features: getWorkspaceFeatures(scope),
    isWorkspaceLoading,
    workspaceProblem,
    finderActive,
    hasLocalVault: hasConfiguredLocalVault,
    hasToken: canUseCurrentWorkspace,
    localVaultError: vaultSession.error ?? (localVault.listsQuery.error instanceof Error
      ? localVault.listsQuery.error.message
      : null),
    localVaultSkippedFiles: vaultSession.lists?.skippedFiles,
    mutations,
    queries,
    scope,
    selectedFolder,
  });
  const handleNewTab = useCallback((paneId?: string) => {
    const targetPaneId = typeof paneId === 'string' ? paneId : undefined;
    if (targetPaneId && targetPaneId !== noteWorkspace.state.activePaneId) {
      noteWorkspace.focusPane(targetPaneId);
      if (usingInitialDrafts) {
        noteWorkspace.openDraftNote({ paneId: targetPaneId });
        focusZone('editor');
        return;
      }
      const targetPane = noteWorkspace.state.panes.find((pane) => pane.paneId === targetPaneId);
      const hasPaneTab = Boolean(targetPane?.activeTabId);
      if (readNewTabOpens() === 'empty') {
        noteWorkspace.openBlankTab(targetPaneId);
        if (hasPaneTab) focusZone('editor');
        return;
      }
      if (hasPaneTab) {
        noteWorkspace.duplicateActiveTab(targetPaneId);
        focusZone('editor');
        return;
      }
      showCommandPalette();
      return;
    }
    runShortcutAction('new-tab');
  }, [focusZone, noteWorkspace, runShortcutAction, usingInitialDrafts]);
  const workspaceProps = useHomeWorkspaceProps({
    api,
    openNoteTarget,
    revealFolder,
    saveAsTemplate: () => noteTemplates.saveDocumentAsTemplate(selectedDocument, { title: documentTitle, content: documentContent }),
    localVaultId: vaultSession.vaultId,
    pluginProviders,
    workspaceFolders,
    uploadingTabIds,
    actions: {
      saveDraftNote,
      togglePaneZoom,
      attachImageToTab,
      cancelImageUpload,
      copyDraftText,
      exportDraftText,
      retryDocumentLoad,
      handleCopyNoteContent,
      handleCopyNoteLink,
      handleCopyNoteMarkdownLink,
      handleDeleteRequest,
      handleDuplicateNote,
      handleExportNoteMarkdown,
      showTabView,
      handleImportMarkdownNote,
      handleFilesAdd: fileDragOut.dropFiles,
      handleRowsDrag: fileDragOut.followDrag,
      stepMoves: (kind) => moveHistory[kind](),
      handleCreateNoteFromTemplate: folderCommands.handleCreateNoteFromTemplate,
      handleHackmdDisconnected,
      handleNoteKeep,
      handleNoteSelect,
      handleOpenEditor,
      handleOpenExternal,
      openHackmdTokenSetup,
      openVaultSettings: () => openSettingsTab('vault'),
      openPalette: showCommandPalette,
      openQuickOpen: showQuickOpen,
      setFinderState,
      switchWorkspaceScope,
      openTrashNote: (note) => void requestSelectNote(note, { focusEditor: true }),
      renameNoteInline: (note, name) => mutations.updateNoteMutation.mutate({ note, input: { title: name } }),
      moveNoteRequest: (note) => overlayControls.set('picker', { mode: 'move-note', search: '', target: { type: 'note', note } }),
      moveFolderRequest: (id) => {
        const folder = folderTree.nodesById.get(id);
        if (folder) overlayControls.set('picker', { mode: 'move-folder', search: '', target: { type: 'items', items: { notes: [], folders: [folder] } } });
      },
      ...itemCommands,
      chooseNewNoteLocation: (folderId) => {
        folderCommands.handleCreateNoteInside(folderId);
      },
    },
    activeFinderState,
    collapsedFolderIds,
    displayScope,
    documents: workbenchDocuments,
    editorRequests,
    consumeEditorRequest,
    editorMode: settings?.editor?.mode ?? defaultSettings.editor.mode,
    folderCommands,
    folderTree,
    getTabSyncState,
    homeStatus,
    inspectorCollapsed,
    isPaneInspectorCollapsed,
    localDocumentRecovery,
    remoteDocumentRecovery,
    localVaultActions,
    mutations,
    navigator: workbenchNavigator,
    navigatorCollapsed,
    navigatorWidth,
    noteWorkspace,
    refreshWorkspace,
    selectedFolderId,
    selectedNote,
    setNavigatorWidth,
    settings,
    tabLifecycle: {
      requestCloseOtherTabs,
      requestCloseTab,
      requestCloseTabsToRight,
    },
    teams,
    toggleInspectorCollapsed: toggleNoteDetails,
    toggleNavigatorCollapsed: toggleSidebar,
    user,
    overlayControls,
    onNewTab: handleNewTab,
    recentNotes,
  });
  const overlayProps = useHomeOverlayProps({
    api,
    picker: {
      state: overlays.picker,
      folderTree,
      selectedFolderId,
      onStateChange: (next) => overlayControls.set('picker', next),
      onPickFolder: moveToPickedFolder,
      onClosed: handlePickerClosed,
    },
    overlayControls,
    displayScope,
    localVaultActions,
    localVaultError: vaultSession.error ?? (localVault.listsQuery.error instanceof Error
      ? localVault.listsQuery.error.message
      : null),
    localVaultNoteCount: vaultSession.lists?.notes.length,
    mutations,
    onHackmdDisconnected: handleHackmdDisconnected,
    onChooseNoteLocation: () => {
      overlayControls.set('createNote', { ...overlays.createNote, open: false });
      overlayControls.set('picker', { mode: 'choose-note-folder', search: '', target: { type: 'create', title: overlays.createNote.title } });
    },
    selectedFolderLabel,
    onOnboardingConnected: handleOnboardingConnected,
    settings,
  });

  const leaderLevel = overlays.leaderPath && getLeaderLevel(overlays.leaderPath, {
    actionContext,
    shortcuts: settings?.shortcuts,
    platform: api?.platform ?? navigator.platform,
    characterShortcutsEnabled: settings?.keyboardNavigation?.characterShortcutsEnabled ?? true,
  });
  const shortcutContext = useMemo(() => ({ shortcuts: settings?.shortcuts, platform: api?.platform ?? navigator.platform, characterShortcutsEnabled: settings?.keyboardNavigation?.characterShortcutsEnabled ?? true }), [settings?.shortcuts, settings?.keyboardNavigation?.characterShortcutsEnabled, api?.platform]);

  const chooseDraftDestination = async (destination: 'local' | 'hackmd') => {
    overlayControls.set('destination', false);
    try {
      if (destination === 'hackmd') {
        if (hasToken) setWorkspaceScope(DEFAULT_WORKSPACE_SCOPE);
        else overlayControls.set('onboarding', true);
      } else if (settings?.hasLocalVault && vaultSession.vaultId && !vaultSession.isChanging) {
        const activePath = getActiveLocalVaultPath(settings);
        setWorkspaceScope({ type: 'local', label: activePath ? localVaultFolderName(activePath) : 'Local Vault', vaultId: vaultSession.vaultId });
      } else if (!await localVaultActions.chooseLocalVault()) {
        startupStore.dispatch({ type: 'save_cancelled' });
        requestEditorFocus();
      }
    } catch (error) {
      startupStore.dispatch({ type: 'save_cancelled' });
      toast.error(error instanceof Error ? error.message : 'Failed to move drafts.');
      requestEditorFocus();
    }
  };

  if (!api) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background-muted text-sm text-text-subtle">
        Electron API is unavailable.
      </div>
    );
  }

  return (
    <OverlayStoreProvider store={overlayStore}>
    <DialogReturnFocusProvider value={getDialogReturnFocus}>
    <ActionShortcutContext.Provider value={shortcutContext}>
      <KeyboardNavigation workspaceKey={scopeStorageKey} shortcuts={settings?.shortcuts} platform={api.platform} characterEnabled={settings?.keyboardNavigation?.characterShortcutsEnabled ?? true}>
        <div data-hack-mode={hackMode || undefined} className="app-chrome flex h-dvh flex-col overflow-hidden bg-(--background-chrome) text-text-default">
          <BookSessionContext.Provider value={bookSession}>
            <TeamNameLookupContext.Provider value={lookupTeamName}>
            <LocalVaultNameContext.Provider value={(() => {
              const activePath = settings ? getActiveLocalVaultPath(settings) : null;
              return activePath ? localVaultFolderName(activePath) : null;
            })()}>
            <NoteSummaryLookupContext.Provider value={lookupNoteSummary}>
              <AgentEditsProvider notes={unsavedNotes} scopeKey={scopeStorageKey}>
                <ElectronHomeWorkspace {...workspaceProps} backupNotice={backupNotice} />
              </AgentEditsProvider>
            </NoteSummaryLookupContext.Provider>
            </LocalVaultNameContext.Provider>
            </TeamNameLookupContext.Provider>
          </BookSessionContext.Provider>
          {leaderLevel ? (
            <LeaderMenu
              level={leaderLevel}
              onPathChange={(path) => overlayControls.set('leaderPath', path)}
              onClose={() => overlayControls.set('leaderPath', null)}
              onRun={id => runPaletteAction(id)}
            />
          ) : null}
          {/* Appearance → Status line hides it outright; otherwise it shows while there's anything to say. */}
          {statusLineVisible ? (
            <KeyHintBar
              actionContext={actionContext}
              leader={leaderLevel}
              shortcuts={settings?.shortcuts}
              platform={api.platform}
              characterShortcutsEnabled={settings?.keyboardNavigation?.characterShortcutsEnabled ?? true}
              onOpenShortcuts={openKeyboardShortcuts}
              onRunCommand={runPaletteAction}
              splitStatusLine={splitStatusLine}
              sidebarPanelId={NOTE_NAVIGATOR_PANEL_ID}
              navigatorCollapsed={navigatorCollapsed}
              keyHintsVisible={settings?.keyboardNavigation?.keyHintsVisible ?? true}
            />
          ) : null}

          <DraftDestinationDialog
            open={overlays.destination}
            onCloseComplete={() => { if (!startupStore.getState().pendingSave) requestEditorFocus(); }}
            onOpenChange={open => {
              overlayControls.set('destination', open);
              if (!open) { startupStore.dispatch({ type: 'save_cancelled' }); requestEditorFocus(); }
            }}
            onChoose={destination => { void chooseDraftDestination(destination); }}
          />
          <ElectronHomeOverlays {...overlayProps} dialogs={{
            ...overlayProps.dialogs,
            onOnboardingOpenChange: open => {
              overlayControls.set('onboarding', open);
              const configured = queryClient.getQueryData<ElectronSafeSettings>(['electron', 'settings']);
              if (!open && !configured?.hasHackmdApiToken && !configured?.hasLocalVault) {
                startupStore.dispatch({ type: 'save_cancelled' });
                requestEditorFocus();
              }
            },
          }} />
          <TemplatePickerDialog
            open={noteTemplates.pickerOpen}
            onOpenChange={noteTemplates.setPickerOpen}
            templates={noteTemplates.templates}
            onChoose={noteTemplates.chooseTemplate}
          />
          <AgentQuestionHost />
          {folderPicker.dialog}
          <ConfirmDialogHost />
          {shortcutHelp ? <KeyboardShortcutsDialog
            open region={shortcutHelp.region} returnFocus={shortcutHelp.target}
            shortcuts={settings?.shortcuts} platform={api.platform}
            characterShortcutsEnabled={settings?.keyboardNavigation?.characterShortcutsEnabled ?? true}
            onOpenChange={open => { if (!open) { overlayControls.set('shortcutHelp', null); focusZone(shortcutHelp.region); } }}
            onCustomize={() => { overlayControls.set('shortcutHelp', null); overlayControls.openSettings('shortcuts'); }}
          /> : null}
        </div>
      </KeyboardNavigation>
    </ActionShortcutContext.Provider>
    </DialogReturnFocusProvider>
    </OverlayStoreProvider>
  );
}
