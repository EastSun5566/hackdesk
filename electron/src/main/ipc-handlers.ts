import { app, clipboard, dialog, ipcMain as electronIpcMain, shell } from 'electron';
import type { IpcMainInvokeEvent, MessageBoxOptions, WebContents } from 'electron';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

import type {
  ConfirmDialogOptions,
  CreateFolderInput,
  CreateNoteInput,
  FolderOrder,
  OpenTextFileInput,
  PresentationDeck,
  QuickCaptureSubmissionAck,
  SaveTextFileInput,
  UpdateFolderInput,
  UpdateNoteInput,
  FatalRendererError,
  ThemeSurfaceInput,
  UploadNoteImageInput,
  NoteVersionRef,
  NoteCommentsQuery,
  NoteVersionsQuery,
  CreateNoteVersionInput,
  UpdateNoteVersionInput,
  HackmdChange,
  HackmdRequestOptions,
} from '../../../src/lib/electron-api';
import { BUILT_IN_MANIFESTS } from '../../../src/core/built-in-manifests';
import { createHackmdProvider } from '../../../src/core/providers/hackmd-provider';
import { createVaultProvider } from '../../../src/core/providers/vault-provider';
import type {
  LocalVaultCreateFolderInput,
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
  LocalVaultTrashNoteInput,
  LocalVaultWriteInput,
} from '../../../src/lib/local-vault';
import type { DictationEvent } from '../../../src/lib/dictation';
import { ELECTRON_CHANNELS } from '../shared/channels';
import {
  createFolder,
  createNote,
  createTeamFolder,
  createTeamNote,
  deleteFolder,
  deleteNote,
  deleteTeamFolder,
  deleteTeamNote,
  getCurrentUser,
  getFolder,
  getFolderOrder,
  getNote,
  getNoteIfChanged,
  resolveNote,
  getTeamFolder,
  getTeamFolderOrder,
  listFolders,
  listHistory,
  listNotes,
  listTeamFolders,
  listTeamNotes,
  listTeams,
  restoreNote,
  listTrash,
  restoreNotes,
  listNoteComments,
  setNoteCommentResolved,
  updateFolder,
  updateFolderOrder,
  updateNote,
  updateTeamFolder,
  updateTeamFolderOrder,
  updateTeamNote,
  uploadNoteImage,
  listNoteVersions,
  getNoteVersion,
  compareNoteVersions,
  createNoteVersion,
  updateNoteVersion,
  validateToken,
  clearHackmdCache,
  setHackmdDurableFallback,
} from './hackmd-service';
import { getSafeSettings, readHackmdCliAccessToken, readStoredSettings, updateStoredSettings } from './settings';
import { getActiveLocalVaultPath, type AppSettings } from '../../../src/lib/settings';
import { AGENT_BRIDGE_CREDENTIALS_NAME } from './agent-bridge/credentials';
import { createAgentCommands } from './agent-bridge/commands';
import { createAgentBridgeNotes } from './agent-bridge/notes';
import { createAgentProposals } from './agent-bridge/proposals';
import { AGENT_BRIDGE_API_VERSION } from './agent-bridge/router';
import { createAgentBridge } from './agent-bridge/server';
import { getAgentSkillTargets, installAgentSkills, removeAgentSkills, updateAgentSkills } from './agent-bridge/skill-install';
import { getCommandInfo, installCommand, removeCommand, type CommandInstallOptions } from './command-line/command-install';
import { createAiService } from './ai/ai-service';
import { createDictationService, locateSpeechHelper } from './dictation/dictation-service';
import { createNoteIndexService } from './note-index/note-index-service';
import { getHackDeskRootPath } from './paths';
import {
  browseLocalDirectories,
  createLocalDirectory,
  createLocalFolder,
  createLocalNote,
  getActiveLocalVaultSnapshot,
  getLocalVaultSnapshotFor,
  LOCAL_VAULT_SIZE_LIMIT,
  measureLocalVaultFolder,
  readLocalVaultIdentity,
  importLocalVaultAttachment,
  readLocalNote,
  readLocalVaultNotesForIndex,
  resolveLocalDirectory,
  revealLocalVaultFolder,
  revealLocalVaultNote,
  revealLocalVaultRoot,
  renameLocalFolder,
  findLocalNoteId,
  locateLocalNote,
  renameLocalNote,
  moveLocalFolder,
  moveLocalNote,
  scanLocalVault,
  trashLocalFolder,
  trashLocalNote,
  watchLocalVault,
  writeLocalNote,
  type LocalVaultWatcher,
} from './local-vault-service';
import { openExternalUrl, openHackmdEditor } from './url-policy';
import { createHackmdRequests } from './hackmd-requests';
import { createUnsavedNotesWindows } from './unsaved-notes-windows';
import { getWindowMenuBar, popupWindowMenu } from './app-menu';
import { createPluginCommands } from './plugins/plugin-commands';
import type { PluginHost } from './plugins/plugin-host';
import { createSaveEvents } from './plugins/save-events';
import { createPluginQuestions } from './plugins/plugin-questions';
import { copyPluginTypes, type PluginTools } from './plugins/plugin-tools';
import type { UserPluginsService } from './plugins/user-plugins';
import type { WindowManager } from './window-manager';
import { openTextFile, saveTextFile } from './app-file-dialog';
import { createWindowNotifier, showNotification } from './notifications';
import { checkForElectronUpdates } from './app-updater';
import { getQuickCaptureShortcutStatus } from './global-shortcuts';
import { getDesktopEntryStatus, setDesktopEntryInstalled } from './linux-desktop-entry';
import { isTrayAvailable } from './tray-availability';
import { getLoginItem, setLoginItem } from './login-item';
import { exportDebugLogs, recordFatalRendererError, writeLog } from './logging';
import {
  aiProviderIdInputSchema,
  aiTurnInputSchema,
  askNotesInputSchema,
  dictationInstallInputSchema,
  dictationStartInputSchema,
  noteSearchInputSchema,
  notePassagesInputSchema,
  noteBacklinksInputSchema,
  resolveNoteLinkInputSchema,
  hackmdNoteRefSchema,
  confirmDialogOptionsSchema,
  createFolderInputSchema,
  createNoteInputSchema,
  fatalRendererErrorSchema,
  folderOrderSchema,
  localVaultCreateFolderInputSchema,
  localVaultFolderTargetInputSchema,
  localVaultCreateNoteInputSchema,
  localVaultImportAttachmentInputSchema,
  localVaultMoveFolderInputSchema,
  localVaultMoveNoteInputSchema,
  localVaultRenameFolderInputSchema,
  localVaultRenameNoteInputSchema,
  localVaultRevealFolderInputSchema,
  localVaultRevealNoteInputSchema,
  localVaultTrashFolderInputSchema,
  localVaultVaultIdInputSchema,
  localVaultWorkspaceInputSchema,
  localVaultTrashNoteInputSchema,
  localVaultWriteInputSchema,
  localVaultBrowseInputSchema,
  localVaultChoosePathInputSchema,
  localVaultCreateDirectoryInputSchema,
  openHackmdEditorInputSchema,
  openTextFileInputSchema,
  popupMenuInputSchema,
  pluginDataUpdateSchema,
  pluginLogEntrySchema,
  pluginPermissionsSchema,
  presentationDeckSchema,
  quickCaptureContentSchema,
  quickCapturePinnedSchema,
  quickCaptureSubmissionAckSchema,
  agentRequestAckSchema,
  agentProposalDecisionSchema,
  notifyInputSchema,
  saveTextFileInputSchema,
  settingsUpdateSchema,
  themeSurfaceInputSchema,
  windowControlSchema,
  windowTranslucencySchema,
  updateFolderInputSchema,
  updateNoteInputSchema,
  uploadNoteImageInputSchema,
  noteVersionRefSchema,
  createNoteVersionInputSchema,
  updateNoteVersionInputSchema,
  noteVersionIdSchema,
  restoreNotesInputSchema,
  noteCommentsQuerySchema,
  noteCommentIdSchema,
  noteVersionsQuerySchema,
  newWindowInputSchema,
  hackmdRequestOptionsSchema,
  unsavedNotesRequestSchema,
  saveRequestSchema,
  validateIpcInput,
  validateBoolean,
  validateNonEmptyString,
  listTrashTeamPathSchema,
  validateOptionalNumber,
  validateString,
} from './ipc-validation';

