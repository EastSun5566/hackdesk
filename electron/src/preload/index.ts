import { contextBridge, ipcRenderer } from 'electron';

import type { SaveRequest } from '../../../src/core/documents/save-notes';
import type { UnsavedNotesMessage, UnsavedNotesRequest } from '../../../src/core/documents/unsaved-notes';
import type { PluginPermission } from '../../../src/core/plugin-manifest';
import type { AgentProposalDecision, AgentRequestAck } from '../../../src/lib/agent-bridge';
import type {
  ConfirmDialogOptions,
  CreateFolderInput,
  CreateNoteInput,
  ElectronSettingsUpdate,
  FatalRendererError,
  FolderOrder,
  HackDeskCloseRequest,
  HackDeskCommandPaletteCommand,
  HackDeskElectronAPI,
  HackmdChange,
  HackmdRequestOptions,
  NewWindowInput,
  ThemeSurfaceInput,
  OpenTextFileInput,
  OpenHackmdEditorInput,
  PresentationDeck,
  QuickCaptureSubmissionAck,
  SaveTextFileInput,
  UpdateFolderInput,
  UpdateNoteInput,
  UploadNoteImageInput,
  NoteVersionRef,
  NoteCommentsQuery,
  NoteVersionsQuery,
  CreateNoteVersionInput,
  UpdateNoteVersionInput,
  PopupMenuInput,
  WindowControlAction,
  WindowPresentationState,
} from '../../../src/lib/electron-api';
import type {
  LocalDirectoryBrowseResult,
  LocalVaultActivateResult,
  LocalVaultChangeEvent,
  LocalVaultChoosePathInput,
  LocalVaultFolderMeasure,
  LocalVaultCreateDirectoryInput,
  LocalVaultCreateDirectoryResult,
  LocalVaultCreateFolderInput,
  LocalVaultFolderTargetInput,
  LocalVaultForgetResult,
  LocalWorkspaceMutation,
  LocalWorkspaceMutationResult,
  LocalVaultCreateNoteInput,
  LocalVaultImportAttachmentInput,
  LocalVaultMoveFolderInput,
  LocalVaultMoveNoteInput,
  LocalVaultRenameFolderInput,
  LocalVaultRenameNoteInput,
  LocalVaultRevealFolderInput,
  LocalVaultRevealNoteInput,
  LocalVaultSnapshot,
  LocalVaultTrashFolderInput,
  LocalVaultVaultIdInput,
  LocalVaultTrashNoteInput,
  LocalVaultWriteInput,
} from '../../../src/lib/local-vault';
import type { PluginDataChange, PluginDataUpdate, PluginLogEntry, PluginQuestion, RunningPlugins } from '../../../src/lib/user-plugins';
import type { AiProviderId, AiTurnDelta, AiTurnInput, AskNotesInput } from '../../../src/lib/ai';
import type { WindowTranslucency } from '../../../src/lib/window-translucency';
import type { DictationEvent, DictationEventMessage, DictationInstallInput, DictationStartInput } from '../../../src/lib/dictation';
import type { NoteBacklinksInput, NotePassagesInput, NoteSearchInput, ResolveNoteLinkInput } from '../../../src/lib/note-index';
import { ELECTRON_CHANNELS } from '../shared/channels';

/** Passes a request's streamed dictation events to `onEvent` until the request settles. */
function withDictationEvents<T>(requestId: string, onEvent: (event: DictationEvent) => void, invoke: () => Promise<T>) {
  const listener = (_event: Electron.IpcRendererEvent, message: DictationEventMessage) => {
    if (message.requestId === requestId) onEvent(message.event);
  };
  ipcRenderer.on(ELECTRON_CHANNELS.dictationEvent, listener);
  return invoke().finally(() => {
    ipcRenderer.removeListener(ELECTRON_CHANNELS.dictationEvent, listener);
  });
}

function resolveRendererPlatform() {
  // Only unpackaged main-process runs pass this flag via BrowserWindow webPreferences.additionalArguments.
  const override = process.argv
    .find((arg) => arg.startsWith('--hackdesk-renderer-platform='))
    ?.slice('--hackdesk-renderer-platform='.length);
  return override === 'darwin' || override === 'linux' || override === 'win32' ? override : process.platform;
}

/**
 * The main process sends commands once the page has loaded, which can be before React subscribes:
 * a window opened to take a Quick Hack capture or a file path gets its command that early. Hold
 * those until the first subscriber, so they are answered instead of lost.
 */
