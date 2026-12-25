import { describe, expect, it, vi, beforeEach, type Mock } from 'vitest';
import type { WindowManager } from './window-manager';
import type { watchLocalVault } from './local-vault-service';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dialog } from 'electron';

import { toDocumentSummary, toVaultLists } from '../../../src/core/providers/vault-lists';
import { ELECTRON_CHANNELS } from '../shared/channels';

const ipcHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
const clipboardMock = vi.hoisted(() => ({
  writeText: vi.fn(async (): Promise<void> => undefined),
}));
const settingsMock = vi.hoisted(() => ({
  readHackmdCliAccessToken: vi.fn(async () => 'cli-token'),
  updateStoredSettings: vi.fn(async () => ({
    title: 'HackDesk',
    appearance: null,
    hasHackmdApiToken: true,
    hasAppearanceSettings: true,
    hackmdCliConfig: { hasAccessToken: true, hasCustomEndpoint: false },
    onboarding: { hackmdTokenSetupDeferred: false },
    shouldShowHackmdOnboarding: false,
  })),
  getSafeSettings: vi.fn(),
  readStoredSettings: vi.fn(),
}));
const aiServiceMock = vi.hoisted(() => ({
  listProviders: vi.fn(async () => []),
  refresh: vi.fn(),
  runTurn: vi.fn(),
  askNotes: vi.fn(async (_input: unknown, _signal: AbortSignal, _onDelta: (text: string) => void) => 'answer'),
  prewarm: vi.fn(async () => undefined),
  applySettings: vi.fn(),
  dispose: vi.fn(),
}));
const hackmdServiceMock = vi.hoisted(() => ({
  listNotes: vi.fn(),
  listTeamNotes: vi.fn(),
  listFolders: vi.fn(),
  listTeamFolders: vi.fn(),
  getFolderOrder: vi.fn(),
  getTeamFolderOrder: vi.fn(),
  getNoteIfChanged: vi.fn(),
  resolveNote: vi.fn(),
  restoreNote: vi.fn(),
  listTrash: vi.fn(),
  restoreNotes: vi.fn(),
  listNoteComments: vi.fn(),
  setNoteCommentResolved: vi.fn(),
  listNoteVersions: vi.fn(),
  getNoteVersion: vi.fn(),
  compareNoteVersions: vi.fn(),
  createNoteVersion: vi.fn(),
  updateNoteVersion: vi.fn(),
  validateToken: vi.fn(async () => ({
    id: 'user-1',
    email: 'michael@example.com',
    name: 'Michael',
    username: 'michael',
    photo: null,
    upgraded: false,
    teams: [],
  })),
}));
const localVaultSnapshot = vi.hoisted(() => ({
  vaultId: 'vault-1',
  rootPath: '/tmp/local-vault',
  notes: [],
  folders: [],
}));
const localVaultMutationResult = vi.hoisted(() => ({
  document: {
    id: 'note-1',
    title: 'Draft',
    relativePath: 'Draft.md',
    parentPath: null,
    createdAtMillis: 1,
    updatedAtMillis: 1,
    revision: 'hash',
    content: 'Body',
  },
  snapshot: localVaultSnapshot,
}));
const localVaultFolderMutationResult = vi.hoisted(() => ({
  folder: {
    id: 'local-folder:Projects/Design',
    name: 'Design',
    relativePath: 'Projects/Design',
    parentPath: 'Projects',
    createdAtMillis: 1,
    updatedAtMillis: 1,
  },
  snapshot: localVaultSnapshot,
}));
const localVaultServiceMock = vi.hoisted(() => ({
  readLocalVaultNotesForIndex: vi.fn(async () => []),
  browseLocalDirectories: vi.fn(async () => ({ path: '/tmp', parent: '/', home: '/tmp', entries: [] })),
  createLocalDirectory: vi.fn(async () => ({ path: '/tmp/new' })),
  resolveLocalDirectory: vi.fn(async (path: string) => path),
  createLocalFolder: vi.fn(),
  createLocalNote: vi.fn(async () => localVaultMutationResult),
  readLocalVaultIdentity: vi.fn(async (): Promise<{ rootPath: string; vaultId: string } | null> => null),
  LOCAL_VAULT_SIZE_LIMIT: 20_000,
  measureLocalVaultFolder: vi.fn(async () => ({ notes: 3, entries: 5, exceedsLimit: false })),
  importLocalVaultAttachment: vi.fn(),
  moveLocalFolder: vi.fn(),
  moveLocalNote: vi.fn(),
  findLocalNoteId: vi.fn(),
  locateLocalNote: vi.fn(),
  readLocalNote: vi.fn(),
  renameLocalFolder: vi.fn(),
  revealLocalVaultFolder: vi.fn(),
  revealLocalVaultNote: vi.fn(),
  revealLocalVaultRoot: vi.fn(),
  scanLocalVault: vi.fn(async () => localVaultSnapshot),
  scanLocalVaultFolder: vi.fn(async (_id: string) => localVaultSnapshot),
  trashLocalFolder: vi.fn(),
  trashLocalNote: vi.fn(),
  watchLocalVault: vi.fn<typeof watchLocalVault>(() => ({ close: vi.fn(), pause: vi.fn(), resume: vi.fn() })),
  writeLocalNote: vi.fn(),
}));

vi.mock('electron', () => ({
  shell: { trashItem: vi.fn() },
  app: {
    getName: vi.fn(() => 'HackDesk'),
    getVersion: vi.fn(() => '1.0.0'),
    getAppPath: vi.fn(() => '/app'),
    getPath: vi.fn((name: string) => (name === 'userData' ? join(tmpdir(), 'hackdesk-ipc-handlers-test') : '/home/test')),
  },
  clipboard: clipboardMock,
  dialog: {
    showMessageBox: vi.fn(async () => ({ response: 1 })),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler);
    }),
  },
}));

vi.mock('./settings', () => settingsMock);
vi.mock('./ai/ai-service', () => ({ createAiService: vi.fn(() => aiServiceMock) }));
const engineDictationMock = vi.hoisted(() => ({ start: vi.fn(), receiveAudio: vi.fn(), stop: vi.fn(), dispose: vi.fn() }));
vi.mock('./dictation/engine-dictation-service', () => ({
  // As on Windows and Linux, wherever this test runs.
  locateDictationEngine: () => ({ script: 'engine.cjs', modelPath: null, isIncluded: true, env: {} }),
  createEngineDictationService: () => engineDictationMock,
}));
vi.mock('./local-vault-service', () => localVaultServiceMock);
const noteIndexMock = vi.hoisted(() => ({
  hackmdFallback: null,
  setKeepHackmdNotes: vi.fn(),
  indexVault: vi.fn(async () => undefined),
  forgetVaults: vi.fn(async () => undefined),
  forgetVault: vi.fn(async () => undefined),
  search: vi.fn(() => ({ matches: [], indexedCount: 0 })),
  findPassages: vi.fn(() => ({ passages: [], indexedCount: 0 })),
  status: vi.fn(() => ({ hackmdNotes: 0, hackmdBytes: 0, localNotes: 0 })),
  resolveLink: vi.fn(() => null),
  backlinks: vi.fn(() => ({ notes: [], hackmdIndexed: 0 })),
  close: vi.fn(async () => undefined),
}));
vi.mock('./note-index/note-index-service', () => ({ createNoteIndexService: () => noteIndexMock }));
const agentBridgeMock = vi.hoisted(() => ({
  setEnabled: vi.fn(async () => undefined),
  restart: vi.fn(async () => undefined),
  settled: vi.fn(async () => undefined),
  getPort: vi.fn((): number | null => null),
  dispose: vi.fn(),
}));
const skillInstallMock = vi.hoisted(() => {
  const targets = [{ id: 'claude', label: 'Claude Code', installed: true, conflict: false }];
  return {
    targets,
    getAgentSkillTargets: vi.fn(async () => targets),
    installAgentSkills: vi.fn(async () => targets),
    removeAgentSkills: vi.fn(async () => targets),
  };
});
vi.mock('./agent-bridge/skill-install', () => skillInstallMock);
const commandInstallMock = vi.hoisted(() => {
  const command = { method: 'link', location: '/home/test/.local/bin/hackdesk', installed: false, outdated: false, conflict: false, blocked: null };
  return {
    command,
    getCommandInfo: vi.fn(async () => command),
    installCommand: vi.fn(async () => command),
    removeCommand: vi.fn(async () => command),
  };
});
vi.mock('./command-line/command-install', () => commandInstallMock);
const createAgentBridgeMock = vi.hoisted(() => vi.fn((_options: unknown) => agentBridgeMock));
vi.mock('./agent-bridge/server', () => ({ createAgentBridge: createAgentBridgeMock }));
vi.mock('./hackmd-service', () => ({
  clearHackmdCache: vi.fn(),
  setHackmdDurableFallback: vi.fn(),
  createFolder: vi.fn(),
  createNote: vi.fn(),
  createTeamFolder: vi.fn(),
  createTeamNote: vi.fn(),
  deleteFolder: vi.fn(),
  deleteNote: vi.fn(),
  deleteTeamFolder: vi.fn(),
  deleteTeamNote: vi.fn(),
  getCurrentUser: vi.fn(),
  getFolderOrder: hackmdServiceMock.getFolderOrder,
  getNote: vi.fn(),
  getNoteIfChanged: hackmdServiceMock.getNoteIfChanged,
  getTeamFolderOrder: hackmdServiceMock.getTeamFolderOrder,
  listFolders: hackmdServiceMock.listFolders,
  listHistory: vi.fn(),
  listNotes: hackmdServiceMock.listNotes,
  listTeamFolders: hackmdServiceMock.listTeamFolders,
  listTeamNotes: hackmdServiceMock.listTeamNotes,
  listTeams: vi.fn(),
  restoreNote: hackmdServiceMock.restoreNote,
  listTrash: hackmdServiceMock.listTrash,
  restoreNotes: hackmdServiceMock.restoreNotes,
  listNoteComments: hackmdServiceMock.listNoteComments,
  setNoteCommentResolved: hackmdServiceMock.setNoteCommentResolved,
  listNoteVersions: hackmdServiceMock.listNoteVersions,
  getNoteVersion: hackmdServiceMock.getNoteVersion,
  compareNoteVersions: hackmdServiceMock.compareNoteVersions,
  createNoteVersion: hackmdServiceMock.createNoteVersion,
  updateNoteVersion: hackmdServiceMock.updateNoteVersion,
  updateFolder: vi.fn(),
  updateFolderOrder: vi.fn(),
  updateNote: vi.fn(),
  updateTeamFolder: vi.fn(),
  updateTeamFolderOrder: vi.fn(),
  updateTeamNote: vi.fn(),
  uploadNoteImage: vi.fn(),
  validateToken: hackmdServiceMock.validateToken,
  resolveNote: hackmdServiceMock.resolveNote,
}));
vi.mock('./app-menu', () => ({
  getWindowMenuBar: vi.fn(() => []),
  popupWindowMenu: vi.fn(async () => false),
}));
vi.mock('./url-policy', () => ({
  openExternalUrl: vi.fn(),
  openHackmdEditor: vi.fn(),
}));
vi.mock('./app-file-dialog', () => ({
  openTextFile: vi.fn(),
  saveTextFile: vi.fn(),
}));
vi.mock('./app-updater', () => ({
  checkForElectronUpdates: vi.fn(),
}));
vi.mock('./logging', () => ({
  exportDebugLogs: vi.fn(),
  recordFatalRendererError: vi.fn(),
  writeLog: vi.fn(),
}));
vi.mock('./linux-desktop-entry', () => ({
  getDesktopEntryStatus: vi.fn(async () => 'missing'),
  setDesktopEntryInstalled: vi.fn(async (installed: boolean) => (installed ? 'installed' : 'missing')),
}));