export function registerIpcHandlers(
  windowManager: Pick<WindowManager,
    | 'cancelClose' | 'cancelCloseForSender' | 'confirmClose' | 'confirmCloseForSender' | 'holdClose' | 'holdCloseForSender'
    | 'getMainWindow' | 'getMainWindows' | 'getMainWindowForWebContents' | 'getTargetWindow' | 'sendToAllMainWindows'
    | 'getWindowPresentationState' | 'getWindowPresentationStateForSender' | 'controlWindowForSender' | 'hideQuickCaptureWindow' | 'isTrustedIpcSender'
    | 'resolveQuickCaptureSubmission' | 'requestForAgent' | 'resolveAgentRequest' | 'setMenuShortcutsIgnored' | 'setThemeSurface' | 'setWindowTranslucency' | 'newMainWindow'
    | 'submitQuickCapture' | 'getQuickCaptureState' | 'setQuickCapturePinned' | 'showPresentationWindow' | 'isMainWindowFocused' | 'showAndFocusMainWindow' | 'getPresentationDeck' | 'closePresentationWindow' | 'togglePresentationFullScreen'
  >,
  options: {
    onSettingsUpdated?: (settings: Awaited<ReturnType<typeof updateStoredSettings>>) => void;
    plugins?: UserPluginsService;
    pluginTools?: PluginTools;
    pluginHost?: PluginHost;
  } = {},
) {
  const ipcMain = {
    handle<T extends unknown[]>(
      channel: string,
      listener: (event: IpcMainInvokeEvent, ...args: T) => unknown,
    ) {
      electronIpcMain.handle(channel, (event, ...args: T) => {
        if (!windowManager.isTrustedIpcSender(event, channel)) {
          throw new Error(`Blocked untrusted IPC sender for ${channel}.`);
        }
        return listener(event, ...args);
      });
    },
  };
  const requests = createHackmdRequests();
  const runRequest = <const A extends unknown[], T>(
    event: IpcMainInvokeEvent,
    options: HackmdRequestOptions | undefined,
    method: (...args: NoInfer<[...A, AbortSignal?]>) => Promise<T>,
    args: A,
  ) => {
    const metadata = validateIpcInput('hackmd:request', hackmdRequestOptionsSchema, options);
    if (metadata) return requests.run(event.sender, metadata.requestId, signal => method(...args, signal));
    const parameters: [...A, AbortSignal?] = [...args];
    return method(...parameters);
  };
  ipcMain.handle(ELECTRON_CHANNELS.hackmdCancelRequest, (event, requestId) => {
    const metadata = validateIpcInput(ELECTRON_CHANNELS.hackmdCancelRequest, hackmdRequestOptionsSchema, { requestId })!;
    requests.cancel(event.sender, metadata.requestId);
  });
  const ai = createAiService({
    appVersion: app.getVersion(),
    rootPath: join(getHackDeskRootPath(), 'ai'),
    readSettings: readStoredSettings,
  });
  // Same per-window ownership as HackMD requests: a closed or reloaded window cancels its turns.
  const aiTurns = createHackmdRequests('AI');
  ipcMain.handle(ELECTRON_CHANNELS.aiListProviders, () => ai.listProviders());
  ipcMain.handle(ELECTRON_CHANNELS.aiRefreshProvider, (_event, providerId) => (
    ai.refresh(validateIpcInput(ELECTRON_CHANNELS.aiRefreshProvider, aiProviderIdInputSchema, providerId))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.aiPrewarm, (_event, providerId) => (
    ai.prewarm(validateIpcInput(ELECTRON_CHANNELS.aiPrewarm, aiProviderIdInputSchema, providerId))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.aiRunTurn, (event, input) => {
    const turn = validateIpcInput(ELECTRON_CHANNELS.aiRunTurn, aiTurnInputSchema, input);
    const sender = event.sender;
    return aiTurns.run(sender, turn.requestId, signal => ai.runTurn(turn, signal, (text) => {
      if (!sender.isDestroyed()) sender.send(ELECTRON_CHANNELS.aiTurnDelta, { requestId: turn.requestId, text });
    }));
  });
  ipcMain.handle(ELECTRON_CHANNELS.aiAskNotes, (event, input) => {
    const turn = validateIpcInput(ELECTRON_CHANNELS.aiAskNotes, askNotesInputSchema, input);
    const sender = event.sender;
    return aiTurns.run(sender, turn.requestId, signal => ai.askNotes(turn, signal, (text) => {
      if (!sender.isDestroyed()) sender.send(ELECTRON_CHANNELS.aiTurnDelta, { requestId: turn.requestId, text });
    }));
  });
  ipcMain.handle(ELECTRON_CHANNELS.aiCancelTurn, (event, requestId) => {
    const metadata = validateIpcInput(ELECTRON_CHANNELS.aiCancelTurn, hackmdRequestOptionsSchema, { requestId })!;
    aiTurns.cancel(event.sender, metadata.requestId);
  });
  const dictation = createDictationService(() => locateSpeechHelper(app));
  // Recordings and downloads belong to the window that started them, like AI turns.
  const dictationRequests = createHackmdRequests('Dictation');
  const sendDictationEvent = (sender: WebContents, requestId: string) => (event: DictationEvent) => {
    if (!sender.isDestroyed()) sender.send(ELECTRON_CHANNELS.dictationEvent, { requestId, event });
  };
  ipcMain.handle(ELECTRON_CHANNELS.dictationStatus, () => dictation.status());
  ipcMain.handle(ELECTRON_CHANNELS.dictationInstall, (event, input) => {
    const { requestId, locale } = validateIpcInput(ELECTRON_CHANNELS.dictationInstall, dictationInstallInputSchema, input);
    const send = sendDictationEvent(event.sender, requestId);
    return dictationRequests.run(event.sender, requestId, signal => (
      dictation.install(locale, signal, fraction => send({ type: 'progress', fraction }))
    ));
  });
  ipcMain.handle(ELECTRON_CHANNELS.dictationStart, (event, input) => {
    const { requestId, locale } = validateIpcInput(ELECTRON_CHANNELS.dictationStart, dictationStartInputSchema, input);
    return dictationRequests.run(event.sender, requestId, signal => (
      dictation.start(requestId, locale, signal, sendDictationEvent(event.sender, requestId))
    ));
  });
  ipcMain.handle(ELECTRON_CHANNELS.dictationStop, (event, requestId) => {
    const metadata = validateIpcInput(ELECTRON_CHANNELS.dictationStop, hackmdRequestOptionsSchema, { requestId })!;
    if (dictationRequests.owns(event.sender, metadata.requestId)) dictation.stop(metadata.requestId);
  });
  ipcMain.handle(ELECTRON_CHANNELS.dictationCancel, (event, requestId) => {
    const metadata = validateIpcInput(ELECTRON_CHANNELS.dictationCancel, hackmdRequestOptionsSchema, { requestId })!;
    dictationRequests.cancel(event.sender, metadata.requestId);
  });
  const noteIndex = createNoteIndexService({
    path: join(getHackDeskRootPath(), 'cache', 'notes.sqlite'),
    readNotes: readLocalVaultNotesForIndex,
    log: (message, error) => writeLog('main', message, error, error ? 'warn' : 'info'),
  });
  setHackmdDurableFallback(noteIndex.hackmdFallback);
  const agentProposals = createAgentProposals();
  const { plugins, pluginTools, pluginHost } = options;
  const pluginTypesFolder = join(getHackDeskRootPath(), 'plugin-types');
  const pluginQuestions = createPluginQuestions(question => windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.pluginsAsked, question));
  const agentBridge = createAgentBridge({
    credentialsPath: join(getHackDeskRootPath(), AGENT_BRIDGE_CREDENTIALS_NAME),
    getStatus: () => ({ app: 'HackDesk', version: app.getVersion(), apiVersion: AGENT_BRIDGE_API_VERSION }),
    editor: {
      snapshot: async () => {
        const outcome = await windowManager.requestForAgent('agent:editor-snapshot', {});
        return outcome.status === 'answered' ? { status: 'answered', value: outcome.ack.snapshot } : outcome;
      },
      createDraft: async (content) => {
        const outcome = await windowManager.requestForAgent('agent:create-draft', { content });
        if (outcome.status !== 'answered') return outcome;
        const { ack } = outcome;
        return { status: 'answered', value: ack.accepted ? { accepted: true } : { accepted: false, error: ack.error } };
      },
      propose: async (input) => {
        const outcome = await windowManager.requestForAgent('agent:propose-edit', input);
        if (outcome.status !== 'answered') return outcome;
        const { ack } = outcome;
        return { status: 'answered', value: ack.shown ? { shown: true } : { shown: false, reason: ack.reason, error: ack.error } };
      },
    },
    proposals: agentProposals,
    commands: plugins && pluginHost && createAgentCommands({
      listPlugins: async () => [...BUILT_IN_MANIFESTS, ...(await plugins.listRunning()).map(({ manifest }) => manifest)],
      runCommand: pluginHost.runAnywhere,
    }),
    plugins: plugins && pluginTools && createPluginCommands({
      plugins,
      questions: pluginQuestions,
      tools: pluginTools,
      typesFolder: pluginTypesFolder,
      hasWindow: () => windowManager.getMainWindows().length > 0,
      startInBackground: async pluginId => await pluginHost?.start(pluginId) ?? null,
      startInWindow: async (pluginId) => {
        const outcome = await windowManager.requestForAgent('agent:start-plugin', { pluginId });
        return outcome.status === 'answered' ? { status: 'answered', value: outcome.ack.problem } : outcome;
      },
    }),
    notes: createAgentBridgeNotes({
      noteIndex,
      readSettings: readStoredSettings,
      readVaultIdentity: readLocalVaultIdentity,
      readLocalNote,
    }),
    log: (message, error) => writeLog('main', message, error, error ? 'warn' : 'info'),
  });
  const commandOptions = (): CommandInstallOptions => ({
    home: app.getPath('home'),
    platform: process.platform,
    bundledFolder: app.isPackaged ? join(process.resourcesPath, 'bin') : join(__dirname, '../../build/bin'),
    appImage: process.env.APPIMAGE || undefined,
    envPath: process.env.PATH,
  });
  const agentBridgeInfo = async () => {
    await agentBridge.settled();
    const [skills, command] = await Promise.all([getAgentSkillTargets(app.getPath('home')), getCommandInfo(commandOptions())]);
    return { running: agentBridge.getPort() !== null, skills, command };
  };
  ipcMain.handle(ELECTRON_CHANNELS.agentBridgeGetInfo, agentBridgeInfo);
  ipcMain.handle(ELECTRON_CHANNELS.agentBridgeInstallSkill, async () => {
    await installAgentSkills(app.getPath('home'));
    return agentBridgeInfo();
  });
  ipcMain.handle(ELECTRON_CHANNELS.agentBridgeRemoveSkill, async () => {
    await removeAgentSkills(app.getPath('home'));
    return agentBridgeInfo();
  });
  ipcMain.handle(ELECTRON_CHANNELS.agentBridgeResetAccess, async () => {
    await agentBridge.restart();
    return agentBridgeInfo();
  });
  ipcMain.handle(ELECTRON_CHANNELS.agentBridgeInstallCommand, async () => {
    await installCommand(commandOptions());
    return agentBridgeInfo();
  });
  ipcMain.handle(ELECTRON_CHANNELS.agentBridgeRemoveCommand, async () => {
    await removeCommand(commandOptions());
    return agentBridgeInfo();
  });
  ipcMain.handle(ELECTRON_CHANNELS.noteIndexSearch, (_event, input) => (
    noteIndex.search(validateIpcInput(ELECTRON_CHANNELS.noteIndexSearch, noteSearchInputSchema, input))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.noteIndexFindPassages, (_event, input) => (
    noteIndex.findPassages(validateIpcInput(ELECTRON_CHANNELS.noteIndexFindPassages, notePassagesInputSchema, input))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.noteIndexStatus, () => noteIndex.status());
  ipcMain.handle(ELECTRON_CHANNELS.noteIndexResolveLink, (_event, input) => (
    noteIndex.resolveLink(validateIpcInput(ELECTRON_CHANNELS.noteIndexResolveLink, resolveNoteLinkInputSchema, input))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.noteIndexBacklinks, (_event, input) => (
    noteIndex.backlinks(validateIpcInput(ELECTRON_CHANNELS.noteIndexBacklinks, noteBacklinksInputSchema, input))
  ));
  // One HackMD API call; the renderer asks only when the user opens a link nothing local resolves.
  ipcMain.handle(ELECTRON_CHANNELS.hackmdResolveNote, (event, ref: unknown, options?: HackmdRequestOptions) => (
    runRequest(event, options, resolveNote, [validateIpcInput(ELECTRON_CHANNELS.hackmdResolveNote, hackmdNoteRefSchema, ref)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.noteIndexClear, () => {
    // The in-memory fallback goes too, so nothing cached survives the request.
    clearHackmdCache();
    return noteIndex.status();
  });

  // One watcher per folder a window reads: a workspace shows several folders at once, and each
  // must refresh when its files change, not only the active one.
  const localVaultWatchers = new Map<string, LocalVaultWatcher>();
  let localVaultWatcherGeneration = 0;

  const closeLocalVaultWatcher = () => {
    for (const watcher of localVaultWatchers.values()) watcher.close();
    localVaultWatchers.clear();
    localVaultWatcherGeneration += 1;
  };
  const closeLocalVaultWatcherAt = (vaultPath: string) => {
    localVaultWatchers.get(vaultPath)?.close();
    localVaultWatchers.delete(vaultPath);
  };
  const ensureLocalVaultWatcher = (vaultPath: string) => {
    if (localVaultWatchers.has(vaultPath)) {
      return;
    }

    localVaultWatchers.set(vaultPath, watchLocalVault(vaultPath, (snapshot) => {
      void noteIndex.indexVault(snapshot);
      windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.localVaultDidChange, {
        snapshot,
      });
    }));
  };
  const runLocalVaultMutation = async <T>(
    operation: () => Promise<T>,
    getSnapshot: (result: T) => LocalVaultSnapshot,
  ) => {
    // The mutated folder is only known afterwards, so every watcher holds its own events.
    const watchers = [...localVaultWatchers.values()];
    const watcherGeneration = localVaultWatcherGeneration;
    let refreshOnResume = false;
    for (const watcher of watchers) watcher.pause();
    try {
      const result = await operation();
      if (localVaultWatcherGeneration !== watcherGeneration) {
        throw new Error('The active local vault changed while the operation was running.');
      }
      const snapshot = getSnapshot(result);
      ensureLocalVaultWatcher(snapshot.rootPath);
      void noteIndex.indexVault(snapshot);
      return result;
    } catch (error) {
      refreshOnResume = true;
      throw error;
    } finally {
      for (const watcher of watchers) watcher.resume(refreshOnResume);
    }
  };

  /**
   * Tells every window of a change on HackMD once it is made. A failed one tells no one: without a
   * connection, reading again would only empty the lists.
   */
  const tellOfChange = async <T>(request: Promise<T>, change: HackmdChange | ((result: T) => HackmdChange | null)) => {
    const result = await request;
    const made = typeof change === 'function' ? change(result) : change;
    if (made) windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.hackmdDidChange, made);
    return result;
  };

  ipcMain.handle(ELECTRON_CHANNELS.settingsGet, () => getSafeSettings());
  ipcMain.handle(ELECTRON_CHANNELS.settingsUpdate, async (_event, settings) => {
    const update = validateIpcInput(ELECTRON_CHANNELS.settingsUpdate, settingsUpdateSchema, settings);
    const nextSettings = await updateStoredSettings(update);
    // Another token may mean another account: nothing cached for the old one may remain.
    if (update.hackmdApiToken !== undefined || update.hackmdActiveAccountId !== undefined || update.hackmdRemoveAccountId !== undefined) clearHackmdCache();
    if (update.offline) noteIndex.setKeepHackmdNotes(update.offline.keepHackmdNotes);
    if (update.agentBridge) void agentBridge.setEnabled(update.agentBridge.enabled);
    if (nextSettings.ai) ai.applySettings(nextSettings.ai);
    options.onSettingsUpdated?.(nextSettings);
    return nextSettings;
  });
  ipcMain.handle(ELECTRON_CHANNELS.settingsImportHackmdCliToken, async () => {
    const token = await readHackmdCliAccessToken();
    const user = await validateToken(token);
    const settings = await updateStoredSettings({ hackmdApiToken: token, hackmdAccountLabel: `@${user.username}` });
    clearHackmdCache();
    options.onSettingsUpdated?.(settings);
    return { settings, user };
  });
  /** Scans a vault folder, activates it and starts watching it. Shared by both pickers. */
  const chooseScannedVaultPath = async (rootPath: string) => {
    const snapshot = await scanLocalVault(rootPath);
    const settings = await updateStoredSettings({ localVaultPath: rootPath });
    options.onSettingsUpdated?.(settings);
    ensureLocalVaultWatcher(snapshot.rootPath);
    void noteIndex.indexVault(snapshot);
    return { canceled: false, settings, snapshot };
  };
  ipcMain.handle(ELECTRON_CHANNELS.localVaultChoose, async () => {
    const targetWindow = windowManager.getTargetWindow();
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, {
        title: 'Choose Local Vault',
        properties: ['openDirectory', 'createDirectory'],
      })
      : await dialog.showOpenDialog({
        title: 'Choose Local Vault',
        properties: ['openDirectory', 'createDirectory'],
      });

    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true };
    }

    return chooseScannedVaultPath(result.filePaths[0]);
  });
  // What choosing a folder would read, for the page's confirmation: read-only, and stops early on
  // a huge folder (a home folder, a drive).
  ipcMain.handle(ELECTRON_CHANNELS.localVaultMeasure, async (_event, input: unknown) => {
    const { path } = validateIpcInput(ELECTRON_CHANNELS.localVaultMeasure, localVaultChoosePathInputSchema, input);
    const rootPath = await resolveLocalDirectory(path);
    const size = await measureLocalVaultFolder(rootPath);
    return { path: rootPath, name: basename(rootPath) || rootPath, notes: size.notes, exceedsLimit: size.exceedsLimit, limit: LOCAL_VAULT_SIZE_LIMIT };
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultChoosePath, async (_event, input: unknown) => {
    const { path } = validateIpcInput(ELECTRON_CHANNELS.localVaultChoosePath, localVaultChoosePathInputSchema, input);
    // The page asks the person to confirm the folder (see useLocalVaultSession) before calling this.
    return chooseScannedVaultPath(await resolveLocalDirectory(path));
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultGetVaultSnapshot, async (_event, input: unknown) => {
    const { vaultId } = validateIpcInput(
      ELECTRON_CHANNELS.localVaultGetVaultSnapshot,
      localVaultVaultIdInputSchema,
      input,
    );
    const settings = await readStoredSettings();
    const vault = settings.localVault.vaults.find((candidate) => candidate.id === vaultId);
    if (!vault) {
      throw new Error('That local folder is no longer configured.');
    }
    // Listing a folder in the open workspace must not change which vault is active.
    const snapshot = await scanLocalVault(vault.path);
    ensureLocalVaultWatcher(snapshot.rootPath);
    void noteIndex.indexVault(snapshot);
    return snapshot;
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultBrowse, (_event, input: unknown) => {
    const { path } = validateIpcInput(ELECTRON_CHANNELS.localVaultBrowse, localVaultBrowseInputSchema, input);
    return browseLocalDirectories(path);
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultCreateDirectory, (_event, input: unknown) => {
    const validated = validateIpcInput(
      ELECTRON_CHANNELS.localVaultCreateDirectory,
      localVaultCreateDirectoryInputSchema,
      input,
    );
    return createLocalDirectory(validated.parentPath, validated.name);
  });
  /**
   * Reads where a configured folder lives before it is removed, so that afterwards only it stops
   * being watched and searched. Other folders keep both: another window may show them.
   */
  const prepareFolderRemoval = async (path: string | undefined) => {
    const identity = path ? await readLocalVaultIdentity(path) : null;
    return (settings: { localVault: { vaults: { path: string }[] } }) => {
      // A mutation still running in the removed folder must not bring its watcher or index back.
      localVaultWatcherGeneration += 1;
      if (!identity || !path || settings.localVault.vaults.some((vault) => vault.path === path)) return;
      closeLocalVaultWatcherAt(identity.rootPath);
      void noteIndex.forgetVault(identity.vaultId);
    };
  };
  ipcMain.handle(ELECTRON_CHANNELS.localVaultDisconnect, async () => {
    const stored = await readStoredSettings();
    const finishRemoval = await prepareFolderRemoval(getActiveLocalVaultPath(stored) ?? undefined);
    const settings = await updateStoredSettings({ localVaultPath: null });
    options.onSettingsUpdated?.(settings);
    finishRemoval(settings);
    return settings;
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultActivate, async (_event, input: unknown) => {
    const { vaultId } = validateIpcInput(ELECTRON_CHANNELS.localVaultActivate, localVaultVaultIdInputSchema, input);
    const settings = await updateStoredSettings({ localVaultActivateId: vaultId });
    options.onSettingsUpdated?.(settings);
    const snapshot = await getActiveLocalVaultSnapshot();
    if (snapshot) {
      ensureLocalVaultWatcher(snapshot.rootPath);
      void noteIndex.indexVault(snapshot);
    }
    return { settings, snapshot };
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultForget, async (_event, input: unknown) => {
    const { vaultId } = validateIpcInput(ELECTRON_CHANNELS.localVaultForget, localVaultVaultIdInputSchema, input);
    const stored = await readStoredSettings();
    const forgotten = stored.localVault.vaults.find((vault) => vault.id === vaultId);
    const finishRemoval = await prepareFolderRemoval(forgotten?.path);
    const settings = await updateStoredSettings({ localVaultRemoveId: vaultId });
    options.onSettingsUpdated?.(settings);
    // The forgotten folder stops being watched and searched, open or not, as the dialog promises.
    finishRemoval(settings);
    const snapshot = await getActiveLocalVaultSnapshot();
    if (snapshot) {
      ensureLocalVaultWatcher(snapshot.rootPath);
      void noteIndex.indexVault(snapshot);
    }
    return { settings, snapshot };
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultWorkspace, async (_event, input: unknown) => {
    const mutation = validateIpcInput(ELECTRON_CHANNELS.localVaultWorkspace, localVaultWorkspaceInputSchema, input);
    // A workspace edit removes no configured folder, so every folder keeps its watcher and index:
    // another window may show the folder this one leaves.
    const settings = await updateStoredSettings({ localWorkspace: mutation });
    options.onSettingsUpdated?.(settings);
    const snapshot = await getActiveLocalVaultSnapshot();
    if (snapshot) {
      ensureLocalVaultWatcher(snapshot.rootPath);
      void noteIndex.indexVault(snapshot);
    }
    return { settings, snapshot };
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultGetSnapshot, async (_event, input: unknown) => {
    const { vaultId } = validateIpcInput(ELECTRON_CHANNELS.localVaultGetSnapshot, localVaultFolderTargetInputSchema, input);
    const snapshot = await getLocalVaultSnapshotFor(vaultId);
    if (snapshot) {
      ensureLocalVaultWatcher(snapshot.rootPath);
      void noteIndex.indexVault(snapshot);
    }

    return snapshot;
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultReadNote, (_event, noteId: string) => (
    readLocalNote(validateNonEmptyString(ELECTRON_CHANNELS.localVaultReadNote, noteId))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultCreateNote, (_event, input: LocalVaultCreateNoteInput) => (
    runLocalVaultMutation(
      () => createLocalNote(validateIpcInput(ELECTRON_CHANNELS.localVaultCreateNote, localVaultCreateNoteInputSchema, input)),
      (result) => result.snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultWriteNote, (_event, input: LocalVaultWriteInput) => (
    runLocalVaultMutation(
      () => writeLocalNote(validateIpcInput(ELECTRON_CHANNELS.localVaultWriteNote, localVaultWriteInputSchema, input)),
      (result) => result.snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultRenameNote, (_event, input: LocalVaultRenameNoteInput) => (
    runLocalVaultMutation(
      () => renameLocalNote(validateIpcInput(ELECTRON_CHANNELS.localVaultRenameNote, localVaultRenameNoteInputSchema, input)),
      (result) => result.snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultMoveNote, (_event, input: LocalVaultMoveNoteInput) => (
    runLocalVaultMutation(
      () => moveLocalNote(validateIpcInput(ELECTRON_CHANNELS.localVaultMoveNote, localVaultMoveNoteInputSchema, input)),
      (result) => result.snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultTrashNote, (_event, input: LocalVaultTrashNoteInput) => (
    runLocalVaultMutation(
      () => trashLocalNote(
        validateIpcInput(ELECTRON_CHANNELS.localVaultTrashNote, localVaultTrashNoteInputSchema, input),
        shell.trashItem,
      ),
      (snapshot) => snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultRevealNote, (_event, input: LocalVaultRevealNoteInput) => (
    revealLocalVaultNote(
      validateIpcInput(ELECTRON_CHANNELS.localVaultRevealNote, localVaultRevealNoteInputSchema, input),
      (path) => shell.showItemInFolder(path),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultImportAttachment, (_event, input: LocalVaultImportAttachmentInput) => (
    runLocalVaultMutation(
      () => importLocalVaultAttachment(
        validateIpcInput(ELECTRON_CHANNELS.localVaultImportAttachment, localVaultImportAttachmentInputSchema, input),
      ),
      (result) => result.snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultCreateFolder, (_event, input: LocalVaultCreateFolderInput) => (
    runLocalVaultMutation(
      () => createLocalFolder(validateIpcInput(ELECTRON_CHANNELS.localVaultCreateFolder, localVaultCreateFolderInputSchema, input)),
      (result) => result.snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultRenameFolder, (_event, input: LocalVaultRenameFolderInput) => (
    runLocalVaultMutation(
      () => renameLocalFolder(validateIpcInput(ELECTRON_CHANNELS.localVaultRenameFolder, localVaultRenameFolderInputSchema, input)),
      (result) => result.snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultMoveFolder, (_event, input: LocalVaultMoveFolderInput) => (
    runLocalVaultMutation(
      () => moveLocalFolder(validateIpcInput(ELECTRON_CHANNELS.localVaultMoveFolder, localVaultMoveFolderInputSchema, input)),
      (snapshot) => snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultTrashFolder, (_event, input: LocalVaultTrashFolderInput) => (
    runLocalVaultMutation(
      () => trashLocalFolder(
        validateIpcInput(ELECTRON_CHANNELS.localVaultTrashFolder, localVaultTrashFolderInputSchema, input),
        shell.trashItem,
      ),
      (snapshot) => snapshot,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultRevealFolder, (_event, input: LocalVaultRevealFolderInput) => (
    revealLocalVaultFolder(
      validateIpcInput(ELECTRON_CHANNELS.localVaultRevealFolder, localVaultRevealFolderInputSchema, input),
      (path) => shell.showItemInFolder(path),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultRevealRoot, (_event, input: unknown) => (
    revealLocalVaultRoot(
      (path) => shell.openPath(path),
      validateIpcInput(ELECTRON_CHANNELS.localVaultRevealRoot, localVaultFolderTargetInputSchema, input),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdValidateToken, (event, token: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, validateToken, [validateNonEmptyString(ELECTRON_CHANNELS.hackmdValidateToken, token)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetCurrentUser, (event, options?: HackmdRequestOptions) => runRequest(event, options, getCurrentUser, []));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListTeams, (event, options?: HackmdRequestOptions) => runRequest(event, options, listTeams, []));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListNotes, (event, options?: HackmdRequestOptions) => runRequest(event, options, listNotes, []));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListTeamNotes, (event, teamPath: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, listTeamNotes, [validateNonEmptyString(ELECTRON_CHANNELS.hackmdListTeamNotes, teamPath)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListHistory, (event, limit?: number, options?: HackmdRequestOptions) => (
    runRequest(event, options, listHistory, [validateOptionalNumber(ELECTRON_CHANNELS.hackmdListHistory, limit)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListFolders, (event, options?: HackmdRequestOptions) => runRequest(event, options, listFolders, []));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListTeamFolders, (event, teamPath: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, listTeamFolders, [validateNonEmptyString(ELECTRON_CHANNELS.hackmdListTeamFolders, teamPath)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetFolder, (event, folderId: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, getFolder, [validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetFolder, folderId)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetTeamFolder, (event, teamPath: string, folderId: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, getTeamFolder, [
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetTeamFolder, teamPath),
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetTeamFolder, folderId),
    ])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetFolderOrder, (event, options?: HackmdRequestOptions) => runRequest(event, options, getFolderOrder, []));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetTeamFolderOrder, (event, teamPath: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, getTeamFolderOrder, [validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetTeamFolderOrder, teamPath)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdCreateFolder, (_event, input: CreateFolderInput) => (
    tellOfChange(createFolder(validateIpcInput(ELECTRON_CHANNELS.hackmdCreateFolder, createFolderInputSchema, input)), { workspace: null, lists: ['folders'] })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdCreateTeamFolder, (_event, teamPath: string, input: CreateFolderInput) => (
    tellOfChange(
      createTeamFolder(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdCreateTeamFolder, teamPath),
        validateIpcInput(ELECTRON_CHANNELS.hackmdCreateTeamFolder, createFolderInputSchema, input),
      ),
      { workspace: teamPath, lists: ['folders'] },
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdUpdateFolder, (_event, folderId: string, input: UpdateFolderInput) => (
    tellOfChange(
      updateFolder(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateFolder, folderId),
        validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateFolder, updateFolderInputSchema, input),
      ),
      { workspace: null, lists: ['folders'] },
    )
  ));
  ipcMain.handle(
    ELECTRON_CHANNELS.hackmdUpdateTeamFolder,
    (_event, teamPath: string, folderId: string, input: UpdateFolderInput) => (
      tellOfChange(
        updateTeamFolder(
          validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateTeamFolder, teamPath),
          validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateTeamFolder, folderId),
          validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateTeamFolder, updateFolderInputSchema, input),
        ),
        { workspace: teamPath, lists: ['folders'] },
      )
    ),
  );
  ipcMain.handle(ELECTRON_CHANNELS.hackmdDeleteFolder, (_event, folderId: string) => (
    tellOfChange(deleteFolder(validateNonEmptyString(ELECTRON_CHANNELS.hackmdDeleteFolder, folderId)), { workspace: null, lists: ['notes', 'folders'] })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdDeleteTeamFolder, (_event, teamPath: string, folderId: string) => (
    tellOfChange(
      deleteTeamFolder(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdDeleteTeamFolder, teamPath),
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdDeleteTeamFolder, folderId),
      ),
      { workspace: teamPath, lists: ['notes', 'folders'] },
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdUpdateFolderOrder, (_event, order: FolderOrder) => (
    tellOfChange(updateFolderOrder(validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateFolderOrder, folderOrderSchema, order)), { workspace: null, lists: ['folders'] })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdUpdateTeamFolderOrder, (_event, teamPath: string, order: FolderOrder) => (
    tellOfChange(
      updateTeamFolderOrder(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateTeamFolderOrder, teamPath),
        validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateTeamFolderOrder, folderOrderSchema, order),
      ),
      { workspace: teamPath, lists: ['folders'] },
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetNote, (event, noteId: string, teamPath?: string | null, options?: HackmdRequestOptions) => (
    runRequest(event, options, getNote, [
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetNote, noteId),
      teamPath == null ? teamPath : validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetNote, teamPath),
    ])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetNoteIfChanged, (event, noteId: string, teamPath: string | null, etag: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, getNoteIfChanged, [
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetNoteIfChanged, noteId),
      teamPath == null ? null : validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetNoteIfChanged, teamPath),
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetNoteIfChanged, etag),
    ])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdCreateNote, (_event, input: CreateNoteInput) => (
    tellOfChange(createNote(validateIpcInput(ELECTRON_CHANNELS.hackmdCreateNote, createNoteInputSchema, input)), (note) => ({ workspace: null, note }))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdCreateTeamNote, (_event, teamPath: string, input: CreateNoteInput) => (
    tellOfChange(
      createTeamNote(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdCreateTeamNote, teamPath),
        validateIpcInput(ELECTRON_CHANNELS.hackmdCreateTeamNote, createNoteInputSchema, input),
      ),
      (note) => ({ workspace: teamPath, note }),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdUpdateNote, (_event, noteId: string, input: UpdateNoteInput) => (
    tellOfChange(
      updateNote(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateNote, noteId),
        validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateNote, updateNoteInputSchema, input),
      ),
      (note) => ({ workspace: null, note }),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdUpdateTeamNote, (_event, teamPath: string, noteId: string, input: UpdateNoteInput) => (
    tellOfChange(
      updateTeamNote(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateTeamNote, teamPath),
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateTeamNote, noteId),
        validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateTeamNote, updateNoteInputSchema, input),
      ),
      (note) => ({ workspace: teamPath, note }),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdDeleteNote, (_event, noteId: string) => (
    tellOfChange(deleteNote(validateNonEmptyString(ELECTRON_CHANNELS.hackmdDeleteNote, noteId)), { workspace: null, lists: ['notes', 'trash'], noteIds: [noteId] })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdRestoreNote, (_event, noteId: string) => (
    tellOfChange(restoreNote(validateNonEmptyString(ELECTRON_CHANNELS.hackmdRestoreNote, noteId)), { workspace: null, lists: ['notes', 'trash'], noteIds: [noteId] })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListTrash, (event, teamPath: string | null, options?: HackmdRequestOptions) => (
    runRequest(event, options, listTrash, [
      validateIpcInput(ELECTRON_CHANNELS.hackmdListTrash, listTrashTeamPathSchema, teamPath),
    ])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdRestoreNotes, (_event, noteIds: string[], teamPath: string | null) => (
    tellOfChange(restoreNotes(validateIpcInput(ELECTRON_CHANNELS.hackmdRestoreNotes, restoreNotesInputSchema, noteIds)), (result) => {
      const restored = Object.keys(result).filter((noteId) => result[noteId].status === 'success');
      return restored.length > 0 ? { workspace: teamPath ?? null, lists: ['notes', 'trash'], noteIds: restored } : null;
    })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListNoteComments, (event, noteId: string, query: NoteCommentsQuery, options?: HackmdRequestOptions) => (
    runRequest(event, options, listNoteComments, [
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdListNoteComments, noteId),
      validateIpcInput(ELECTRON_CHANNELS.hackmdListNoteComments, noteCommentsQuerySchema, query),
    ])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdSetNoteCommentResolved, (_event, noteId: string, commentId: string, resolved: boolean) => (
    setNoteCommentResolved(
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdSetNoteCommentResolved, noteId),
      validateIpcInput(ELECTRON_CHANNELS.hackmdSetNoteCommentResolved, noteCommentIdSchema, commentId),
      validateBoolean(ELECTRON_CHANNELS.hackmdSetNoteCommentResolved, resolved),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdDeleteTeamNote, (_event, teamPath: string, noteId: string) => (
    tellOfChange(
      deleteTeamNote(
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdDeleteTeamNote, teamPath),
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdDeleteTeamNote, noteId),
      ),
      { workspace: teamPath, lists: ['notes', 'trash'], noteIds: [noteId] },
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdUploadNoteImage, (event, noteId: string, input: UploadNoteImageInput, options?: HackmdRequestOptions) => (
    runRequest(event, options, uploadNoteImage, [
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdUploadNoteImage, noteId),
      validateIpcInput(ELECTRON_CHANNELS.hackmdUploadNoteImage, uploadNoteImageInputSchema, input),
    ])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListNoteVersions, (event, noteId: string, query: NoteVersionsQuery, options?: HackmdRequestOptions) => (
    runRequest(event, options, listNoteVersions, [
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdListNoteVersions, noteId),
      validateIpcInput(ELECTRON_CHANNELS.hackmdListNoteVersions, noteVersionsQuerySchema, query),
    ])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetNoteVersion, (event, noteId: string, versionId: string, options?: HackmdRequestOptions) => (
    runRequest(event, options, getNoteVersion, [
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetNoteVersion, noteId),
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdGetNoteVersion, versionId),
    ])
  ));
  ipcMain.handle(
    ELECTRON_CHANNELS.hackmdCompareNoteVersions,
    (event, noteId: string, base: NoteVersionRef, target: NoteVersionRef, options?: HackmdRequestOptions) => (
      runRequest(event, options, compareNoteVersions, [
        validateNonEmptyString(ELECTRON_CHANNELS.hackmdCompareNoteVersions, noteId),
        validateIpcInput(ELECTRON_CHANNELS.hackmdCompareNoteVersions, noteVersionRefSchema, base) as NoteVersionRef,
        validateIpcInput(ELECTRON_CHANNELS.hackmdCompareNoteVersions, noteVersionRefSchema, target) as NoteVersionRef,
      ])
    ),
  );
  ipcMain.handle(ELECTRON_CHANNELS.hackmdUpdateNoteVersion, (_event, noteId: string, versionId: string, input: UpdateNoteVersionInput) => (
    updateNoteVersion(
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdUpdateNoteVersion, noteId),
      validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateNoteVersion, noteVersionIdSchema, versionId),
      validateIpcInput(ELECTRON_CHANNELS.hackmdUpdateNoteVersion, updateNoteVersionInputSchema, input),
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdCreateNoteVersion, (_event, noteId: string, input: CreateNoteVersionInput) => (
    createNoteVersion(
      validateNonEmptyString(ELECTRON_CHANNELS.hackmdCreateNoteVersion, noteId),
      validateIpcInput(ELECTRON_CHANNELS.hackmdCreateNoteVersion, createNoteVersionInputSchema, input) as CreateNoteVersionInput,
    )
  ));
  ipcMain.handle(ELECTRON_CHANNELS.shellOpenExternal, (_event, url: string) => (
    openExternalUrl(validateNonEmptyString(ELECTRON_CHANNELS.shellOpenExternal, url))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.shellOpenHackmdEditor, (_event, note) => (
    openHackmdEditor(validateIpcInput(ELECTRON_CHANNELS.shellOpenHackmdEditor, openHackmdEditorInputSchema, note))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appExportDebugLogs, () => exportDebugLogs());
  ipcMain.handle(ELECTRON_CHANNELS.appRecordFatalRendererError, (_event, error: FatalRendererError) => (
    recordFatalRendererError(validateIpcInput(ELECTRON_CHANNELS.appRecordFatalRendererError, fatalRendererErrorSchema, error))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appConfirmClose, (event) => {
    windowManager.confirmCloseForSender(event.sender);
  });
  ipcMain.handle(ELECTRON_CHANNELS.appCancelClose, (event) => {
    windowManager.cancelCloseForSender(event.sender);
  });
  ipcMain.handle(ELECTRON_CHANNELS.appHoldClose, (event) => {
    windowManager.holdCloseForSender(event.sender);
  });
  ipcMain.handle(ELECTRON_CHANNELS.appWriteClipboardText, (_event, text: string) => (
    clipboard.writeText(validateString(ELECTRON_CHANNELS.appWriteClipboardText, text))
  ));
  const notifyUser = createWindowNotifier({
    isInFront: () => windowManager.isMainWindowFocused(),
    show: (windowId, message) => showNotification({ ...message, onClick: () => windowManager.showAndFocusMainWindow(windowId) }),
  });
  ipcMain.handle(ELECTRON_CHANNELS.appNotify, (event, input: unknown) => (
    notifyUser(event.sender.id, validateIpcInput(ELECTRON_CHANNELS.appNotify, notifyInputSchema, input))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appSaveTextFile, (_event, input: SaveTextFileInput) => (
    saveTextFile(validateIpcInput(ELECTRON_CHANNELS.appSaveTextFile, saveTextFileInputSchema, input), windowManager.getTargetWindow())
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appOpenTextFile, (_event, input: OpenTextFileInput) => (
    openTextFile(validateIpcInput(ELECTRON_CHANNELS.appOpenTextFile, openTextFileInputSchema, input), windowManager.getTargetWindow())
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appCheckForUpdates, () => checkForElectronUpdates(windowManager.getTargetWindow()));
  ipcMain.handle(ELECTRON_CHANNELS.appNewWindow, (_event, input: unknown) => {
    windowManager.newMainWindow(validateIpcInput(ELECTRON_CHANNELS.appNewWindow, newWindowInputSchema, input));
  });
  ipcMain.handle(ELECTRON_CHANNELS.appSetThemeSurface, (_event, input: ThemeSurfaceInput) => {
    const themeSurface = validateIpcInput(ELECTRON_CHANNELS.appSetThemeSurface, themeSurfaceInputSchema, input);
    windowManager.setThemeSurface(themeSurface.background, themeSurface.source);
  });
  ipcMain.handle(ELECTRON_CHANNELS.appSetWindowTranslucency, (_event, level: unknown) => {
    windowManager.setWindowTranslucency(validateIpcInput(ELECTRON_CHANNELS.appSetWindowTranslucency, windowTranslucencySchema, level));
  });
  ipcMain.handle(ELECTRON_CHANNELS.appSetMenuShortcutsIgnored, (_event, ignore: boolean) => {
    windowManager.setMenuShortcutsIgnored(
      validateBoolean(ELECTRON_CHANNELS.appSetMenuShortcutsIgnored, ignore),
    );
  });
  ipcMain.handle(ELECTRON_CHANNELS.appGetWindowPresentationState, (event) => (
    windowManager.getWindowPresentationStateForSender(event.sender)
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appWindowControl, (event, action: unknown) => {
    windowManager.controlWindowForSender(event.sender, validateIpcInput(ELECTRON_CHANNELS.appWindowControl, windowControlSchema, action));
  });
  ipcMain.handle(ELECTRON_CHANNELS.appGetMenuBar, (event) => {
    const window = windowManager.getMainWindowForWebContents(event.sender);
    return window ? getWindowMenuBar(window) : [];
  });
  ipcMain.handle(ELECTRON_CHANNELS.appPopupMenu, (event, input: unknown) => {
    const popup = validateIpcInput(ELECTRON_CHANNELS.appPopupMenu, popupMenuInputSchema, input);
    const window = windowManager.getMainWindowForWebContents(event.sender);
    return window ? popupWindowMenu(window, popup) : false;
  });
  ipcMain.handle(ELECTRON_CHANNELS.appGetQuickCaptureShortcutStatus, () => getQuickCaptureShortcutStatus());
  ipcMain.handle(ELECTRON_CHANNELS.appGetDesktopEntryStatus, () => getDesktopEntryStatus());
  ipcMain.handle(ELECTRON_CHANNELS.appGetTrayAvailable, () => isTrayAvailable());
  ipcMain.handle(ELECTRON_CHANNELS.appGetLoginItem, () => getLoginItem({ app }));
  ipcMain.handle(ELECTRON_CHANNELS.appSetLoginItem, (_event, openAtLogin: unknown) => (
    setLoginItem(validateBoolean(ELECTRON_CHANNELS.appSetLoginItem, openAtLogin), { app })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appSetDesktopEntryInstalled, (_event, installed: unknown) => (
    setDesktopEntryInstalled(validateBoolean(ELECTRON_CHANNELS.appSetDesktopEntryInstalled, installed))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appSubmitQuickCapture, (_event, content: string) => (
    windowManager.submitQuickCapture(validateIpcInput(
      ELECTRON_CHANNELS.appSubmitQuickCapture,
      quickCaptureContentSchema,
      content,
    ))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appHideQuickCapture, () => {
    windowManager.hideQuickCaptureWindow();
  });
  ipcMain.handle(ELECTRON_CHANNELS.appGetQuickCaptureState, () => windowManager.getQuickCaptureState());
  ipcMain.handle(ELECTRON_CHANNELS.appSetQuickCapturePinned, (_event, pinned: boolean) => (
    windowManager.setQuickCapturePinned(validateIpcInput(
      ELECTRON_CHANNELS.appSetQuickCapturePinned,
      quickCapturePinnedSchema,
      pinned,
    ))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.appResolveQuickCaptureSubmission, (_event, ack: QuickCaptureSubmissionAck) => {
    windowManager.resolveQuickCaptureSubmission(validateIpcInput(
      ELECTRON_CHANNELS.appResolveQuickCaptureSubmission,
      quickCaptureSubmissionAckSchema,
      ack,
    ));
  });
  ipcMain.handle(ELECTRON_CHANNELS.appResolveAgentRequest, (_event, ack: unknown) => {
    windowManager.resolveAgentRequest(validateIpcInput(ELECTRON_CHANNELS.appResolveAgentRequest, agentRequestAckSchema, ack));
  });
  ipcMain.handle(ELECTRON_CHANNELS.appReportAgentProposal, (_event, decision: unknown) => {
    const { proposalId, status } = validateIpcInput(ELECTRON_CHANNELS.appReportAgentProposal, agentProposalDecisionSchema, decision);
    agentProposals.settle(proposalId, status);
  });
  ipcMain.handle(ELECTRON_CHANNELS.appOpenPresentation, (_event, deck: PresentationDeck) => {
    windowManager.showPresentationWindow(validateIpcInput(ELECTRON_CHANNELS.appOpenPresentation, presentationDeckSchema, deck));
  });
  ipcMain.handle(ELECTRON_CHANNELS.appGetPresentation, () => windowManager.getPresentationDeck());
  ipcMain.handle(ELECTRON_CHANNELS.appClosePresentation, () => {
    windowManager.closePresentationWindow();
  });
  ipcMain.handle(ELECTRON_CHANNELS.appTogglePresentationFullScreen, () => windowManager.togglePresentationFullScreen());
  ipcMain.handle(ELECTRON_CHANNELS.appConfirm, async (_event, options: ConfirmDialogOptions) => {
    const validatedOptions = validateIpcInput(ELECTRON_CHANNELS.appConfirm, confirmDialogOptionsSchema, options);
    const confirmLabel = validatedOptions.confirmLabel ?? 'OK';
    const cancelLabel = validatedOptions.cancelLabel ?? 'Cancel';
    const messageBoxOptions: MessageBoxOptions = {
      type: validatedOptions.destructive ? 'warning' : 'question',
      title: validatedOptions.title ?? app.getName(),
      message: validatedOptions.message,
      detail: validatedOptions.detail,
      buttons: [confirmLabel, cancelLabel],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const targetWindow = windowManager.getTargetWindow();
    const result = targetWindow
      ? await dialog.showMessageBox(targetWindow, messageBoxOptions)
      : await dialog.showMessageBox(messageBoxOptions);

    return { confirmed: result.response === 0 };
  });

  const unsavedNotes = createUnsavedNotesWindows({
    folder: join(app.getPath('userData'), 'unsaved-notes'),
    providers: new Map([
      ['hackmd', createHackmdProvider({
        read: ({ id, teamPath }) => getNote(id, teamPath),
        readIfChanged: ({ id, teamPath }, etag) => getNoteIfChanged(id, teamPath, etag),
        write: ({ id, teamPath }, input) => (teamPath ? updateTeamNote(teamPath, id, input) : updateNote(id, input)),
        create: (teamPath, input) => (teamPath ? createTeamNote(teamPath, input) : createNote(input)),
      })],
      ['vault', createVaultProvider({
        find: findLocalNoteId,
        locate: locateLocalNote,
        read: readLocalNote,
        write: (input) => runLocalVaultMutation(() => writeLocalNote(input), ({ snapshot }) => snapshot),
        create: (input) => runLocalVaultMutation(() => createLocalNote(input), ({ snapshot }) => snapshot),
      })],
    ]),
    events: pluginHost && createSaveEvents({ listenersOf: pluginHost.listenersOf }),
    log: (message, error) => writeLog('main', message, error, 'error'),
  });
  ipcMain.handle(ELECTRON_CHANNELS.unsavedNotesSend, (event, request: unknown) => {
    unsavedNotes.receive(event.sender, validateIpcInput(ELECTRON_CHANNELS.unsavedNotesSend, unsavedNotesRequestSchema, request));
  });
  ipcMain.handle(ELECTRON_CHANNELS.unsavedNotesSave, (_event, request: unknown) => (
    unsavedNotes.save(validateIpcInput(ELECTRON_CHANNELS.unsavedNotesSave, saveRequestSchema, request))
  ));
  ipcMain.handle(ELECTRON_CHANNELS.unsavedNotesFlush, () => unsavedNotes.flush());

  if (plugins) {
    const readPermissions = (channel: string, accepted: unknown) => validateIpcInput(channel, pluginPermissionsSchema, accepted);
    ipcMain.handle(ELECTRON_CHANNELS.pluginsOpen, () => plugins.open());
    ipcMain.handle(ELECTRON_CHANNELS.pluginsConfirmStarted, () => plugins.confirmStarted());
    ipcMain.handle(ELECTRON_CHANNELS.pluginsList, () => plugins.list());
    ipcMain.handle(ELECTRON_CHANNELS.pluginsTurnOn, (_event, id: unknown, accepted: unknown) => plugins.turnOn(
      validateNonEmptyString(ELECTRON_CHANNELS.pluginsTurnOn, id),
      readPermissions(ELECTRON_CHANNELS.pluginsTurnOn, accepted),
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsTurnOff, (_event, id: unknown) => (
      plugins.turnOff(validateNonEmptyString(ELECTRON_CHANNELS.pluginsTurnOff, id))
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsReload, (_event, id: unknown, accepted: unknown) => plugins.reload(
      validateNonEmptyString(ELECTRON_CHANNELS.pluginsReload, id),
      readPermissions(ELECTRON_CHANNELS.pluginsReload, accepted),
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsGoBack, (_event, id: unknown) => (
      plugins.goBack(validateNonEmptyString(ELECTRON_CHANNELS.pluginsGoBack, id))
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsRemove, (_event, id: unknown) => (
      plugins.remove(validateNonEmptyString(ELECTRON_CHANNELS.pluginsRemove, id))
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsStart, () => plugins.startPlugins());
    ipcMain.handle(ELECTRON_CHANNELS.pluginsOpenFolder, async () => {
      const problem = await shell.openPath(await plugins.ensureFolder());
      if (problem) throw new Error(problem);
    });
    ipcMain.handle(ELECTRON_CHANNELS.pluginsLog, (_event, entry: unknown) => (
      plugins.log(validateIpcInput(ELECTRON_CHANNELS.pluginsLog, pluginLogEntrySchema, entry))
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsRunInBackground, (_event, commandId: unknown, args: unknown) => (
      pluginHost?.runCommand(validateNonEmptyString(ELECTRON_CHANNELS.pluginsRunInBackground, commandId), args)
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsReadData, () => plugins.data.readAll());
    ipcMain.handle(ELECTRON_CHANNELS.pluginsSetData, (_event, update: unknown) => (
      plugins.data.set(validateIpcInput(ELECTRON_CHANNELS.pluginsSetData, pluginDataUpdateSchema, update))
    ));
    ipcMain.handle(ELECTRON_CHANNELS.pluginsGetQuestion, () => pluginQuestions.current());
    ipcMain.handle(ELECTRON_CHANNELS.pluginsAnswer, (_event, key: unknown, allowed: unknown) => {
      pluginQuestions.answer(validateNonEmptyString(ELECTRON_CHANNELS.pluginsAnswer, key), allowed === true);
    });
  }

  /** What an older HackDesk put in the home folder is brought up to date, where it is. */
  async function updateInstalledFiles() {
    await updateAgentSkills(app.getPath('home'));
    if (pluginTools && existsSync(pluginTypesFolder)) await copyPluginTypes(pluginTools.types, pluginTypesFolder);
  }

  return {
    /**
     * Applies stored settings to the long-lived services. Startup calls this once settings recovery
     * has passed, so a damaged settings file that the user repairs still turns agent access on.
     */
    applyStoredSettings: (settings: AppSettings) => {
      noteIndex.setKeepHackmdNotes(settings.offline.keepHackmdNotes);
      // Off still runs through the bridge, which clears credentials left by an earlier crash.
      void agentBridge.setEnabled(settings.agentBridge.enabled);
      updateInstalledFiles().catch(error => writeLog('main', 'could not update the installed skills and plugin types', error, 'warn'));
    },
    finishSaves: unsavedNotes.finishSaves,
    noteOpener: unsavedNotes.opener,
    dispose: () => {
      unsavedNotes.dispose();
      agentBridge.dispose();
      requests.dispose();
      aiTurns.dispose();
      ai.dispose();
      dictationRequests.dispose();
      dictation.dispose();
      setHackmdDurableFallback(null);
      void noteIndex.close();
      closeLocalVaultWatcher();
    },
  };
}
