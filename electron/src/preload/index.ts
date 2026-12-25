import { contextBridge, ipcRenderer } from 'electron';

import type { SaveRequest } from '../../../src/core/documents/save-notes';
import type { UnsavedNotesMessage, UnsavedNotesRequest } from '../../../src/core/documents/unsaved-notes';
import type { PluginPermission } from '../../../src/core/plugin-manifest';
import type { AgentProposalDecision, AgentRequestAck } from '../../../src/lib/agent-bridge';
import type {
  ConfirmDialogOptions,
  ElectronSettingsUpdate,
  FatalRendererError,
  HackDeskCloseRequest,
  HackDeskCommandPaletteCommand,
  HackDeskElectronAPI,
  RequestOptions,
  NewWindowInput,
  ThemeSurfaceInput,
  OpenTextFileInput,
  OpenHackmdEditorInput,
  PresentationDeck,
  QuickCaptureSubmissionAck,
  SaveTextFileInput,
  ElectronSafeSettings,
  PopupMenuInput,
  WindowControlAction,
  WindowPresentationState,
} from '../../../src/lib/electron-api';
import type {
  LocalDirectoryBrowseResult,
  LocalVaultChoosePathInput,
  LocalVaultFolderMeasure,
  LocalVaultCreateDirectoryInput,
  LocalVaultCreateDirectoryResult,
  LocalWorkspaceMutation,
  LocalVaultVaultIdInput,
} from '../../../src/lib/local-vault';
import type { PluginDataChange, PluginDataUpdate, PluginLogEntry, PluginQuestion, PluginSecretUpdate, RunningPlugins } from '../../../src/lib/user-plugins';
import type { AiProviderId, AiTurnDelta, AiTurnInput, AskNotesInput } from '../../../src/lib/ai';
import type { WindowTranslucency } from '../../../src/lib/window-translucency';
import type { DictationEvent, DictationEventMessage, DictationInstallInput, DictationStartInput } from '../../../src/lib/dictation';
import type { NoteBacklinksInput, NotePassagesInput, NoteSearchInput, ResolveNoteLinkInput } from '../../../src/lib/note-index';
import type { PluginProvider } from '../../../src/core/providers/features';
import type { WorkspaceChange, WorkspaceLists } from '../../../src/core/providers/note-provider';
import { ELECTRON_CHANNELS } from '../shared/channels';
import { runInBackground } from './run-in-background';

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
    validateToken: (token: string, options?: RequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdValidateToken, token, options),
    getCurrentUser: (options?: RequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdGetCurrentUser, options),
    listTeams: (options?: RequestOptions) => ipcRenderer.invoke(ELECTRON_CHANNELS.hackmdListTeams, options),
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
    sendAudio: (requestId: string, samples: Float32Array) => ipcRenderer.invoke(ELECTRON_CHANNELS.dictationAudio, { requestId, samples }),
    removeModel: () => ipcRenderer.invoke(ELECTRON_CHANNELS.dictationRemoveModel),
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
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultActivate, input) as Promise<ElectronSafeSettings>
    ),
    forget: (input: LocalVaultVaultIdInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultForget, input) as Promise<ElectronSafeSettings>
    ),
    updateWorkspace: (mutation: LocalWorkspaceMutation) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultWorkspace, mutation) as Promise<ElectronSafeSettings>
    ),
    createDirectory: (input: LocalVaultCreateDirectoryInput) => (
      ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultCreateDirectory, input) as Promise<LocalVaultCreateDirectoryResult>
    ),
    disconnect: () => ipcRenderer.invoke(ELECTRON_CHANNELS.localVaultDisconnect),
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
    runInBackground,
    cancelRun: (requestId: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsCancelRun, requestId),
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
    listSecrets: (id: string) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsListSecrets, id),
    setSecret: (update: PluginSecretUpdate) => ipcRenderer.invoke(ELECTRON_CHANNELS.pluginsSetSecret, update),
  },
  providers: {
    call: (scheme, method, ...args) => ipcRenderer.invoke(ELECTRON_CHANNELS.providersCall, { scheme, method, args }) as never,
    callWithId: (requestId, scheme, method, ...args) => ipcRenderer.invoke(ELECTRON_CHANNELS.providersCall, { scheme, method, args }, { requestId }) as never,
    cancelRequest: (requestId) => ipcRenderer.invoke(ELECTRON_CHANNELS.providersCancelRequest, requestId),
    onDidChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, scheme: string, change?: WorkspaceLists | WorkspaceChange) => {
        callback(scheme, change);
      };
      ipcRenderer.on(ELECTRON_CHANNELS.providersDidChange, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.providersDidChange, listener);
      };
    },
    listPlugins: () => ipcRenderer.invoke(ELECTRON_CHANNELS.providersListPlugins),
    onDidChangePlugins: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, providers: PluginProvider[]) => {
        callback(providers);
      };
      ipcRenderer.on(ELECTRON_CHANNELS.providersPluginsChanged, listener);
      return () => {
        ipcRenderer.removeListener(ELECTRON_CHANNELS.providersPluginsChanged, listener);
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