vi.mock('./tray-availability', () => ({
  isTrayAvailable: vi.fn(async () => false),
}));

vi.mock('./login-item', () => ({
  getLoginItem: vi.fn(async () => ({ supported: true, openAtLogin: false, requiresApproval: false, managedElsewhere: false })),
  setLoginItem: vi.fn(async (openAtLogin: boolean) => ({ supported: true, openAtLogin, requiresApproval: false, managedElsewhere: false })),
}));

vi.mock('./global-shortcuts', () => ({
  getQuickCaptureShortcutStatus: vi.fn(() => ({
    shortcut: 'control+alt+h',
    registered: true,
  })),
}));

import { isDictating } from './dictation/dictating-windows';
import { registerIpcHandlers } from './ipc-handlers';
import { clearHackmdCache } from './hackmd-service';
import { getWindowMenuBar, popupWindowMenu } from './app-menu';
import type { UserPluginsService } from './plugins/user-plugins';

const windowManager = {
  cancelClose: vi.fn(),
  cancelCloseForSender: vi.fn(),
  holdClose: vi.fn(),
  holdCloseForSender: vi.fn(),
  confirmClose: vi.fn(),
  confirmCloseForSender: vi.fn(),
  getMainWindow: vi.fn<WindowManager['getMainWindow']>(() => null),
  getMainWindows: vi.fn(() => []),
  getMainWindowForWebContents: vi.fn<WindowManager['getMainWindowForWebContents']>(() => null),
  sendToAllMainWindows: vi.fn(),
  newMainWindow: vi.fn(),
  getTargetWindow: vi.fn(() => null),
  getWindowPresentationState: vi.fn(() => ({ fullScreen: true, maximized: false })),
  getWindowPresentationStateForSender: vi.fn(() => ({ fullScreen: true, maximized: false })),
  controlWindowForSender: vi.fn(),
  hideQuickCaptureWindow: vi.fn(),
  isTrustedIpcSender: vi.fn(() => true),
  resolveQuickCaptureSubmission: vi.fn(),
  requestForAgent: vi.fn(),
  resolveAgentRequest: vi.fn(),
  setMenuShortcutsIgnored: vi.fn(),
  setThemeSurface: vi.fn(),
  setWindowTranslucency: vi.fn(),
  submitQuickCapture: vi.fn(async () => ({ accepted: true as const })),
  getQuickCaptureState: vi.fn(() => ({ pinned: false, pinShortcut: 'mod+shift+p' })),
  setQuickCapturePinned: vi.fn((pinned: boolean) => ({ pinned, pinShortcut: 'mod+shift+p' })),
  showPresentationWindow: vi.fn(),
  isMainWindowFocused: vi.fn(() => false),
  showAndFocusMainWindow: vi.fn(),
  getPresentationDeck: vi.fn(() => ({ title: 'Deck', content: '# One', fullScreen: false })),
  closePresentationWindow: vi.fn(),
  togglePresentationFullScreen: vi.fn(() => true),
};