const commandListeners = new Set<(command: HackDeskCommandPaletteCommand) => void>();
const earlyCommands: HackDeskCommandPaletteCommand[] = [];
ipcRenderer.on(ELECTRON_CHANNELS.appCommand, (_event, command: HackDeskCommandPaletteCommand) => {
  if (commandListeners.size === 0) {
    earlyCommands.push(command);
    return;
  }
  for (const listener of commandListeners) listener(command);
});

const api: HackDeskElectronAPI = {
  getRuntimeEnvironment: () => 'electron',
  platform: resolveRendererPlatform(),
  settings: {
    get: () => ipcRenderer.invoke(ELECTRON_CHANNELS.settingsGet),
    update: (settings: ElectronSettingsUpdate) => ipcRenderer.invoke(ELECTRON_CHANNELS.settingsUpdate, settings),
    importHackmdCliToken: () => ipcRenderer.invoke(ELECTRON_CHANNELS.settingsImportHackmdCliToken),
  },
  hackmd: {
    cancelRequest: (requestId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdCancelRequest, requestId),
    validateToken: (token: string, options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdValidateToken, token, options),
    getCurrentUser: (options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetCurrentUser, options),
    listTeams: (options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListTeams, options),
    listNotes: (options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListNotes, options),
    listTeamNotes: (teamPath: string, options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListTeamNotes, teamPath, options),
    listHistory: (limit?: number, options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListHistory, limit, options),
    listFolders: (options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListFolders, options),
    listTeamFolders: (teamPath: string, options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListTeamFolders, teamPath, options),
    getFolder: (folderId: string, options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetFolder, folderId, options),
    getTeamFolder: (teamPath: string, folderId: string, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetTeamFolder, teamPath, folderId, options)
    ),
    getFolderOrder: (options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetFolderOrder, options),
    getTeamFolderOrder: (teamPath: string, options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetTeamFolderOrder, teamPath, options),
    createFolder: (input: CreateFolderInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdCreateFolder, input),
    createTeamFolder: (teamPath: string, input: CreateFolderInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdCreateTeamFolder, teamPath, input)
    ),
    updateFolder: (folderId: string, input: UpdateFolderInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUpdateFolder, folderId, input)
    ),
    updateTeamFolder: (teamPath: string, folderId: string, input: UpdateFolderInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUpdateTeamFolder, teamPath, folderId, input)
    ),
    deleteFolder: (folderId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdDeleteFolder, folderId),
    deleteTeamFolder: (teamPath: string, folderId: string) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdDeleteTeamFolder, teamPath, folderId)
    ),
    updateFolderOrder: (order: FolderOrder) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUpdateFolderOrder, order),
    updateTeamFolderOrder: (teamPath: string, order: FolderOrder) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUpdateTeamFolderOrder, teamPath, order)
    ),
    getNote: (noteId: string, teamPath?: string | null, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetNote, noteId, teamPath, options)
    ),
    getNoteIfChanged: (noteId: string, teamPath: string | null, etag: string, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetNoteIfChanged, noteId, teamPath, etag, options)
    ),
    resolveNote: (ref: string, options?: HackmdRequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdResolveNote, ref, options),
    createNote: (input: CreateNoteInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdCreateNote, input),
    createTeamNote: (teamPath: string, input: CreateNoteInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdCreateTeamNote, teamPath, input)
    ),
    updateNote: (noteId: string, input: UpdateNoteInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUpdateNote, noteId, input)
    ),
    updateTeamNote: (teamPath: string, noteId: string, input: UpdateNoteInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUpdateTeamNote, teamPath, noteId, input)
    ),
    deleteNote: (noteId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdDeleteNote, noteId),
    restoreNote: (noteId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdRestoreNote, noteId),
    listTrash: (teamPath: string | null, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListTrash, teamPath, options)
    ),
    restoreNotes: (noteIds: string[], teamPath: string | null) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdRestoreNotes, noteIds, teamPath),
    onDidChange: (callback: (change: HackmdChange) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, change: HackmdChange) => callback(change);
      ipcRenderer.on(ELECTRON_CHANNELS.hackmdDidChange, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.hackmdDidChange, listener);
      };
    },
    listNoteComments: (noteId: string, query: NoteCommentsQuery, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListNoteComments, noteId, query, options)
    ),
    setNoteCommentResolved: (noteId: string, commentId: string, resolved: boolean) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdSetNoteCommentResolved, noteId, commentId, resolved)
    ),
    deleteTeamNote: (teamPath: string, noteId: string) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdDeleteTeamNote, teamPath, noteId)
    ),
    uploadNoteImage: (noteId: string, input: UploadNoteImageInput, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUploadNoteImage, noteId, input, options)
    ),
    listNoteVersions: (noteId: string, query: NoteVersionsQuery, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListNoteVersions, noteId, query, options)
    ),
    getNoteVersion: (noteId: string, versionId: string, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetNoteVersion, noteId, versionId, options)
    ),
    createNoteVersion: (noteId: string, input: CreateNoteVersionInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdCreateNoteVersion, noteId, input)
    ),
    updateNoteVersion: (noteId: string, versionId: string, input: UpdateNoteVersionInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdUpdateNoteVersion, noteId, versionId, input)
    ),
    compareNoteVersions: (noteId: string, base: NoteVersionRef, target: NoteVersionRef, options?: HackmdRequestOptions) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdCompareNoteVersions, noteId, base, target, options)
    ),
  },
  ai: {
    listProviders: () => ipcRenderer.invoke(ELECTRON_CHANNELS.aiListProviders),
    refreshProvider: (providerId: AiProviderId) => ipcRenderer.invoke(ELECTRON_CHANNELS.aiRefreshProvider, providerId),
    runTurn: (input: AiTurnInput, onDelta: (text: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, delta: AiTurnDelta) => {
        if (delta.requestId === input.requestId) onDelta(delta.text);
      };
      ipcRenderer.on(ELECTRON_CHANNELS.aiTurnDelta, listener);
      return ipcRenderer.invoke(ELECTRON_CHANNELS.aiRunTurn, input).finally(() => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.aiTurnDelta, listener);
      });
    },
    askNotes: (input: AskNotesInput, onDelta: (text: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, delta: AiTurnDelta) => {
        if (delta.requestId === input.requestId) onDelta(delta.text);
      };
      ipcRenderer.on(ELECTRON_CHANNELS.aiTurnDelta, listener);
      return ipcRenderer.invoke(ELECTRON_CHANNELS.aiAskNotes, input).finally(() => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.aiTurnDelta, listener);
      });
    },
    cancelTurn: (requestId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.aiCancelTurn, requestId),
    prewarm: (providerId: AiProviderId) => ipcRenderer.invoke(ELECTRON_CHANNELS.aiPrewarm, providerId),
  },
  dictation: {
    status: () => ipcRenderer.invoke(ELECTRON_CHANNELS.dictationStatus),
    install: (input: DictationInstallInput, onEvent: (event: DictationEvent) => void) => (
      withDictationEvents(input.requestId, onEvent, () => ipcRenderer.invoke(ELECTRON_CHANNELS.dictationInstall, input))
    ),
    start: (input: DictationStartInput, onEvent: (event: DictationEvent) => void) => (
      withDictationEvents(input.requestId, onEvent, () => ipcRenderer.invoke(ELECTRON_CHANNELS.dictationStart, input))
    ),
    stop: (requestId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.dictationStop, requestId),
    cancel: (requestId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.dictationCancel, requestId),
  },
  agentBridge: {
    getInfo: () => ipcRenderer.invoke(ELECTRON_CHANNELS.agentBridgeGetInfo),
    installSkill: () => ipcRenderer.invoke(ELECTRON_CHANNELS.agentBridgeInstallSkill),
    removeSkill: () => ipcRenderer.invoke(ELECTRON_CHANNELS.agentBridgeRemoveSkill),
    resetAccess: () => ipcRenderer.invoke(ELECTRON_CHANNELS.agentBridgeResetAccess),
    installCommand: () => ipcRenderer.invoke(ELECTRON_CHANNELS.agentBridgeInstallCommand),
    removeCommand: () => ipcRenderer.invoke(ELECTRON_CHANNELS.agentBridgeRemoveCommand),
  },
  noteIndex: {
    search: (input: NoteSearchInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.noteIndexSearch, input),
    findPassages: (input: NotePassagesInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.noteIndexFindPassages, input),
    status: () => ipcRenderer.invoke(ELECTRON_CHANNELS.noteIndexStatus),
    clear: () => ipcRenderer.invoke(ELECTRON_CHANNELS.noteIndexClear),
    resolveLink: (input: ResolveNoteLinkInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.noteIndexResolveLink, input),
    backlinks: (input: NoteBacklinksInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.noteIndexBacklinks, input),
  },
  localVault: {
    choose: () => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultChoose),
    browse: (path?: string) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultBrowse, { path }) as Promise<LocalDirectoryBrowseResult>
    ),
    measure: (input: LocalVaultChoosePathInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultMeasure, input) as Promise<LocalVaultFolderMeasure>
    ),
    choosePath: (input: LocalVaultChoosePathInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultChoosePath, input),
    activate: (input: LocalVaultVaultIdInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultActivate, input) as Promise<LocalVaultActivateResult>
    ),
    forget: (input: LocalVaultVaultIdInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultForget, input) as Promise<LocalVaultForgetResult>
    ),
    updateWorkspace: (mutation: LocalWorkspaceMutation) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultWorkspace, mutation) as Promise<LocalWorkspaceMutationResult>
    ),
    createDirectory: (input: LocalVaultCreateDirectoryInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultCreateDirectory, input) as Promise<LocalVaultCreateDirectoryResult>
    ),
    disconnect: () => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultDisconnect),
    getSnapshot: (input?: LocalVaultFolderTargetInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultGetSnapshot, input),
    getVaultSnapshot: (input: LocalVaultVaultIdInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultGetVaultSnapshot, input) as Promise<LocalVaultSnapshot>
    ),
    readNote: (noteId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultReadNote, noteId),
    createNote: (input: LocalVaultCreateNoteInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultCreateNote, input),
    writeNote: (input: LocalVaultWriteInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultWriteNote, input),
    renameNote: (input: LocalVaultRenameNoteInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultRenameNote, input),
    moveNote: (input: LocalVaultMoveNoteInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultMoveNote, input),
    trashNote: (input: LocalVaultTrashNoteInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultTrashNote, input),
    revealNote: (input: LocalVaultRevealNoteInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultRevealNote, input),
    importAttachment: (input: LocalVaultImportAttachmentInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultImportAttachment, input)
    ),
    createFolder: (input: LocalVaultCreateFolderInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultCreateFolder, input),
    renameFolder: (input: LocalVaultRenameFolderInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultRenameFolder, input),
    moveFolder: (input: LocalVaultMoveFolderInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultMoveFolder, input),
    trashFolder: (input: LocalVaultTrashFolderInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultTrashFolder, input),
    revealFolder: (input: LocalVaultRevealFolderInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultRevealFolder, input),
    revealRoot: (input?: LocalVaultFolderTargetInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultRevealRoot, input),
    onDidChange: (callback: (event: LocalVaultChangeEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, event: LocalVaultChangeEvent) => {
        callback(event);
      };

      ipcRenderer.on(ELECTRON_CHANNELS.localVaultDidChange, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.localVaultDidChange, listener);
      };
    },
  },
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.shellOpenExternal, url),
    openHackmdEditor: (note: OpenHackmdEditorInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.shellOpenHackmdEditor, note)
    ),
  },
  plugins: {
    open: () => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsOpen),
    confirmStarted: () => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsConfirmStarted),
    list: () => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsList),
    turnOn: (id: string, accepted?: PluginPermission[]) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsTurnOn, id, accepted),
    turnOff: (id: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsTurnOff, id),
    reload: (id: string, accepted?: PluginPermission[]) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsReload, id, accepted),
    goBack: (id: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsGoBack, id),
    remove: (id: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsRemove, id),
    start: () => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsStart),
    openFolder: () => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsOpenFolder),
    onDidChange: (callback: (running: RunningPlugins) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, running: RunningPlugins) => {
        callback(running);
      };

      ipcRenderer.on(ELECTRON_CHANNELS.pluginsChanged, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.pluginsChanged, listener);
      };
    },
    getQuestion: () => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsGetQuestion),
    onDidAsk: (callback: (question: PluginQuestion | null) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, question: PluginQuestion | null) => {
        callback(question);
      };
      ipcRenderer.on(ELECTRON_CHANNELS.pluginsAsked, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.pluginsAsked, listener);
      };
    },
    answer: (key: string, allowed: boolean) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsAnswer, key, allowed),
    log: (entry: PluginLogEntry) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsLog, entry),
    runInBackground: (commandId: string, args: unknown) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsRunInBackground, commandId, args),
    readData: () => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsReadData),
    setData: (update: PluginDataUpdate) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsSetData, update),
    onDidChangeData: (callback: (change: PluginDataChange) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, change: PluginDataChange) => {
        callback(change);
      };
      ipcRenderer.on(ELECTRON_CHANNELS.pluginsDataChanged, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.pluginsDataChanged, listener);
      };
    },
  },
  unsavedNotes: {
    send: (request: UnsavedNotesRequest) => ipcRenderer.invoke(ELECTRON_CHANNELS.unsavedNotesSend, request),
    save: (request: SaveRequest) => ipcRenderer.invoke(ELECTRON_CHANNELS.unsavedNotesSave, request),
    flush: () => ipcRenderer.invoke(ELECTRON_CHANNELS.unsavedNotesFlush),
    onMessage: (callback: (message: UnsavedNotesMessage) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, message: UnsavedNotesMessage) => {
        callback(message);
      };
      ipcRenderer.on(ELECTRON_CHANNELS.unsavedNotesChanged, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.unsavedNotesChanged, listener);
      };
    },
  },
  app: {
    confirm: (options: ConfirmDialogOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.appConfirm, options),
    exportDebugLogs: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appExportDebugLogs),
    recordFatalRendererError: (error: FatalRendererError) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.appRecordFatalRendererError, error)
    ),
    writeClipboardText: (text: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.appWriteClipboardText, text),
    notify: (input) => ipcRenderer.invoke(ELECTRON_CHANNELS.appNotify, input),
    saveTextFile: (input: SaveTextFileInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.appSaveTextFile, input),
    openTextFile: (input: OpenTextFileInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.appOpenTextFile, input),
    checkForUpdates: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appCheckForUpdates),
    newWindow: (input?: NewWindowInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.appNewWindow, input),
    setThemeSurface: (input: ThemeSurfaceInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.appSetThemeSurface, input),
    setWindowTranslucency: (level: WindowTranslucency) => ipcRenderer.invoke(ELECTRON_CHANNELS.appSetWindowTranslucency, level),
    setMenuShortcutsIgnored: (ignore: boolean) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.appSetMenuShortcutsIgnored, ignore)
    ),
    getWindowPresentationState: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appGetWindowPresentationState),
    onWindowPresentationStateChange: (callback: (state: WindowPresentationState) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: WindowPresentationState) => {
        callback(state);
      };

      ipcRenderer.on(ELECTRON_CHANNELS.appWindowPresentationStateChanged, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.appWindowPresentationStateChanged, listener);
      };
    },
    controlWindow: (action: WindowControlAction) => ipcRenderer.invoke(ELECTRON_CHANNELS.appWindowControl, action),
    getMenuBar: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appGetMenuBar),
    popupMenu: (input: PopupMenuInput) => ipcRenderer.invoke(ELECTRON_CHANNELS.appPopupMenu, input),
    getQuickCaptureShortcutStatus: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appGetQuickCaptureShortcutStatus),
    getDesktopEntryStatus: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appGetDesktopEntryStatus),
    getTrayAvailable: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appGetTrayAvailable),
    getLoginItem: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appGetLoginItem),
    setLoginItem: (openAtLogin: boolean) => ipcRenderer.invoke(ELECTRON_CHANNELS.appSetLoginItem, openAtLogin),
    setDesktopEntryInstalled: (installed: boolean) => ipcRenderer.invoke(ELECTRON_CHANNELS.appSetDesktopEntryInstalled, installed),
    submitQuickCapture: (content: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.appSubmitQuickCapture, content),
    hideQuickCapture: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appHideQuickCapture),
    resolveQuickCaptureSubmission: (ack: QuickCaptureSubmissionAck) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.appResolveQuickCaptureSubmission, ack)
    ),
    resolveAgentRequest: (ack: AgentRequestAck) => ipcRenderer.invoke(ELECTRON_CHANNELS.appResolveAgentRequest, ack),
    reportAgentProposal: (decision: AgentProposalDecision) => ipcRenderer.invoke(ELECTRON_CHANNELS.appReportAgentProposal, decision),
    openPresentation: (deck: PresentationDeck) => ipcRenderer.invoke(ELECTRON_CHANNELS.appOpenPresentation, deck),
    onCommand: (callback: (command: HackDeskCommandPaletteCommand) => void) => {
      commandListeners.add(callback);
      for (const command of earlyCommands.splice(0)) callback(command);
      return () => {
        commandListeners.delete(callback);
      };
    },
    onCloseRequest: (callback: (request: HackDeskCloseRequest) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, request: HackDeskCloseRequest) => {
        callback(request);
      };

      ipcRenderer.on(ELECTRON_CHANNELS.appCloseRequested, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.appCloseRequested, listener);
      };
    },
    confirmClose: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appConfirmClose),
    cancelClose: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appCancelClose),
    holdClose: () => ipcRenderer.invoke(ELECTRON_CHANNELS.appHoldClose),
  },
};

contextBridge.exposeInMainWorld('hackdeskAPI', api);
