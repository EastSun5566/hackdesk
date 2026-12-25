import { app, clipboard, dialog, ipcMain as electronIpcMain, net, shell, utilityProcess } from 'electron';
import type { IpcMainInvokeEvent, MessageBoxOptions, WebContents } from 'electron';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

import type {
  ConfirmDialogOptions,
  OpenTextFileInput,
  PresentationDeck,
  QuickCaptureSubmissionAck,
  SaveTextFileInput,
  FatalRendererError,
  ThemeSurfaceInput,
  RequestOptions,
} from '../../../src/lib/electron-api';
import { BUILT_IN_MANIFESTS } from '../../../src/core/built-in-manifests';
import { createHackmdProvider } from '../../../src/core/providers/hackmd-provider';
import { callProvider, type NoteProviders, type ProviderCall, type WorkspaceChange, type WorkspaceLists, type WorkspaceMethod } from '../../../src/core/providers/note-provider';
import { createVaultProvider, type OnVaultLists } from '../../../src/core/providers/vault-provider';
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
  getFolderOrder,
  getNote,
  getNoteIfChanged,
  resolveNote,
  getTeamFolderOrder,
  listFolders,
  listHistory,
  listNotes,
  listTeamFolders,
  listTeamNotes,
  listTeams,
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
import { getActiveLocalVault, type AppSettings, type LocalVaultEntry } from '../../../src/lib/settings';
import { AGENT_BRIDGE_CREDENTIALS_NAME } from './agent-bridge/credentials';
import { createAgentCommands } from './agent-bridge/commands';
import { createAgentBridgeNotes } from './agent-bridge/notes';
import { createAgentProposals } from './agent-bridge/proposals';
import { AGENT_BRIDGE_API_VERSION } from './agent-bridge/router';
import { createAgentBridge } from './agent-bridge/server';
import { getAgentSkillTargets, installAgentSkills, removeAgentSkills, updateAgentSkills } from './agent-bridge/skill-install';
import { getCommandInfo, installCommand, removeCommand, type CommandInstallOptions } from './command-line/command-install';
import { createAiService } from './ai/ai-service';
import { setDictating } from './dictation/dictating-windows';
import { createDictationService, locateSpeechHelper } from './dictation/dictation-service';
import { createEngineDictationService, locateDictationEngine } from './dictation/engine-dictation-service';
import { createSpeechModel } from './dictation/speech-model';
import { createNoteIndexService } from './note-index/note-index-service';
import { getHackDeskRootPath } from './paths';
import { browseLocalDirectories, createLocalDirectory, resolveLocalDirectory } from './folder-picker';
import { openExternalUrl, openHackmdEditor } from './url-policy';
import { createHackmdRequests } from './hackmd-requests';
import { createUnsavedNotesWindows } from './unsaved-notes-windows';
import { getWindowMenuBar, popupWindowMenu } from './app-menu';
import { createPluginCommands } from './plugins/plugin-commands';
import type { BuiltInPlugins } from './plugins/built-in-plugins';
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
  dictationAudioInputSchema,
  dictationInstallInputSchema,
  dictationStartInputSchema,
  noteSearchInputSchema,
  notePassagesInputSchema,
  noteBacklinksInputSchema,
  resolveNoteLinkInputSchema,
  confirmDialogOptionsSchema,
  fatalRendererErrorSchema,
  localVaultVaultIdInputSchema,
  localVaultWorkspaceInputSchema,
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
  providerCallSchema,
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
  newWindowInputSchema,
  requestOptionsSchema,
  unsavedNotesRequestSchema,
  saveRequestSchema,
  validateIpcInput,
  validateBoolean,
  validateNonEmptyString,
  validateString,
} from './ipc-validation';

/** What a window asks of a provider that changes nothing. */
const READING_METHODS = new Set<WorkspaceMethod>([
  'list', 'listNotes', 'listFolders', 'read', 'readDocument', 'resolveLink', 'listHistory', 'listTrash', 'listVersions', 'getVersion', 'compareVersions',
  'listComments', 'revealNote', 'revealFolder',
]);