describe('registerIpcHandlers', () => {
  beforeEach(() => {
    ipcHandlers.clear();
    vi.clearAllMocks();
  });

  it('rejects an untrusted sender before invoking a privileged handler', () => {
    windowManager.isTrustedIpcSender.mockReturnValueOnce(false);
    registerIpcHandlers(windowManager);

    const handler = ipcHandlers.get(ELECTRON_CHANNELS.settingsGet);
    expect(() => handler?.({})).toThrow('Blocked untrusted IPC sender');
    expect(settingsMock.getSafeSettings).not.toHaveBeenCalled();
  });

  it('streams AI turn deltas to the requesting window and cancels only its own turn', async () => {
    const registration = registerIpcHandlers(windowManager);
    const run = ipcHandlers.get(ELECTRON_CHANNELS.aiRunTurn)!;
    const cancel = ipcHandlers.get(ELECTRON_CHANNELS.aiCancelTurn)!;
    const send = vi.fn();
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, send });
    const other = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() });
    const requestId = '6c4a1a39-5d9b-4c4f-9a43-5f1c2b0d9e11';
    const input = { requestId, providerId: 'claude', action: 'summarize', text: 'Note' };
    expect(() => run({ sender }, { ...input, providerId: 'gemini' })).toThrow(/Invalid/);
    expect(() => run({ sender }, { ...input, command: '/bin/sh' })).toThrow(/Invalid/);
    let signal!: AbortSignal;
    aiServiceMock.runTurn.mockImplementationOnce((_input, input: AbortSignal, onDelta: (text: string) => void) => {
      signal = input;
      onDelta('Sum');
      return new Promise((_resolve, reject) => input.addEventListener('abort', () => reject(input.reason), { once: true }));
    });
    const pending = expect(run({ sender }, input)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledWith(ELECTRON_CHANNELS.aiTurnDelta, { requestId, text: 'Sum' });
    cancel({ sender: other }, requestId);
    expect(signal.aborted).toBe(false);
    cancel({ sender }, requestId);
    await pending;
    registration.dispose();
    expect(aiServiceMock.dispose).toHaveBeenCalledOnce();
  });

  it('validates questions about notes and streams their answers to the asking window', async () => {
    registerIpcHandlers(windowManager);
    const scope = { type: 'local', vaultId: 'vault-1' };
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexFindPassages)?.({}, { question: ' 結論是什麼？ ', scope });
    expect(noteIndexMock.findPassages).toHaveBeenCalledWith({ question: '結論是什麼？', scope });
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.noteIndexFindPassages)?.({}, { question: '  ', scope })).toThrow(/Invalid/);

    const ask = ipcHandlers.get(ELECTRON_CHANNELS.aiAskNotes)!;
    const send = vi.fn();
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, send });
    const input = {
      requestId: '6c4a1a39-5d9b-4c4f-9a43-5f1c2b0d9e11',
      providerId: 'claude',
      question: 'What did we decide?',
      sources: [{ title: 'Weekly', text: 'We ship offline reading.' }],
      history: [],
    };
    aiServiceMock.askNotes.mockImplementationOnce(async (_input, _signal, onDelta: (text: string) => void) => {
      onDelta('Offline [1]');
      return 'Offline [1]';
    });
    await expect(ask({ sender }, input)).resolves.toBe('Offline [1]');
    expect(send).toHaveBeenCalledWith(ELECTRON_CHANNELS.aiTurnDelta, { requestId: input.requestId, text: 'Offline [1]' });
    expect(() => ask({ sender }, { ...input, sources: [] })).toThrow(/Invalid/);
    expect(() => ask({ sender }, { ...input, sources: Array.from({ length: 9 }, () => input.sources[0]) })).toThrow(/Invalid/);
    expect(() => ask({ sender }, { ...input, history: [{ question: 'a', answer: 'x'.repeat(2_001) }] })).toThrow(/Invalid/);
  });

  it('opens the microphone to a window only while it dictates, and takes audio only from there', async () => {
    registerIpcHandlers(windowManager);
    const createSender = () => Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() });
    const sender = createSender();
    const window = sender as unknown as Electron.WebContents;
    const requestId = '930d83f6-a454-4a54-9d7c-0535ab682112';
    let finish!: (text: string) => void;
    let capture!: () => void;
    engineDictationMock.start.mockImplementationOnce((_id, _locale, _signal, onEvent: (event: { type: 'capture' }) => void) => {
      capture = () => onEvent({ type: 'capture' });
      return new Promise((resolve) => { finish = resolve; });
    });
    const transcript = ipcHandlers.get(ELECTRON_CHANNELS.dictationStart)!({ sender }, { requestId, locale: 'en' });
    expect(isDictating(window)).toBe(false);
    capture();
    expect(isDictating(window)).toBe(true);

    const sendAudio = ipcHandlers.get(ELECTRON_CHANNELS.dictationAudio)!;
    const samples = new Float32Array(1_600);
    sendAudio({ sender: createSender() }, { requestId, samples });
    expect(engineDictationMock.receiveAudio).not.toHaveBeenCalled();
    for (const bad of [new Float32Array(0), new Float32Array(16_001), [0.1]]) {
      expect(() => sendAudio({ sender }, { requestId, samples: bad })).toThrow(/Invalid/);
    }
    sendAudio({ sender }, { requestId, samples });
    expect(engineDictationMock.receiveAudio).toHaveBeenCalledExactlyOnceWith(requestId, samples);

    finish('Hello');
    await expect(transcript).resolves.toBe('Hello');
    expect(isDictating(window)).toBe(false);
  });

  it('validates request IDs and cancels only the trusted owner request', async () => {
    const registration = registerIpcHandlers(windowManager);
    const read = ipcHandlers.get(ELECTRON_CHANNELS.hackmdGetNoteIfChanged)!;
    const cancel = ipcHandlers.get(ELECTRON_CHANNELS.hackmdCancelRequest)!;
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const other = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const requestId = '930d83f6-a454-4a54-9d7c-0535ab682112';
    expect(() => read({ sender }, 'note-1', null, '"1"', { requestId: 'invalid' })).toThrow(/Invalid/);
    expect(hackmdServiceMock.getNoteIfChanged).not.toHaveBeenCalled();
    let signal!: AbortSignal;
    hackmdServiceMock.getNoteIfChanged.mockImplementationOnce((_id, _team, _etag, input: AbortSignal) => {
      signal = input;
      return new Promise((_resolve, reject) => input.addEventListener('abort', () => reject(input.reason), { once: true }));
    });
    const pending = expect(read({ sender }, 'note-1', null, '"1"', { requestId })).rejects.toMatchObject({ name: 'AbortError' });
    cancel({ sender: other }, requestId);
    expect(signal.aborted).toBe(false);
    windowManager.isTrustedIpcSender.mockReturnValueOnce(false);
    expect(() => cancel({ sender }, requestId)).toThrow('Blocked untrusted IPC sender');
    expect(signal.aborted).toBe(false);
    expect(() => cancel({ sender }, 'invalid')).toThrow(/Invalid/);
    cancel({ sender }, requestId);
    await pending;
    registration.dispose();
  });

  it('reads the lists of a workspace, until the window no longer wants them', async () => {
    const registration = registerIpcHandlers(windowManager);
    const list = ipcHandlers.get(ELECTRON_CHANNELS.providersList)!;
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const requestId = '930d83f6-a454-4a54-9d7c-0535ab682112';
    const remote = (data: unknown) => ({ source: 'remote', data });
    const [first, second] = ['a', 'b'].map((id) => ({ id, name: id, parentId: null }));
    hackmdServiceMock.listNotes.mockResolvedValueOnce(remote(['mine']));
    hackmdServiceMock.listTeamNotes.mockResolvedValueOnce(remote(['the team’s']));
    for (const read of [hackmdServiceMock.listFolders, hackmdServiceMock.listTeamFolders]) read.mockResolvedValueOnce(remote([first, second]));
    hackmdServiceMock.getFolderOrder.mockResolvedValueOnce(remote({ root: ['b'] }));
    hackmdServiceMock.getTeamFolderOrder.mockResolvedValueOnce(remote({}));

    expect(await list({ sender }, 'hackmd', 'listNotes', null, undefined)).toEqual(remote(['mine']));
    expect(await list({ sender }, 'hackmd', 'listNotes', 'team-a', undefined)).toEqual(remote(['the team’s']));
    expect(await list({ sender }, 'hackmd', 'listFolders', null, undefined)).toEqual(remote([second, first]));
    expect(await list({ sender }, 'hackmd', 'listFolders', 'team-a', undefined)).toEqual(remote([first, second]));
    expect([hackmdServiceMock.listTeamNotes, hackmdServiceMock.listTeamFolders, hackmdServiceMock.getTeamFolderOrder].map((read) => read.mock.calls[0][0]))
      .toEqual(['team-a', 'team-a', 'team-a']);
    expect(await list({ sender }, 'vault', 'listNotes', 'vault-1', undefined)).toEqual(remote([]));
    expect(localVaultServiceMock.scanLocalVaultFolder).toHaveBeenCalledExactlyOnceWith('vault-1');

    const signals: AbortSignal[] = [];
    for (const read of [hackmdServiceMock.listFolders, hackmdServiceMock.getFolderOrder]) {
      read.mockImplementationOnce((signal: AbortSignal) => {
        signals.push(signal);
        return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }); });
      });
    }
    const pending = expect(list({ sender }, 'hackmd', 'listFolders', null, { requestId })).rejects.toMatchObject({ name: 'AbortError' });
    ipcHandlers.get(ELECTRON_CHANNELS.hackmdCancelRequest)!({ sender }, requestId);
    await pending;
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);

    for (const input of [['hackmd', 'deleteNote', null], ['hackmd', 'listNotes', 1], ['hackmd', 'listNotes', null, { requestId: 'invalid' }], ['ftp', 'listNotes', null]]) {
      expect(() => list({ sender }, ...input)).toThrow(/Invalid|No plugin that is on has notes at ftp/);
    }
    registration.dispose();
  });

  it('waits for startup to apply stored settings instead of reading them during registration', async () => {
    settingsMock.readStoredSettings.mockResolvedValue({
      offline: { keepHackmdNotes: true },
      agentBridge: { enabled: true },
    } as never);
    const registration = registerIpcHandlers(windowManager);
    await new Promise((resolve) => setImmediate(resolve));

    // Registration runs before settings recovery; a read here would fail on a damaged file and
    // leave agent access off for the session.
    expect(settingsMock.readStoredSettings).not.toHaveBeenCalled();
    expect(agentBridgeMock.setEnabled).not.toHaveBeenCalled();
    expect(noteIndexMock.setKeepHackmdNotes).not.toHaveBeenCalled();
    registration.dispose();
    settingsMock.readStoredSettings.mockReset();
  });

  it('starts the agent bridge from a stored setting that is on, follows changes and stops it on dispose', async () => {
    const registration = registerIpcHandlers(windowManager);
    registration.applyStoredSettings({
      offline: { keepHackmdNotes: true },
      agentBridge: { enabled: true },
    } as never);
    expect(agentBridgeMock.setEnabled).toHaveBeenCalledWith(true);
    expect(noteIndexMock.setKeepHackmdNotes).toHaveBeenCalledWith(true);
    const update = ipcHandlers.get(ELECTRON_CHANNELS.settingsUpdate);
    agentBridgeMock.setEnabled.mockClear();

    await update?.({}, { title: 'Renamed' });
    expect(agentBridgeMock.setEnabled).not.toHaveBeenCalled();
    await update?.({}, { agentBridge: { enabled: false } });
    expect(agentBridgeMock.setEnabled).toHaveBeenCalledWith(false);

    registration.dispose();
    expect(agentBridgeMock.dispose).toHaveBeenCalledOnce();
  });

  it('leaves the agent bridge off when the stored setting is off', () => {
    const registration = registerIpcHandlers(windowManager);
    registration.applyStoredSettings({
      offline: { keepHackmdNotes: false },
      agentBridge: { enabled: false },
    } as never);
    expect(noteIndexMock.setKeepHackmdNotes).toHaveBeenCalledWith(false);

    // Off still runs through the bridge, which clears a credentials file left by an earlier crash.
    expect(agentBridgeMock.setEnabled).toHaveBeenCalledWith(false);
    expect(agentBridgeMock.setEnabled).not.toHaveBeenCalledWith(true);
  });

  it('keeps cached HackMD notes across settings saves unless the token changes', async () => {
    registerIpcHandlers(windowManager);
    const update = ipcHandlers.get(ELECTRON_CHANNELS.settingsUpdate);
    vi.mocked(clearHackmdCache).mockClear();

    await update?.({}, { title: 'Renamed' });
    expect(clearHackmdCache).not.toHaveBeenCalled();

    await update?.({}, { offline: { keepHackmdNotes: false } });
    expect(noteIndexMock.setKeepHackmdNotes).toHaveBeenCalledWith(false);
    expect(clearHackmdCache).not.toHaveBeenCalled();

    await update?.({}, { hackmdApiToken: '' });
    expect(clearHackmdCache).toHaveBeenCalledOnce();
  });

  it('searches note text and clears the cache through the note index', async () => {
    registerIpcHandlers(windowManager);
    const input = { query: 'offline', scope: { type: 'hackmd', teamPath: null } };
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexSearch)?.({}, input);
    expect(noteIndexMock.search).toHaveBeenCalledWith(input);
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.noteIndexSearch)?.({}, { query: 'x'.repeat(201), scope: input.scope })).toThrow('Too big');

    vi.mocked(clearHackmdCache).mockClear();
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexClear)?.({});
    expect(clearHackmdCache).toHaveBeenCalledOnce();
  });

  it('resolves note links locally, and through HackMD only on request', async () => {
    registerIpcHandlers(windowManager);
    const link = { target: './b.md', kind: 'url', from: { source: 'local', vaultId: 'vault-1', noteId: 'a.md' } };
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexResolveLink)?.({}, link);
    expect(noteIndexMock.resolveLink).toHaveBeenCalledWith(link);
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.noteIndexResolveLink)?.({}, { ...link, kind: 'image' })).toThrow();

    const target = { source: 'hackmd', id: 'note-1', shortId: 'abc', permalink: null, userPath: 'me', teamPath: null };
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexBacklinks)?.({}, { target });
    expect(noteIndexMock.backlinks).toHaveBeenCalledWith({ target });

    await ipcHandlers.get(ELECTRON_CHANNELS.hackmdResolveNote)?.({}, ' @fixture/beta ');
    expect(hackmdServiceMock.resolveNote.mock.calls[0]?.[0]).toBe('@fixture/beta');
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.hackmdResolveNote)?.({}, '')).toThrow();
  });

  it('imports hackmd-cli token by validating then saving it', async () => {
    registerIpcHandlers(windowManager);

    const handler = ipcHandlers.get(ELECTRON_CHANNELS.settingsImportHackmdCliToken);
    const result = await handler?.({});

    expect(settingsMock.readHackmdCliAccessToken).toHaveBeenCalledOnce();
    expect(hackmdServiceMock.validateToken).toHaveBeenCalledWith('cli-token');
    expect(settingsMock.updateStoredSettings).toHaveBeenCalledWith({ hackmdApiToken: 'cli-token', hackmdAccountLabel: '@michael' });
    expect(result).toMatchObject({
      settings: {
        hasHackmdApiToken: true,
        onboarding: { hackmdTokenSetupDeferred: false },
      },
      user: {
        username: 'michael',
      },
    });
  });

  it('does not save hackmd-cli token when validation fails', async () => {
    hackmdServiceMock.validateToken.mockRejectedValueOnce(new Error('Invalid token'));
    registerIpcHandlers(windowManager);

    const handler = ipcHandlers.get(ELECTRON_CHANNELS.settingsImportHackmdCliToken);

    await expect(handler?.({})).rejects.toThrow('Invalid token');
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
  });

  it('validates and applies renderer menu shortcut policy changes', async () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appSetMenuShortcutsIgnored);

    await handler?.({}, true);
    expect(windowManager.setMenuShortcutsIgnored).toHaveBeenCalledWith(true);

    expect(() => handler?.({}, 'true')).toThrow(/Invalid app:set-menu-shortcuts-ignored payload/);
  });

  it('exposes quick capture shortcut status', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appGetQuickCaptureShortcutStatus);

    expect(handler?.({})).toEqual({
      shortcut: 'control+alt+h',
      registered: true,
    });
  });

  it('adds and removes the Linux applications menu entry', async () => {
    registerIpcHandlers(windowManager);
    const get = ipcHandlers.get(ELECTRON_CHANNELS.appGetDesktopEntryStatus);
    const set = ipcHandlers.get(ELECTRON_CHANNELS.appSetDesktopEntryInstalled);

    await expect(get?.({})).resolves.toBe('missing');
    await expect(set?.({}, true)).resolves.toBe('installed');
    await expect(set?.({}, false)).resolves.toBe('missing');
    expect(() => set?.({}, 'yes')).toThrow(/Invalid app:set-desktop-entry-installed payload/);
  });

  it('says whether a tray can bring HackDesk back', async () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appGetTrayAvailable);

    await expect(handler?.({})).resolves.toBe(false);
  });

  it('reads and changes whether HackDesk opens at login', async () => {
    registerIpcHandlers(windowManager);
    const get = ipcHandlers.get(ELECTRON_CHANNELS.appGetLoginItem);
    const set = ipcHandlers.get(ELECTRON_CHANNELS.appSetLoginItem);

    await expect(get?.({})).resolves.toMatchObject({ openAtLogin: false });
    await expect(set?.({}, true)).resolves.toMatchObject({ openAtLogin: true });
    expect(() => set?.({}, 'yes')).toThrow(/Invalid app:set-login-item payload/);
  });

  it('exposes the requesting window presentation state', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appGetWindowPresentationState);

    expect(handler?.({ sender: 'sender' })).toEqual({ fullScreen: true, maximized: false });
    expect(windowManager.getWindowPresentationStateForSender).toHaveBeenCalledWith('sender');
  });

  it('runs a validated window control on the requesting window', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appWindowControl);

    handler?.({ sender: 'sender' }, 'toggle-maximize');
    expect(windowManager.controlWindowForSender).toHaveBeenCalledWith('sender', 'toggle-maximize');
    expect(() => handler?.({ sender: 'sender' }, 'fullscreen')).toThrow();
    expect(windowManager.controlWindowForSender).toHaveBeenCalledOnce();
  });

  it('opens the requesting window\'s menu and rejects an invalid position', async () => {
    const window = { id: 'window' } as never;
    windowManager.getMainWindowForWebContents.mockReturnValue(window);
    vi.mocked(getWindowMenuBar).mockReturnValueOnce(['File', 'Edit']);
    vi.mocked(popupWindowMenu).mockResolvedValueOnce(true);
    registerIpcHandlers(windowManager);

    expect(ipcHandlers.get(ELECTRON_CHANNELS.appGetMenuBar)?.({ sender: 'sender' })).toEqual(['File', 'Edit']);
    const popup = ipcHandlers.get(ELECTRON_CHANNELS.appPopupMenu);
    await expect(popup?.({ sender: 'sender' }, { section: 1, x: 40, y: 32 })).resolves.toBe(true);
    expect(popupWindowMenu).toHaveBeenCalledWith(window, { section: 1, x: 40, y: 32 });
    expect(() => popup?.({ sender: 'sender' }, { section: 1, x: -4, y: 32 })).toThrow();
    windowManager.getMainWindowForWebContents.mockReturnValue(null);
  });

  it('opens a new window with a validated workspace', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appNewWindow);

    handler?.({}, { workspace: { type: 'team', label: 'Atlas', teamPath: 'atlas' } });

    expect(windowManager.newMainWindow).toHaveBeenCalledWith({
      workspace: { type: 'team', label: 'Atlas', teamPath: 'atlas' },
    });
  });

  it('rejects a new window whose team workspace names no team', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appNewWindow);

    expect(() => handler?.({}, { workspace: { type: 'team', label: 'Atlas' } })).toThrow('must name its team');
    expect(windowManager.newMainWindow).not.toHaveBeenCalled();
  });

  it('waits for the native clipboard write to finish', async () => {
    let finishWrite!: () => void;
    clipboardMock.writeText.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishWrite = resolve;
    }));
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appWriteClipboardText);

    const result = handler?.({}, 'Copied text');
    let settled = false;
    const completion = Promise.resolve(result).then(() => {
      settled = true;
    });
    await Promise.resolve();

    expect(clipboardMock.writeText).toHaveBeenCalledWith('Copied text');
    expect(settled).toBe(false);

    finishWrite();
    await completion;
    expect(settled).toBe(true);
  });

  const IMAGE = { fileName: 'a.png', mimeType: 'image/png', bytes: new ArrayBuffer(4) };
  /** As a window asks a provider. */
  const callProvider = async (...args: unknown[]) => ipcHandlers.get(ELECTRON_CHANNELS.providersCall)?.({}, ...args);
  const openFolder = (id = 'vault-1') => callProvider('vault', 'list', id);
  const vaultLists = toVaultLists(localVaultSnapshot);

  it('applies a local workspace edit without reading a folder', async () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultWorkspace);

    const result = await handler?.({}, { type: 'create', name: 'Work', vaultIds: ['vault-a'] });

    expect(settingsMock.updateStoredSettings).toHaveBeenCalledWith({
      localWorkspace: { type: 'create', name: 'Work', vaultIds: ['vault-a'] },
    });
    expect(result).toBe(await settingsMock.updateStoredSettings.mock.results[0].value);
    expect(localVaultServiceMock.scanLocalVault).not.toHaveBeenCalled();
  });

  it('rejects a local workspace edit that names no valid action', async () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultWorkspace);

    await expect(handler?.({}, { type: 'explode' })).rejects.toThrow();
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
  });

  it('watches and indexes a folder once a window reads it', async () => {
    const close = vi.fn();
    localVaultServiceMock.watchLocalVault.mockReturnValue({ close, pause: vi.fn(), resume: vi.fn() });
    const registration = registerIpcHandlers(windowManager);

    expect(await openFolder('vault-b')).toEqual(vaultLists);
    await openFolder('vault-b');

    expect(localVaultServiceMock.scanLocalVaultFolder.mock.calls).toEqual([['vault-b'], ['vault-b']]);
    expect(localVaultServiceMock.watchLocalVault).toHaveBeenCalledOnce();
    expect(noteIndexMock.indexVault).toHaveBeenLastCalledWith(localVaultSnapshot);
    // Which folder is open is for the settings to say.
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
    // Reading a folder is no change to tell of.
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();

    registration.dispose();
    expect(close).toHaveBeenCalledOnce();
  });

  it('says when a folder cannot be read', async () => {
    localVaultServiceMock.scanLocalVaultFolder.mockRejectedValueOnce(new Error('That local folder is no longer available.'));
    registerIpcHandlers(windowManager);
    await expect(openFolder('vault-gone')).rejects.toThrow('no longer available');
    expect(localVaultServiceMock.watchLocalVault).not.toHaveBeenCalled();
    await expect(openFolder('')).rejects.toThrow('Invalid');
    await expect(callProvider('vault', 'list', null)).rejects.toThrow();
  });

  it('tells every window what another program changed', async () => {
    let onChange: ((snapshot: typeof localVaultSnapshot) => void) | undefined;
    localVaultServiceMock.watchLocalVault.mockImplementation((_path, callback) => {
      onChange = callback;
      return { close: vi.fn(), pause: vi.fn(), resume: vi.fn() };
    });
    registerIpcHandlers(windowManager);

    await openFolder();
    onChange?.(localVaultSnapshot);

    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.providersDidChange, 'vault', vaultLists);
  });

  it('shows a folder or a note in Finder, and tells no one', async () => {
    registerIpcHandlers(windowManager);
    const note = { provider: 'vault', workspace: null, id: 'local-1' };
    await callProvider('vault', 'revealNote', note);
    await callProvider('vault', 'revealFolder', 'vault-1', 'local-folder:Projects');
    await callProvider('vault', 'revealFolder', 'vault-1', null);
    expect(localVaultServiceMock.revealLocalVaultNote).toHaveBeenCalledExactlyOnceWith('local-1', expect.any(Function));
    expect(localVaultServiceMock.revealLocalVaultFolder).toHaveBeenCalledExactlyOnceWith({ vaultId: 'vault-1', relativePath: 'Projects' }, expect.any(Function));
    expect(localVaultServiceMock.revealLocalVaultRoot).toHaveBeenCalledExactlyOnceWith('vault-1', expect.any(Function));
    await expect(callProvider('vault', 'revealFolder', 'vault-1', 'folder-of-another-kind')).rejects.toThrow();
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
  });

  it('chooses a vault from an in-app picker path after resolving it, with no native dialog', async () => {
    localVaultServiceMock.resolveLocalDirectory.mockResolvedValueOnce('/tmp/picked');
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultChoosePath);

    expect(await handler?.({}, { path: '/tmp/picked' })).toMatchObject({ canceled: false });
    // The page confirms the folder in its own dialog first.
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(localVaultServiceMock.resolveLocalDirectory).toHaveBeenCalledWith('/tmp/picked');
    expect(localVaultServiceMock.scanLocalVault).toHaveBeenCalledWith('/tmp/picked');
    expect(settingsMock.updateStoredSettings).toHaveBeenCalledWith({ localVaultPath: '/tmp/picked' });
    expect(localVaultServiceMock.watchLocalVault).toHaveBeenCalled();
  });

  it('measures a picked folder for the confirmation without scanning, writing or watching it', async () => {
    localVaultServiceMock.resolveLocalDirectory.mockResolvedValueOnce('/home/test');
    localVaultServiceMock.measureLocalVaultFolder.mockResolvedValueOnce({ notes: 900, entries: 20_000, exceedsLimit: true });
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultMeasure);

    expect(await handler?.({}, { path: '/home/test' })).toEqual({ path: '/home/test', name: 'test', notes: 900, exceedsLimit: true, limit: 20_000 });
    expect(localVaultServiceMock.scanLocalVault).not.toHaveBeenCalled();
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
    expect(localVaultServiceMock.watchLocalVault).not.toHaveBeenCalled();
  });

  it('rejects a picker path that is not a folder', async () => {
    localVaultServiceMock.resolveLocalDirectory.mockRejectedValueOnce(new Error('That path is not a folder.'));
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultChoosePath);

    await expect(handler?.({}, { path: '/tmp/note.md' })).rejects.toThrow('not a folder');
    expect(localVaultServiceMock.scanLocalVault).not.toHaveBeenCalled();
  });

  it('browses folders and creates one from the in-app picker', async () => {
    registerIpcHandlers(windowManager);

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultBrowse)?.({}, { path: '/tmp' });
    expect(localVaultServiceMock.browseLocalDirectories).toHaveBeenCalledWith('/tmp');

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultBrowse)?.({}, undefined);
    expect(localVaultServiceMock.browseLocalDirectories).toHaveBeenCalledWith(undefined);

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultCreateDirectory)?.({}, { parentPath: '/tmp', name: 'New' });
    expect(localVaultServiceMock.createLocalDirectory).toHaveBeenCalledWith('/tmp', 'New');

    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.localVaultCreateDirectory)?.({}, { parentPath: '/tmp', name: '' })).toThrow();
  });

  it.each<[string, unknown[], keyof typeof localVaultServiceMock, unknown[], unknown, unknown]>([
    ['createFolder', ['vault-1', { name: 'Design', parent: 'local-folder:Projects' }],
      'createLocalFolder', [{ name: 'Design', vaultId: 'vault-1', parentPath: 'Projects' }], localVaultFolderMutationResult, localVaultFolderMutationResult.folder],
    ['updateFolder', ['vault-1', 'local-folder:Projects/Old', { name: 'Design' }],
      'renameLocalFolder', [{ relativePath: 'Projects/Old', vaultId: 'vault-1', name: 'Design' }], localVaultFolderMutationResult, localVaultFolderMutationResult.folder],
    ['moveFolder', ['vault-1', 'local-folder:Old ', { from: null, to: 'local-folder:Projects' }],
      'moveLocalFolder', [{ relativePath: 'Old ', vaultId: 'vault-1', parentPath: 'Projects' }], localVaultSnapshot, undefined],
    ['deleteFolder', ['vault-1', 'local-folder:Old'],
      'trashLocalFolder', [{ relativePath: 'Old', vaultId: 'vault-1' }, expect.any(Function)], localVaultSnapshot, undefined],
    ['moveNote', [{ provider: 'vault', workspace: null, id: 'local-1' }, null],
      'moveLocalNote', [{ noteId: 'local-1', parentPath: null }], localVaultMutationResult, { kind: 'vault', document: toDocumentSummary(localVaultMutationResult.document, toVaultLists(localVaultSnapshot)) }],
    ['deleteNote', [{ provider: 'vault', workspace: null, id: 'local-1' }],
      'trashLocalNote', [{ noteId: 'local-1' }, expect.any(Function)], localVaultSnapshot, undefined],
    ['addImage', [{ provider: 'vault', workspace: null, id: 'local-1' }, IMAGE],
      'importLocalVaultAttachment', [{ noteId: 'local-1', ...IMAGE }], { attachment: { link: 'attachments/a.png', relativePath: 'A/attachments/a.png' }, snapshot: localVaultSnapshot }, { link: 'attachments/a.png' }],
  ])('makes %s in the Local Vault, and tells every window', async (method, args, name, sent, answer, expected) => {
    (localVaultServiceMock[name] as Mock).mockResolvedValueOnce(answer);
    registerIpcHandlers(windowManager);
    expect(await callProvider('vault', method, ...args)).toEqual(expected);
    expect(localVaultServiceMock[name]).toHaveBeenCalledExactlyOnceWith(...sent);
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.providersDidChange, 'vault', vaultLists);
  });

  it('tells every window that a plugin’s notes may have changed, also when that failed', async () => {
    const box = { read: vi.fn(async () => ({ title: 'A', content: '' })), deleteNote: vi.fn(async () => undefined) };
    const providers = [{ scheme: 'box', title: 'Box', features: null }];
    const listRunning = vi.fn(async () => []);
    registerIpcHandlers(windowManager, {
      plugins: { listRunning } as never,
      pluginHost: { getProvider: (scheme: string) => (scheme === 'box' ? box : undefined), listProviders: () => providers, listenersOf: () => [] } as never,
    });
    const note = { provider: 'box', workspace: null, id: 'a' };
    await callProvider('box', 'read', note);
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
    await callProvider('box', 'deleteNote', note);
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.providersDidChange, 'box');
    box.deleteNote.mockRejectedValue(new Error('No answer.'));
    await expect(callProvider('box', 'deleteNote', note)).rejects.toThrow('No answer.');
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledTimes(2);

    expect(await ipcHandlers.get(ELECTRON_CHANNELS.providersListPlugins)?.({})).toBe(providers);
    expect(listRunning).toHaveBeenCalledOnce();
  });

  it('asks a provider only for what a window can ask', async () => {
    registerIpcHandlers(windowManager);
    for (const wrong of [
      ['hackmd', 'history'],
      ['hackmd', 'read', { id: '1' }],
      ['hackmd', 'write', { provider: 'hackmd', workspace: null, id: '1' }, { content: 42 }],
      ['hackmd', 'create', null, { title: 'Draft' }],
      ['hackmd', 'deleteNote', { id: '1' }],
      ['vault', 'addImage', { provider: 'vault', workspace: null, id: '1' }, { ...IMAGE, bytes: [1, 2, 3] }],
      ['hackmd', 'createFolder', null, { name: ' ', parent: null }],
      ['hackmd', 'createFolder', null, { name: 'Work', parent: null, color: 'red' }],
      ['hackmd', 'updateFolder', null, 'folder-1', { name: 'Work', parentFolderId: null }],
      ['hackmd', 'moveFolder', null, 'folder-1', { from: null, to: null, siblings: [42] }],
      ['hackmd', 'deleteFolder', null],
    ]) await expect(callProvider(...wrong), JSON.stringify(wrong)).rejects.toThrow(/Invalid providers:call payload/);
    await expect(callProvider('example', 'deleteFolder', null, 'folder-1')).rejects.toThrow('No plugin that is on has notes at example://.');
  });

  it('pauses the watcher during a local vault mutation without rebuilding it', async () => {
    const close = vi.fn();
    const pause = vi.fn();
    const resume = vi.fn();
    localVaultServiceMock.watchLocalVault.mockReturnValue({ close, pause, resume });
    registerIpcHandlers(windowManager);
    await openFolder();

    const result = await callProvider('vault', 'create', { workspace: 'vault-1', folder: null }, { title: 'Draft', content: 'Body' });

    expect(pause).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(localVaultServiceMock.createLocalNote).toHaveBeenCalledOnce();
    expect(localVaultServiceMock.watchLocalVault).toHaveBeenCalledOnce();
    // What it now holds goes to every window.
    expect(result).toMatchObject({ saved: { kind: 'vault', document: { id: localVaultMutationResult.document.id } } });
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.providersDidChange, 'vault', vaultLists);
  });

  it('does not restore a disconnected vault after an in-flight mutation finishes', async () => {
    const close = vi.fn();
    const pause = vi.fn();
    const resume = vi.fn();
    localVaultServiceMock.watchLocalVault.mockReturnValue({ close, pause, resume });
    let finishMutation!: (result: typeof localVaultMutationResult) => void;
    localVaultServiceMock.createLocalNote.mockImplementationOnce(() => new Promise((resolve) => {
      finishMutation = resolve;
    }));
    // Disconnecting removes the open folder, the one the watcher reads.
    settingsMock.readStoredSettings.mockResolvedValue({
      localVault: { vaults: [{ id: 'vault-1', path: '/tmp/local-vault' }], activeVaultId: 'vault-1', workspaces: [], activeWorkspaceId: null },
    } as never);
    settingsMock.updateStoredSettings.mockResolvedValueOnce({
      localVault: { vaults: [], activeVaultId: null, workspaces: [], activeWorkspaceId: null },
    } as never);
    localVaultServiceMock.readLocalVaultIdentity.mockResolvedValueOnce({ rootPath: '/tmp/local-vault', vaultId: 'vault-1' });
    registerIpcHandlers(windowManager);
    await openFolder();

    const mutation = callProvider('vault', 'create', { workspace: 'vault-1', folder: null }, { title: 'Draft', content: 'Body' });
    const mutationRejection = expect(mutation).rejects.toThrow('active local vault changed');
    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultDisconnect)?.({});
    finishMutation(localVaultMutationResult);
    await mutationRejection;

    expect(close).toHaveBeenCalledOnce();
    expect(localVaultServiceMock.watchLocalVault).toHaveBeenCalledOnce();
  });

  it("forgets only the open folder, so another window's folder keeps its watcher and index", async () => {
    const vaults = { vaults: [{ id: 'vault-a', path: '/a' }, { id: 'vault-b', path: '/b' }], activeVaultId: 'vault-a', workspaces: [], activeWorkspaceId: null };
    settingsMock.readStoredSettings.mockResolvedValue({ localVault: vaults } as never);
    settingsMock.updateStoredSettings.mockResolvedValueOnce({
      localVault: { ...vaults, vaults: [vaults.vaults[1]], activeVaultId: 'vault-b' },
    } as never);
    localVaultServiceMock.readLocalVaultIdentity.mockResolvedValueOnce({ rootPath: '/real/a', vaultId: 'manifest-a' });
    const closeA = vi.fn();
    const closeB = vi.fn();
    localVaultServiceMock.scanLocalVaultFolder
      .mockResolvedValueOnce({ ...localVaultSnapshot, rootPath: '/real/a' })
      .mockResolvedValueOnce({ ...localVaultSnapshot, rootPath: '/real/b' });
    localVaultServiceMock.watchLocalVault
      .mockReturnValueOnce({ close: closeA, pause: vi.fn(), resume: vi.fn() })
      .mockReturnValueOnce({ close: closeB, pause: vi.fn(), resume: vi.fn() });
    registerIpcHandlers(windowManager);
    // Two windows: one reads A, the other B.
    await openFolder('vault-a');
    await openFolder('vault-b');

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultForget)?.({}, { vaultId: 'vault-a' });

    expect(closeA).toHaveBeenCalledOnce();
    expect(noteIndexMock.forgetVault).toHaveBeenCalledWith('manifest-a');
    expect(closeB).not.toHaveBeenCalled();
    expect(noteIndexMock.forgetVaults).not.toHaveBeenCalled();
  });

  it('stops watching and searching a folder that was not open when it is forgotten', async () => {
    const vaults = { vaults: [{ id: 'vault-a', path: '/a' }, { id: 'vault-b', path: '/b' }], activeVaultId: 'vault-a', workspaces: [], activeWorkspaceId: null };
    settingsMock.readStoredSettings.mockResolvedValue({ localVault: vaults } as never);
    settingsMock.updateStoredSettings.mockResolvedValueOnce({
      localVault: { ...vaults, vaults: [vaults.vaults[0]] },
    } as never);
    localVaultServiceMock.readLocalVaultIdentity.mockResolvedValueOnce({ rootPath: '/real/b', vaultId: 'manifest-b' });
    const closeB = vi.fn();
    localVaultServiceMock.scanLocalVaultFolder.mockResolvedValueOnce({ ...localVaultSnapshot, rootPath: '/real/b' });
    localVaultServiceMock.watchLocalVault.mockReturnValueOnce({ close: closeB, pause: vi.fn(), resume: vi.fn() });
    registerIpcHandlers(windowManager);
    await openFolder('vault-b');

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultForget)?.({}, { vaultId: 'vault-b' });

    expect(localVaultServiceMock.readLocalVaultIdentity).toHaveBeenCalledWith('/b');
    expect(noteIndexMock.forgetVault).toHaveBeenCalledWith('manifest-b');
    expect(closeB).toHaveBeenCalledOnce();
    // The open folder keeps its index.
    expect(noteIndexMock.forgetVaults).not.toHaveBeenCalled();
  });

  it('validates conditional note reads and restores before calling HackMD', () => {
    registerIpcHandlers(windowManager);

    ipcHandlers.get(ELECTRON_CHANNELS.hackmdGetNoteIfChanged)?.({}, 'note-1', null, 'W/"1"');
    ipcHandlers.get(ELECTRON_CHANNELS.hackmdRestoreNote)?.({}, 'note-1');

    expect(hackmdServiceMock.getNoteIfChanged).toHaveBeenCalledWith('note-1', null, 'W/"1"');
    expect(hackmdServiceMock.restoreNote).toHaveBeenCalledWith('note-1');
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.hackmdGetNoteIfChanged)?.({}, 'note-1', null, '')).toThrow();
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.hackmdRestoreNote)?.({}, '')).toThrow();
  });

  it('lists the trash and bounds a batch restore before calling HackMD', () => {
    hackmdServiceMock.restoreNotes.mockResolvedValueOnce({});
    registerIpcHandlers(windowManager);
    const list = ipcHandlers.get(ELECTRON_CHANNELS.hackmdListTrash);
    const restore = ipcHandlers.get(ELECTRON_CHANNELS.hackmdRestoreNotes);

    list?.({}, null);
    restore?.({}, [' note-1 ', 'note-2']);

    expect(hackmdServiceMock.listTrash).toHaveBeenCalledWith(null);
    list?.({}, 'team/path');
    expect(hackmdServiceMock.listTrash).toHaveBeenCalledWith('team/path');
    expect(() => list?.({}, '')).toThrow();
    expect(hackmdServiceMock.restoreNotes).toHaveBeenCalledWith(['note-1', 'note-2']);
    expect(() => restore?.({}, [])).toThrow();
    expect(() => restore?.({}, ['note-1', ''])).toThrow();
    expect(() => restore?.({}, [1])).toThrow();
    expect(() => restore?.({}, 'note-1')).toThrow();
    expect(() => restore?.({}, Array.from({ length: 101 }, (_, index) => `note-${index}`))).toThrow();
    expect(() => list?.({}, null, { requestId: 'invalid' })).toThrow(/Invalid/);
  });

  it.each<[keyof typeof ELECTRON_CHANNELS, unknown[], object, unknown?]>([
    ['hackmdCreateNote', [{ title: 'New' }], { workspace: null, note: { id: 'note-1' } }, { id: 'note-1' }],
    ['hackmdCreateTeamNote', ['team-a', { title: 'New' }], { workspace: 'team-a', note: { id: 'note-1' } }, { id: 'note-1' }],
    ['hackmdUpdateNote', ['note-1', { title: 'New' }], { workspace: null, note: { id: 'note-1' } }, { id: 'note-1' }],
    ['hackmdUpdateTeamNote', ['team-a', 'note-1', { title: 'New' }], { workspace: 'team-a', note: { id: 'note-1' } }, { id: 'note-1' }],
    ['hackmdRestoreNote', ['note-1'], { workspace: null, lists: ['notes', 'trash'], noteIds: ['note-1'] }],
    ['hackmdRestoreNotes', [['note-1', 'note-2'], 'team-a'], { workspace: 'team-a', lists: ['notes', 'trash'], noteIds: ['note-2'] },
      { 'note-1': { status: 'failure', reason: 'NOT_FOUND' }, 'note-2': { status: 'success' } }],
  ])('tells every window of %s once HackMD has it', async (channel, args, change, answer) => {
    const name = channel.replace(/^hackmd(.)/, (_match, first: string) => first.toLowerCase());
    expect((await expectNotice(name, answer, () => ipcHandlers.get(ELECTRON_CHANNELS[channel])?.({}, ...args), change)).result).toEqual(answer);
  });

  /** Every window hears of `change` once the HackMD call `name` gives `answer`, and not before. */
  async function expectNotice(name: string, answer: unknown, ask: () => unknown, change: object) {
    const hackmdService = await import('./hackmd-service') as unknown as Record<string, Mock>;
    const pending = Promise.withResolvers<unknown>();
    hackmdService[name].mockReturnValueOnce(pending.promise);
    registerIpcHandlers(windowManager);

    const request = ask();
    await vi.waitFor(() => expect(hackmdService[name]).toHaveBeenCalled());
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
    pending.resolve(answer);
    const result = await request;
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.hackmdDidChange, change);
    return { result, sent: hackmdService[name].mock.lastCall };
  }

  const made = { id: 'folder-1' };
  it.each<[string, unknown[], string, unknown[], object, unknown, unknown?]>([
    ['createFolder', [{ name: 'Work', icon: '1F4C1', parent: 'top' }], 'create*Folder', [{ name: 'Work', icon: '1F4C1', parentFolderId: 'top' }], { lists: ['folders'] }, made, made],
    ['updateFolder', ['folder-1', { name: 'Work', color: null }], 'update*Folder', ['folder-1', { name: 'Work', color: null }], { lists: ['folders'] }, made, made],
    ['moveFolder', ['folder-1', { from: null, to: 'top' }], 'update*Folder', ['folder-1', { parentFolderId: 'top' }], { lists: ['folders'] }, made],
    // The notes in the folder move out of it.
    ['deleteFolder', ['folder-1'], 'delete*Folder', ['folder-1'], { lists: ['notes', 'folders'] }, undefined],
  ])('tells every window of a HackMD %s once it is made', async (method, args, name, sent, change, answer, expected) => {
    for (const workspace of [null, 'team-a']) {
      vi.mocked(windowManager.sendToAllMainWindows).mockClear();
      const notice = await expectNotice(name.replace('*', workspace ? 'Team' : ''), answer, () => callProvider('hackmd', method, workspace, ...args), { workspace, ...change });
      expect(notice).toEqual({ result: expected, sent: workspace ? [workspace, ...sent] : sent });
    }
  });

  it.each<[string, unknown[], string, unknown[], object, unknown, unknown?]>([
    ['moveNote', ['top'], 'update*Note', [{ parentFolderId: 'top' }], { note: { id: 'note-1' } }, { id: 'note-1' }, { kind: 'hackmd', document: { id: 'note-1' } }],
    ['deleteNote', [], 'delete*Note', [], { lists: ['notes', 'trash'], noteIds: ['note-1'] }, undefined],
  ])('tells every window of a HackMD %s once it is made', async (method, args, name, sent, change, answer, expected) => {
    for (const workspace of [null, 'team-a']) {
      vi.mocked(windowManager.sendToAllMainWindows).mockClear();
      const notice = await expectNotice(name.replace('*', workspace ? 'Team' : ''), answer, () => callProvider('hackmd', method, { provider: 'hackmd', workspace: workspace, id: 'note-1' }, ...args), { workspace, ...change });
      expect(notice).toEqual({ result: expected, sent: [...(workspace ? [workspace] : []), 'note-1', ...sent] });
    }
  });

  it('tells no window of a change HackMD did not make', async () => {
    hackmdServiceMock.restoreNotes.mockResolvedValueOnce({ 'note-1': { status: 'failure', reason: 'NOT_FOUND' } });
    const { deleteFolder } = await import('./hackmd-service');
    vi.mocked(deleteFolder).mockRejectedValueOnce(new Error('Unable to reach HackMD.'));
    registerIpcHandlers(windowManager);

    await expect(callProvider('hackmd', 'deleteFolder', null, 'folder-1')).rejects.toThrow('Unable to reach HackMD.');
    await ipcHandlers.get(ELECTRON_CHANNELS.hackmdRestoreNotes)?.({}, ['note-1'], null);
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
  });

  it('validates comment reads and resolutions before calling HackMD', () => {
    registerIpcHandlers(windowManager);
    const list = ipcHandlers.get(ELECTRON_CHANNELS.hackmdListNoteComments);
    const resolve = ipcHandlers.get(ELECTRON_CHANNELS.hackmdSetNoteCommentResolved);
    const commentId = '930d83f6-a454-4a54-9d7c-0535ab682112';

    list?.({}, 'note-1', { page: 2 });
    resolve?.({}, 'note-1', commentId, true);

    expect(hackmdServiceMock.listNoteComments).toHaveBeenCalledWith('note-1', { page: 2 });
    expect(hackmdServiceMock.setNoteCommentResolved).toHaveBeenCalledWith('note-1', commentId, true);
    expect(() => list?.({}, 'note-1', { page: 0 })).toThrow();
    expect(() => list?.({}, 'note-1', { limit: 5 })).toThrow();
    expect(() => resolve?.({}, 'note-1', 'c-1/../x', true)).toThrow();
    expect(() => resolve?.({}, 'note-1', commentId, 'yes')).toThrow();
    expect(() => resolve?.({}, '', commentId, false)).toThrow();
  });

  it('validates version history reads before calling HackMD', () => {
    registerIpcHandlers(windowManager);
    const list = ipcHandlers.get(ELECTRON_CHANNELS.hackmdListNoteVersions);
    const read = ipcHandlers.get(ELECTRON_CHANNELS.hackmdGetNoteVersion);
    const compare = ipcHandlers.get(ELECTRON_CHANNELS.hackmdCompareNoteVersions);

    list?.({}, 'note-1', { namedOnly: true, page: 2, limit: 20 });
    read?.({}, 'note-1', 'v-1');
    compare?.({}, 'note-1', 'version:v-1', 'note_content');

    expect(hackmdServiceMock.listNoteVersions).toHaveBeenCalledWith('note-1', { namedOnly: true, page: 2, limit: 20 });
    expect(hackmdServiceMock.getNoteVersion).toHaveBeenCalledWith('note-1', 'v-1');
    expect(hackmdServiceMock.compareNoteVersions).toHaveBeenCalledWith('note-1', 'version:v-1', 'note_content');
    expect(() => list?.({}, 'note-1', { page: 0 })).toThrow();
    expect(() => list?.({}, 'note-1', { limit: 500 })).toThrow();
    expect(() => list?.({}, 'note-1', { sort: 'asc' })).toThrow();
    expect(() => compare?.({}, 'note-1', 'version:v-1&target=x', 'note_content')).toThrow();
    expect(() => compare?.({}, 'note-1', 'HEAD', 'note_content')).toThrow();
    expect(() => read?.({}, 'note-1', '')).toThrow();
  });

  it('trims and bounds a new version name before calling HackMD', () => {
    registerIpcHandlers(windowManager);
    const create = ipcHandlers.get(ELECTRON_CHANNELS.hackmdCreateNoteVersion);

    create?.({}, 'note-1', { name: '  Before launch  ', description: ' Ready ' });

    expect(hackmdServiceMock.createNoteVersion).toHaveBeenCalledWith('note-1', { name: 'Before launch', description: 'Ready' });
    expect(() => create?.({}, 'note-1', { name: '   ' })).toThrow();
    expect(() => create?.({}, 'note-1', { name: 'x'.repeat(81) })).toThrow();
    expect(() => create?.({}, 'note-1', { name: 'ok', description: 'x'.repeat(501) })).toThrow();
    expect(() => create?.({}, 'note-1', { name: 'ok', base: 'HEAD' })).toThrow();
  });

  it('accepts a version base when naming, and bounds a version edit', () => {
    registerIpcHandlers(windowManager);
    const create = ipcHandlers.get(ELECTRON_CHANNELS.hackmdCreateNoteVersion);
    const update = ipcHandlers.get(ELECTRON_CHANNELS.hackmdUpdateNoteVersion);

    create?.({}, 'note-1', { name: 'Draft A', base: 'version:v-1' });
    update?.({}, 'note-1', 'v-2', { name: ' Launch v2 ', description: '' });

    expect(hackmdServiceMock.createNoteVersion).toHaveBeenCalledWith('note-1', { name: 'Draft A', base: 'version:v-1' });
    expect(hackmdServiceMock.updateNoteVersion).toHaveBeenCalledWith('note-1', 'v-2', { name: 'Launch v2', description: '' });
    expect(() => create?.({}, 'note-1', { name: 'x', base: 'version:v-1&x' })).toThrow();
    expect(() => update?.({}, 'note-1', 'v/2', { name: 'x', description: '' })).toThrow();
    expect(() => update?.({}, 'note-1', 'v-2', { name: '  ', description: '' })).toThrow();
    expect(() => update?.({}, 'note-1', 'v-2', { name: 'x', description: 'x'.repeat(501) })).toThrow();
    expect(() => update?.({}, 'note-1', 'v-2', { name: 'x' })).toThrow();
  });

  it('validates and forwards quick capture submissions', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appSubmitQuickCapture);

    handler?.({}, '  # Capture  ');

    expect(windowManager.submitQuickCapture).toHaveBeenCalledWith('  # Capture  ');
    expect(() => handler?.({}, '   ')).toThrow(/Invalid app:submit-quick-capture payload/);
  });

  it('validates decks to present, and serves and closes the presentation', () => {
    registerIpcHandlers(windowManager);

    ipcHandlers.get(ELECTRON_CHANNELS.appOpenPresentation)?.({}, { title: 'Deck', content: '# One' });
    expect(windowManager.showPresentationWindow).toHaveBeenCalledWith({ title: 'Deck', content: '# One' });
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.appOpenPresentation)?.({}, { title: 'Deck' })).toThrow(/Invalid app:open-presentation payload/);
    expect(ipcHandlers.get(ELECTRON_CHANNELS.appGetPresentation)?.({})).toEqual({ title: 'Deck', content: '# One', fullScreen: false });
    ipcHandlers.get(ELECTRON_CHANNELS.appClosePresentation)?.({});
    expect(windowManager.closePresentationWindow).toHaveBeenCalledOnce();
    expect(ipcHandlers.get(ELECTRON_CHANNELS.appTogglePresentationFullScreen)?.({})).toBe(true);
    expect(windowManager.togglePresentationFullScreen).toHaveBeenCalledOnce();
  });

  it('hides the quick capture window from renderer requests', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appHideQuickCapture);

    handler?.({});

    expect(windowManager.hideQuickCaptureWindow).toHaveBeenCalledOnce();
  });

  it('reads and validates the Quick Hack pin', () => {
    registerIpcHandlers(windowManager);

    expect(ipcHandlers.get(ELECTRON_CHANNELS.appGetQuickCaptureState)?.({})).toEqual({ pinned: false, pinShortcut: 'mod+shift+p' });
    expect(ipcHandlers.get(ELECTRON_CHANNELS.appSetQuickCapturePinned)?.({}, true)).toEqual({ pinned: true, pinShortcut: 'mod+shift+p' });
    expect(windowManager.setQuickCapturePinned).toHaveBeenCalledWith(true);
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.appSetQuickCapturePinned)?.({}, 'yes')).toThrow(
      /Invalid app:set-quick-capture-pinned payload/,
    );
  });

  it('validates and forwards agent request acknowledgements', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appResolveAgentRequest);

    handler?.({}, { requestId: 'agent-request', type: 'agent:create-draft', accepted: true });

    expect(windowManager.resolveAgentRequest).toHaveBeenCalledWith({ requestId: 'agent-request', type: 'agent:create-draft', accepted: true });
    expect(() => handler?.({}, { requestId: 'agent-request', type: 'agent:create-draft' })).toThrow(/Invalid app:resolve-agent-request payload/);
  });

  it('reports agent access and installs, removes and resets it in the home folder', async () => {
    registerIpcHandlers(windowManager);
    agentBridgeMock.getPort.mockReturnValue(4100);

    await expect(ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeGetInfo)?.({})).resolves.toEqual({ running: true, skills: skillInstallMock.targets, command: commandInstallMock.command });
    expect(agentBridgeMock.settled).toHaveBeenCalled();
    await ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeInstallSkill)?.({});
    expect(skillInstallMock.installAgentSkills).toHaveBeenCalledWith('/home/test');
    await ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeRemoveSkill)?.({});
    expect(skillInstallMock.removeAgentSkills).toHaveBeenCalledWith('/home/test');
    await ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeResetAccess)?.({});
    expect(agentBridgeMock.restart).toHaveBeenCalledOnce();
    await ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeInstallCommand)?.({});
    expect(commandInstallMock.installCommand).toHaveBeenCalledWith(expect.objectContaining({ home: '/home/test', platform: process.platform }));
    await ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeRemoveCommand)?.({});
    expect(commandInstallMock.removeCommand).toHaveBeenCalledWith(expect.objectContaining({ home: '/home/test' }));
    agentBridgeMock.getPort.mockReturnValue(null);
  });

  it('records what the user decided on a proposal, validated', () => {
    registerIpcHandlers(windowManager);
    const { proposals } = createAgentBridgeMock.mock.calls.at(-1)![0] as { proposals: import('./agent-bridge/proposals').AgentProposals };
    proposals.add('p1');
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appReportAgentProposal);

    expect(() => handler?.({}, { proposalId: 'p1', status: 'pending' })).toThrow(/Invalid app:report-agent-proposal payload/);
    handler?.({}, { proposalId: 'p1', status: 'accepted' });

    expect(proposals.status('p1')).toBe('accepted');
  });

  it('asks the window for the agent bridge and passes on only what it answered', async () => {
    registerIpcHandlers(windowManager);
    const { editor } = createAgentBridgeMock.mock.calls.at(-1)![0] as { editor: import('./agent-bridge/router').AgentBridgeEditor };
    const snapshot = { workspace: null, tabs: [], activeTab: null };

    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:editor-snapshot', snapshot } });
    await expect(editor.snapshot()).resolves.toEqual({ status: 'answered', value: snapshot });
    expect(windowManager.requestForAgent).toHaveBeenLastCalledWith('agent:editor-snapshot', {});

    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:create-draft', accepted: false, error: 'No vault.' } });
    await expect(editor.createDraft('# Draft')).resolves.toEqual({ status: 'answered', value: { accepted: false, error: 'No vault.' } });
    expect(windowManager.requestForAgent).toHaveBeenLastCalledWith('agent:create-draft', { content: '# Draft' });

    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'no-window' });
    await expect(editor.createDraft('# Draft')).resolves.toEqual({ status: 'no-window' });

    const proposal = { proposalId: 'p1', tabId: 't1', baseContent: 'old', content: 'new' };
    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:propose-edit', shown: false, reason: 'busy', error: 'Busy.' } });
    await expect(editor.propose(proposal)).resolves.toEqual({ status: 'answered', value: { shown: false, reason: 'busy', error: 'Busy.' } });
    expect(windowManager.requestForAgent).toHaveBeenLastCalledWith('agent:propose-edit', proposal);
  });

  it('passes on what the user decides about plugins, validated', async () => {
    const plugins = {
      turnOn: vi.fn(async () => 'on'), reload: vi.fn(async () => 'reloaded'), data: { readAll: vi.fn(), set: vi.fn(async () => ({ value: 1 })) }, ensureFolder: vi.fn(async () => '/plugins'),
    } as unknown as UserPluginsService;
    registerIpcHandlers(windowManager, { plugins });
    const call = (channel: string, ...args: unknown[]) => ipcHandlers.get(channel)?.({}, ...args);

    await expect(call(ELECTRON_CHANNELS.pluginsTurnOn, 'acme.a', ['network'])).resolves.toBe('on');
    expect(plugins.turnOn).toHaveBeenCalledWith('acme.a', ['network']);
    await expect(call(ELECTRON_CHANNELS.pluginsReload, 'acme.a')).resolves.toBe('reloaded');
    expect(plugins.reload).toHaveBeenCalledWith('acme.a', undefined);
    expect(() => call(ELECTRON_CHANNELS.pluginsTurnOn, 'acme.a', ['everything'])).toThrow(/Invalid plugins:turn-on payload/);
    const update = { id: 'acme.a', kind: 'storage', key: 'done', value: 1 };
    await expect(call(ELECTRON_CHANNELS.pluginsSetData, update)).resolves.toEqual({ value: 1 });
    expect(plugins.data.set).toHaveBeenCalledWith(update);
    for (const wrong of [{ id: '../settings' }, { kind: 'secrets' }, { key: '' }]) {
      expect(() => call(ELECTRON_CHANNELS.pluginsSetData, { ...update, ...wrong })).toThrow(/Invalid plugins:set-data payload/);
    }
    expect(() => call(ELECTRON_CHANNELS.pluginsReload, '')).toThrow(/Invalid plugins:reload payload/);
  });

  it('shares unsaved text between the windows, validated', async () => {
    registerIpcHandlers(windowManager);
    const createSender = () => ({ on: vi.fn(), isDestroyed: () => false, send: vi.fn() });
    const [one, two] = [createSender(), createSender()];
    const send = (sender: typeof one, request: unknown) => ipcHandlers.get(ELECTRON_CHANNELS.unsavedNotesSend)?.({ sender }, request);
    send(one, { type: 'start', windowId: 'one' });
    send(two, { type: 'start', windowId: 'two' });
    const details = { title: '', baseTitle: 'Note', baseContent: '', baseRevision: 'abc' };
    send(one, { type: 'open', id: 'a', key: 'note', text: '', details });
    send(one, { type: 'edit', id: 'a', replicaId: 'r', version: 0, changes: [[0, 'One', 'two']], origin: 'editor' });
    expect(two.send.mock.calls.slice(1)).toEqual([
      [ELECTRON_CHANNELS.unsavedNotesChanged, { type: 'opened', note: { id: 'a', key: 'note', text: '', version: 0, details, windows: 1 } }],
      [ELECTRON_CHANNELS.unsavedNotesChanged, { type: 'edited', id: 'a', version: 1, changes: [[0, 'One', 'two']], origin: 'editor', replicaId: 'r' }],
    ]);
    // As earlier versions kept it.
    send(one, { type: 'open', id: 'b', key: 'older', text: '', details: { ...details, baseRevision: { contentHash: 'abc', mtimeMs: 1.5 } } });
    expect(two.send).toHaveBeenLastCalledWith(ELECTRON_CHANNELS.unsavedNotesChanged, expect.objectContaining({ note: expect.objectContaining({ key: 'older', details }) }));
    send(one, { type: 'discard', id: 'b', replicaId: 'r', version: 0 });
    for (const wrong of [{ type: 'other' }, { type: 'hold' }, { type: 'details', id: 'a', details: { text: 'x' } }]) {
      expect(() => send(one, wrong)).toThrow(/Invalid unsaved-notes:send payload/);
    }
    // The id names a file.
    expect(() => send(one, { type: 'open', id: '../a', key: 'other', text: '', details })).toThrow(/Invalid unsaved-notes:send payload/);
    send(one, { type: 'discard', id: 'a', replicaId: 'r', version: 1 });
    await expect(ipcHandlers.get(ELECTRON_CHANNELS.unsavedNotesFlush)?.({ sender: one })).resolves.toBe(true);

    const save = (request: unknown) => ipcHandlers.get(ELECTRON_CHANNELS.unsavedNotesSave)?.({ sender: one }, request);
    const target = { note: { provider: 'hackmd', workspace: null, id: '1' } };
    await expect(save({ key: '["personal","note:personal:gone"]', target })).resolves.toEqual({ status: 'saved', saved: null });
    for (const wrong of [{ target: { scheme: 'hackmd' } }, { target: { scheme: 'vault', folder: null } }, { target: { ...target, workspace: null } }, { target: { ...target, revision: 1 } }, { key: '' }, { own: { text: 'x' } }]) {
      expect(() => save({ key: 'gone', target, ...wrong })).toThrow(/Invalid unsaved-notes:save payload/);
    }
  });

  it('tells the windows that their text is saved before what the folder holds now', async () => {
    registerIpcHandlers(windowManager);
    const heard: string[] = [];
    const sender = { on: vi.fn(), isDestroyed: () => false, send: vi.fn((_channel: string, message: { type: string }) => heard.push(message.type)) };
    vi.mocked(windowManager.sendToAllMainWindows).mockImplementation((channel, scheme) => { heard.push(`${channel} ${scheme}`); });
    const send = (request: unknown) => ipcHandlers.get(ELECTRON_CHANNELS.unsavedNotesSend)?.({ sender }, request);
    send({ type: 'start', windowId: 'one' });
    send({ type: 'open', id: 'a', key: '["w","note"]', text: 'Body', details: { title: 'Draft', baseTitle: 'Draft', baseContent: '', baseRevision: 'old' } });
    localVaultServiceMock.writeLocalNote.mockResolvedValueOnce(localVaultMutationResult);
    heard.length = 0;
    await ipcHandlers.get(ELECTRON_CHANNELS.unsavedNotesSave)?.({ sender }, { key: '["w","note"]', target: { note: { provider: 'vault', workspace: null, id: 'note-1' } } });
    await vi.waitFor(() => expect(heard).toEqual(['saved', `${ELECTRON_CHANNELS.providersDidChange} vault`]));
  });

  it('validates and forwards quick capture submission acknowledgements', () => {
    registerIpcHandlers(windowManager);
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appResolveQuickCaptureSubmission);

    handler?.({}, { requestId: 'capture-request', accepted: true as const });

    expect(windowManager.resolveQuickCaptureSubmission).toHaveBeenCalledWith({
      requestId: 'capture-request',
      accepted: true,
    });
    expect(() => handler?.({}, { requestId: '', accepted: false, error: '' })).toThrow(
      /Invalid app:resolve-quick-capture-submission payload/,
    );
  });
});