export function registerIpcHandlers(
  windowManager: Pick<WindowManager,
    | 'cancelClose' | 'cancelCloseForSender' | 'confirmClose' | 'confirmCloseForSender' | 'holdClose' | 'holdCloseForSender'
    | 'getMainWindow' | 'getMainWindows' | 'getMainWindowForWebContents' | 'getTargetWindow' | 'sendToAllMainWindows'
    | 'getWindowPresentationState' | 'getWindowPresentationStateForSender' | 'controlWindowForSender' | 'hideQuickCaptureWindow' | 'isTrustedIpcSender'
    | 'resolveQuickCaptureSubmission' | 'requestForAgent' | 'resolveAgentRequest' | 'setMenuShortcutsIgnored' | 'setThemeSurface' | 'setWindowTranslucency' | 'newMainWindow'
    | 'submitQuickCapture' | 'getQuickCaptureState' | 'setQuickCapturePinned' | 'showPresentationWindow' | 'isMainWindowFocused' | 'showAndFocusMainWindow' | 'getPresentationDeck' | 'closePresentationWindow' | 'togglePresentationFullScreen'
  >,
  options: {
    builtInPlugins: Pick<BuiltInPlugins, 'vault' | 'onDidChange'>;
    onSettingsUpdated?: (settings: Awaited<ReturnType<typeof updateStoredSettings>>) => void;
    plugins?: UserPluginsService;
    pluginTools?: PluginTools;
    pluginHost?: PluginHost;
  },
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
    options: RequestOptions | undefined,
    method: (...args: NoInfer<[...A, AbortSignal?]>) => Promise<T>,
    args: A,
  ) => {
    const metadata = validateIpcInput('request', requestOptionsSchema, options);
    if (metadata) return requests.run(event.sender, metadata.requestId, signal => method(...args, signal));
    const parameters: [...A, AbortSignal?] = [...args];
    return method(...parameters);
  };
  ipcMain.handle(ELECTRON_CHANNELS.providersCancelRequest, (event, requestId) => {
    const metadata = validateIpcInput(ELECTRON_CHANNELS.providersCancelRequest, requestOptionsSchema, { requestId })!;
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
    const metadata = validateIpcInput(ELECTRON_CHANNELS.aiCancelTurn, requestOptionsSchema, { requestId })!;
    aiTurns.cancel(event.sender, metadata.requestId);
  });
  const dictationEngine = locateDictationEngine(app);
  const engineDictation = dictationEngine && createEngineDictationService({
    isIncluded: dictationEngine.isIncluded,
    fork: () => utilityProcess.fork(dictationEngine.script, [], { serviceName: 'HackDesk Dictation', env: dictationEngine.env }),
    model: createSpeechModel({
      folder: join(app.getPath('userData'), 'speech-models'),
      override: dictationEngine.modelPath,
      fetch: (url, init) => net.fetch(url, init),
    }),
    getPreferredLanguages: () => app.getPreferredSystemLanguages(),
    log: message => writeLog('main', message, undefined, 'warn'),
  });
  const dictation = engineDictation ?? createDictationService(() => locateSpeechHelper(app));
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
    const { sender } = event;
    const send = sendDictationEvent(sender, requestId);
    return dictationRequests.run(sender, requestId, signal => (
      dictation.start(requestId, locale, signal, (dictationEvent) => {
        // The window can use the microphone from here until the recording ends.
        if (dictationEvent.type === 'capture') setDictating(sender, requestId);
        send(dictationEvent);
      })
    )).finally(() => setDictating(sender, null, requestId));
  });
  ipcMain.handle(ELECTRON_CHANNELS.dictationAudio, (event, input) => {
    const { requestId, samples } = validateIpcInput(ELECTRON_CHANNELS.dictationAudio, dictationAudioInputSchema, input);
    if (dictationRequests.owns(event.sender, requestId)) engineDictation?.receiveAudio(requestId, samples);
  });
  ipcMain.handle(ELECTRON_CHANNELS.dictationRemoveModel, () => engineDictation?.removeModel());
  ipcMain.handle(ELECTRON_CHANNELS.dictationStop, (event, requestId) => {
    const metadata = validateIpcInput(ELECTRON_CHANNELS.dictationStop, requestOptionsSchema, { requestId })!;
    if (dictationRequests.owns(event.sender, metadata.requestId)) dictation.stop(metadata.requestId);
  });
  ipcMain.handle(ELECTRON_CHANNELS.dictationCancel, (event, requestId) => {
    const metadata = validateIpcInput(ELECTRON_CHANNELS.dictationCancel, requestOptionsSchema, { requestId })!;
    dictationRequests.cancel(event.sender, metadata.requestId);
  });
  const { vault } = options.builtInPlugins;
  const noteIndex = createNoteIndexService({
    path: join(getHackDeskRootPath(), 'cache', 'notes.sqlite'),
    readNotes: vault.readMany,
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
      vault,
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
  ipcMain.handle(ELECTRON_CHANNELS.noteIndexClear, () => {
    // The in-memory fallback goes too, so nothing cached survives the request.
    clearHackmdCache();
    return noteIndex.status();
  });

  /** Tells every window what a folder of the Local Vault holds now. */
  const tellOfVaultChange = (lists: WorkspaceLists) => {
    windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.providersDidChange, 'vault', lists);
  };
  const onVaultLists: OnVaultLists = (lists, reason) => {
    void noteIndex.indexVault(lists);
    if (reason === 'change') tellOfVaultChange(lists);
    // Windows hear that their text is saved first. Until then, a newer file is another program's change to them.
    if (reason === 'save') setImmediate(tellOfVaultChange, lists);
  };
  options.builtInPlugins.onDidChange((_scheme, lists) => onVaultLists(lists, 'change'));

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
  /** Reads a folder, adds it to the settings and opens it. Shared by both pickers. */
  const chooseFolder = async (path: string) => {
    const lists = await vault.openFolder(path);
    const settings = await updateStoredSettings({ localVaultPath: path });
    options.onSettingsUpdated?.(settings);
    onVaultLists(lists, 'read');
    return { canceled: false, settings, lists };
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

    return chooseFolder(result.filePaths[0]);
  });
  // What choosing a folder would read, for the page's confirmation: read-only, and stops early on
  // a huge folder (a home folder, a drive).
  ipcMain.handle(ELECTRON_CHANNELS.localVaultMeasure, async (_event, input: unknown) => {
    const { path } = validateIpcInput(ELECTRON_CHANNELS.localVaultMeasure, localVaultChoosePathInputSchema, input);
    const rootPath = await resolveLocalDirectory(path);
    return { path: rootPath, name: basename(rootPath) || rootPath, ...await vault.measureFolder(rootPath) };
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultChoosePath, async (_event, input: unknown) => {
    const { path } = validateIpcInput(ELECTRON_CHANNELS.localVaultChoosePath, localVaultChoosePathInputSchema, input);
    // The page asks the person to confirm the folder (see useLocalVaultSession) before calling this.
    return chooseFolder(await resolveLocalDirectory(path));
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
  /** Removes a folder from the settings. Only it stops being watched and searched: another window may show the others. */
  const removeFolder = async (folder: LocalVaultEntry | null | undefined, update: Parameters<typeof updateStoredSettings>[0]) => {
    const settings = await updateStoredSettings(update);
    options.onSettingsUpdated?.(settings);
    const workspace = folder ? await vault.closeFolder(folder.path) : null;
    if (workspace !== null) void noteIndex.forgetVault(workspace);
    return settings;
  };
  ipcMain.handle(ELECTRON_CHANNELS.localVaultDisconnect, async () => (
    removeFolder(getActiveLocalVault(await readStoredSettings()), { localVaultPath: null })
  ));
  ipcMain.handle(ELECTRON_CHANNELS.localVaultActivate, async (_event, input: unknown) => {
    const { vaultId } = validateIpcInput(ELECTRON_CHANNELS.localVaultActivate, localVaultVaultIdInputSchema, input);
    const settings = await updateStoredSettings({ localVaultActivateId: vaultId });
    options.onSettingsUpdated?.(settings);
    return settings;
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultForget, async (_event, input: unknown) => {
    const { vaultId } = validateIpcInput(ELECTRON_CHANNELS.localVaultForget, localVaultVaultIdInputSchema, input);
    const { localVault: { vaults } } = await readStoredSettings();
    return removeFolder(vaults.find(({ id }) => id === vaultId), { localVaultRemoveId: vaultId });
  });
  ipcMain.handle(ELECTRON_CHANNELS.localVaultWorkspace, async (_event, input: unknown) => {
    const mutation = validateIpcInput(ELECTRON_CHANNELS.localVaultWorkspace, localVaultWorkspaceInputSchema, input);
    // A workspace edit removes no configured folder, so every folder keeps its watcher and index:
    // another window may show the folder this one leaves.
    const settings = await updateStoredSettings({ localWorkspace: mutation });
    options.onSettingsUpdated?.(settings);
    return settings;
  });
  ipcMain.handle(ELECTRON_CHANNELS.hackmdValidateToken, (event, token: string, options?: RequestOptions) => (
    runRequest(event, options, validateToken, [validateNonEmptyString(ELECTRON_CHANNELS.hackmdValidateToken, token)])
  ));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdGetCurrentUser, (event, options?: RequestOptions) => runRequest(event, options, getCurrentUser, []));
  ipcMain.handle(ELECTRON_CHANNELS.hackmdListTeams, (event, options?: RequestOptions) => runRequest(event, options, listTeams, []));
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

  const tellOfHackmdChange = (change: WorkspaceChange) => windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.providersDidChange, 'hackmd', change);
  const builtInProviders: NoteProviders = new Map([
    ['hackmd', createHackmdProvider({
      listNotes: (teamPath, signal) => (teamPath ? listTeamNotes(teamPath, signal) : listNotes(signal)),
      listFolders: (teamPath, signal) => (teamPath ? listTeamFolders(teamPath, signal) : listFolders(signal)),
      read: ({ id, workspace: teamPath }, signal) => getNote(id, teamPath, signal),
      readIfChanged: ({ id, workspace: teamPath }, etag) => getNoteIfChanged(id, teamPath, etag),
      update: ({ id, workspace: teamPath }, input) => (teamPath ? updateTeamNote(teamPath, id, input) : updateNote(id, input)),
      create: (teamPath, input) => (teamPath ? createTeamNote(teamPath, input) : createNote(input)),
      remove: ({ id, workspace: teamPath }) => (teamPath ? deleteTeamNote(teamPath, id) : deleteNote(id)),
      restore: restoreNotes,
      async resolveLink(link, signal) {
        const { noteId, teamPath, ...found } = await resolveNote(link, signal);
        return { ...found, note: { provider: 'hackmd', workspace: teamPath, id: noteId } };
      },
      createFolder: (teamPath, input) => (teamPath ? createTeamFolder(teamPath, input) : createFolder(input)),
      updateFolder: (teamPath, id, input) => (teamPath ? updateTeamFolder(teamPath, id, input) : updateFolder(id, input)),
      removeFolder: (teamPath, id) => (teamPath ? deleteTeamFolder(teamPath, id) : deleteFolder(id)),
      readFolderOrder: (teamPath, signal) => (teamPath ? getTeamFolderOrder(teamPath, signal) : getFolderOrder(signal)),
      writeFolderOrder: (teamPath, order) => (teamPath ? updateTeamFolderOrder(teamPath, order) : updateFolderOrder(order)),
      listHistory,
      listTrash,
      listVersions: ({ id }, query, signal) => listNoteVersions(id, query, signal),
      getVersion: ({ id }, version, signal) => getNoteVersion(id, version, signal),
      compareVersions: ({ id }, base, target, signal) => compareNoteVersions(id, base, target, signal),
      createVersion: ({ id }, input) => createNoteVersion(id, input),
      updateVersion: ({ id }, version, input) => updateNoteVersion(id, version, input),
      listComments: ({ id }, query, signal) => listNoteComments(id, query, signal),
      setCommentResolved: ({ id }, comment, resolved) => setNoteCommentResolved(id, comment, resolved),
      addImage: ({ id }, image, signal) => uploadNoteImage(id, image, signal),
    }, tellOfHackmdChange)],
    ['vault', createVaultProvider(vault, onVaultLists)],
  ]);
  const providers: NoteProviders = { get: (scheme) => builtInProviders.get(scheme) ?? pluginHost?.getProvider(scheme) };
  ipcMain.handle(ELECTRON_CHANNELS.providersCall, async (event, input: unknown, options?: RequestOptions) => {
    const call = validateIpcInput(ELECTRON_CHANNELS.providersCall, providerCallSchema, input);
    try {
      return await runRequest(event, options, (asked: ProviderCall, signal?: AbortSignal) => callProvider(providers, asked, signal), [call]);
    } finally {
      // A change that failed may still have been made. HackMD and the Local Vault tell of theirs themselves.
      if (!READING_METHODS.has(call.method) && !builtInProviders.get(call.scheme)) {
        windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.providersDidChange, call.scheme);
      }
    }
  });
  ipcMain.handle(ELECTRON_CHANNELS.providersListPlugins, async () => {
    // The plugin host hears which plugins are on once they have been read, as HackDesk starts.
    await plugins?.listRunning();
    return pluginHost?.listProviders() ?? [];
  });

  const unsavedNotes = createUnsavedNotesWindows({
    folder: join(app.getPath('userData'), 'unsaved-notes'),
    providers,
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
    },
  };
}
