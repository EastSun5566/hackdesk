import { describe, expect, it, vi, beforeEach, type Mock } from 'vitest';
import { BUILT_IN_MANIFESTS, listBuiltInManifests } from '../../../src/core/built-in-manifests';
import { setPluginsWithActions } from '../../../src/lib/electron-actions';
import { defaultSettings } from '../../../src/lib/settings';
import type { WindowManager } from './window-manager';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dialog } from 'electron';

import type { WorkspaceProvider } from '../../../src/core/plugin-main-api-proposed';
import type { WorkspaceLists } from '../../../src/core/providers/note-provider';
import { toDocumentSummary } from '../../../src/core/providers/vault-lists';
import { ELECTRON_CHANNELS } from '../shared/channels';

const ipcHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
const clipboardMock = vi.hoisted(() => ({
  writeText: vi.fn(async (): Promise<void> => undefined),
}));
const settingsMock = vi.hoisted(() => ({
  readHackmdApiToken: vi.fn(async () => 'stored-token'),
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
const hackmdMock = vi.hoisted(() => ({
  clearCache: vi.fn(),
  setDurableFallback: vi.fn(),
  account: {
    getCurrentUser: vi.fn(),
    listTeams: vi.fn(),
    validateToken: vi.fn(async () => ({
      id: 'user-1',
      email: 'michael@example.com',
      name: 'Michael',
      username: 'michael',
      photo: null,
      upgraded: false,
      teams: [],
    })),
  },
  notes: {
    listNotes: vi.fn(),
    listHistory: vi.fn(),
    read: vi.fn(),
    readIfChanged: vi.fn(),
    resolveLink: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    listTrash: vi.fn(),
    restore: vi.fn(),
    listFolders: vi.fn(),
    createFolder: vi.fn(),
    updateFolder: vi.fn(),
    removeFolder: vi.fn(),
    readFolderOrder: vi.fn(),
    writeFolderOrder: vi.fn(),
    listVersions: vi.fn(),
    getVersion: vi.fn(),
    compareVersions: vi.fn(),
    createVersion: vi.fn(),
    updateVersion: vi.fn(),
    listComments: vi.fn(),
    setCommentResolved: vi.fn(),
    addImage: vi.fn(),
  } satisfies Record<keyof HackmdNotes, unknown>,
}));
const folderPickerMock = vi.hoisted(() => ({
  browseLocalDirectories: vi.fn(async () => ({ path: '/tmp', parent: '/', home: '/tmp', entries: [] })),
  createLocalDirectory: vi.fn(async () => ({ path: '/tmp/new' })),
  resolveLocalDirectory: vi.fn(async (path: string) => path),
}));

const getFileIconMock = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({
  shell: { trashItem: vi.fn() },
  app: {
    getName: vi.fn(() => 'HackDesk'),
    getVersion: vi.fn(() => '1.0.0'),
    getAppPath: vi.fn(() => '/app'),
    getFileIcon: getFileIconMock,
    getPath: vi.fn((name: string) => (name === 'userData' ? join(tmpdir(), 'hackdesk-ipc-handlers-test') : '/home/test')),
  },
  clipboard: clipboardMock,
  nativeImage: { createEmpty: () => ({ isEmpty: () => true }), createFromBitmap: () => 'a plain square' },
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
vi.mock('./folder-picker', () => folderPickerMock);
const noteIndexMock = vi.hoisted(() => ({
  hackmdFallback: null,
  setKeepHackmdNotes: vi.fn(),
  indexVault: vi.fn(async () => undefined),
  withoutKeeping: <T>(read: () => Promise<T>) => read(),
  forgetVaults: vi.fn(async () => undefined),
  forgetVault: vi.fn(async () => undefined),
  search: vi.fn(() => ({ matches: [], indexedCount: 0 })),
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
  getGlobalShortcutStatus: vi.fn(() => ({ shortcuts: {}, wayland: false })),
}));

import { registerIpcHandlers } from './ipc-handlers';
import { isRecording, recordMicrophone } from './microphone';
import { createHackmdProvider, type HackmdNotes } from '../../../plugins/hackdesk.hackmd/provider';
import { getWindowMenuBar, popupWindowMenu } from './app-menu';
import type { BuiltInPlugins } from './plugins/built-in-plugins';
import type { PluginHost } from './plugins/plugin-host';
import type { UserPluginsService } from './plugins/user-plugins';

const windowManager = {
  cancelClose: vi.fn(),
  cancelCloseForSender: vi.fn(),
  holdClose: vi.fn(),
  holdCloseForSender: vi.fn(),
  repeatCloseRequestForSender: vi.fn(),
  confirmClose: vi.fn(),
  confirmCloseForSender: vi.fn(),
  getMainWindow: vi.fn<WindowManager['getMainWindow']>(() => null),
  getMainWindows: vi.fn<WindowManager['getMainWindows']>(() => []),
  getMainWindowForWebContents: vi.fn<WindowManager['getMainWindowForWebContents']>(() => null),
  sendToAllMainWindows: vi.fn(),
  newMainWindow: vi.fn(),
  getTargetWindow: vi.fn(() => null),
  getWindowPresentationState: vi.fn(() => ({ fullScreen: true, maximized: false })),
  getWindowPresentationStateForSender: vi.fn(() => ({ fullScreen: true, maximized: false })),
  controlWindowForSender: vi.fn(),
  hidePopup: vi.fn(),
  isTrustedIpcSender: vi.fn(() => true),
  resolveDraftRequest: vi.fn(),
  requestForAgent: vi.fn(),
  resolveAgentRequest: vi.fn(),
  setMenuShortcutsIgnored: vi.fn(),
  setThemeSurface: vi.fn(),
  setWindowTranslucency: vi.fn(),
  createDraft: vi.fn(async () => ({ accepted: true as const })),
  showPopup: vi.fn(),
  getPopupPlugins: vi.fn((): Set<string> | null => null),
  getPopupState: vi.fn(() => ({ open: true, shortcuts: {} })),
  showPresentationWindow: vi.fn(),
  isMainWindowFocused: vi.fn(() => false),
  showAndFocusMainWindow: vi.fn(),
  getPresentationDeck: vi.fn(() => ({ title: 'Deck', content: '# One', fullScreen: false })),
  closePresentationWindow: vi.fn(),
  togglePresentationFullScreen: vi.fn(() => true),
};

const vaultLists: WorkspaceLists = { workspace: 'vault-1', notes: [], folders: [], skippedFiles: [] };
const vaultNote = {
  note: { id: 'note-1', title: 'Draft', path: 'Draft.md', folder: null, createdAtMillis: 1, updatedAtMillis: 1, revision: 'hash' },
  text: 'Body',
  lists: vaultLists,
};
/** The Local Vault, as its plugin gives it. */
const vault = {
  list: vi.fn<WorkspaceProvider['list']>(async () => vaultLists),
  openFolder: vi.fn<WorkspaceProvider['openFolder']>(async () => vaultLists),
  closeFolder: vi.fn<WorkspaceProvider['closeFolder']>(async () => null),
  measureFolder: vi.fn<WorkspaceProvider['measureFolder']>(),
  write: vi.fn<WorkspaceProvider['write']>(async () => vaultNote),
  moveNote: vi.fn<WorkspaceProvider['moveNote']>(async () => vaultNote),
  delete: vi.fn<WorkspaceProvider['delete']>(async () => ({ lists: vaultLists })),
  addImage: vi.fn<WorkspaceProvider['addImage']>(async () => ({ link: 'attachments/a.png', lists: vaultLists })),
  createFolder: vi.fn<WorkspaceProvider['createFolder']>(async () => ({ id: 'made', lists: vaultLists })),
  importFolder: vi.fn<WorkspaceProvider['importFolder']>(async () => ({ id: 'copied', lists: vaultLists })),
  updateFolder: vi.fn<WorkspaceProvider['updateFolder']>(async () => ({ id: 'renamed', lists: vaultLists })),
  moveFolder: vi.fn<WorkspaceProvider['moveFolder']>(async () => ({ id: 'local-folder:Projects/Old ', lists: vaultLists })),
  deleteFolder: vi.fn<WorkspaceProvider['deleteFolder']>(async () => ({ lists: vaultLists })),
  revealNote: vi.fn<WorkspaceProvider['revealNote']>(async () => undefined),
  revealFolder: vi.fn<WorkspaceProvider['revealFolder']>(async () => undefined),
  getFiles: vi.fn<NonNullable<WorkspaceProvider['getFiles']>>(async () => ['/vault/Projects', '/vault/One.md']),
  copyFiles: vi.fn<WorkspaceProvider['copyFiles']>(async () => undefined),
};
const onDidChange = vi.fn<BuiltInPlugins['onDidChange']>();
const onDidChangeNotes = vi.fn<BuiltInPlugins['onDidChangeNotes']>();
const notes = new Map([['hackmd', createHackmdProvider(hackmdMock.notes, (change) => onDidChangeNotes.mock.lastCall![0]('hackmd', change))]]);

const register = (options: Partial<Parameters<typeof registerIpcHandlers>[1]> = {}) => registerIpcHandlers(windowManager, {
  hackmd: hackmdMock,
  builtInPlugins: { vault: vault as Partial<WorkspaceProvider> as WorkspaceProvider, notes, onDidChange, onDidChangeNotes, runCommand: async () => null, receiveData: () => undefined, setOff: () => undefined },
  ...options,
});

describe('registerIpcHandlers', () => {
  beforeEach(() => {
    ipcHandlers.clear();
    vi.clearAllMocks();
  });

  it('rejects an untrusted sender before invoking a privileged handler', () => {
    windowManager.isTrustedIpcSender.mockReturnValueOnce(false);
    register();

    const handler = ipcHandlers.get(ELECTRON_CHANNELS.settingsGet);
    expect(() => handler?.({})).toThrow('Blocked untrusted IPC sender');
    expect(settingsMock.getSafeSettings).not.toHaveBeenCalled();
  });

  it('gives a window what the command it ran reports, and lets only that window cancel it', async () => {
    const runCommand = vi.fn<PluginHost['runCommand']>(async () => 'done');
    const plugins = { listRunning: async () => ({ plugins: [], off: [], safeMode: null }) } as Partial<UserPluginsService> as UserPluginsService;
    const registration = register({ plugins, pluginHost: { runCommand } as Partial<PluginHost> as PluginHost });
    const run = ipcHandlers.get(ELECTRON_CHANNELS.pluginsRunInBackground)!;
    const cancel = ipcHandlers.get(ELECTRON_CHANNELS.pluginsCancelRun)!;
    const createWindow = () => Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() });
    const sender = createWindow();
    const other = createWindow();
    await expect(run({ sender }, 'acme.a.run', 1)).resolves.toBe('done');
    expect(runCommand).toHaveBeenLastCalledWith('acme.a.run', 1);

    const requestId = '6c4a1a39-5d9b-4c4f-9a43-5f1c2b0d9e11';
    let follow!: NonNullable<Parameters<PluginHost['runCommand']>[2]>;
    runCommand.mockImplementation((_commandId, _args, given) => {
      follow = given!;
      return new Promise((_resolve, reject) => follow.signal.addEventListener('abort', () => reject(follow.signal.reason), { once: true }));
    });
    const pending = expect(run({ sender }, 'acme.a.run', 1, { requestId })).rejects.toMatchObject({ name: 'AbortError' });
    follow.progress('Hel');
    expect(sender.send.mock.calls).toEqual([[ELECTRON_CHANNELS.pluginsRunProgress, requestId, { value: 'Hel' }]]);
    expect(other.send).not.toHaveBeenCalled();
    cancel({ sender: other }, requestId);
    expect(follow.signal.aborted).toBe(false);
    cancel({ sender }, requestId);
    await pending;
    follow.progress('late');
    expect(sender.send.mock.calls.slice(1)).toEqual([[ELECTRON_CHANNELS.pluginsRunProgress, requestId, null]]);
    expect(() => run({ sender }, 'acme.a.run', 1, { requestId: 'mine' })).toThrow(/Invalid/);

    // A window that closes, and HackDesk when it quits, end what still runs.
    const closed = expect(run({ sender }, 'acme.a.run', 1, { requestId })).rejects.toMatchObject({ name: 'AbortError' });
    sender.emit('destroyed');
    await closed;
    const quit = expect(run({ sender: other }, 'acme.a.run', 1, { requestId })).rejects.toMatchObject({ name: 'AbortError' });
    registration.dispose();
    await quit;
  });

  it('opens the microphone to a window only while it records, and takes audio only from there', async () => {
    register();
    const createSender = () => Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() });
    const sender = createSender();
    const window = sender as unknown as Electron.WebContents;
    expect(isRecording(window)).toBe(false);
    const onSamples = vi.fn();
    const { ended } = recordMicrophone(window, { signal: new AbortController().signal, onSamples });
    expect(isRecording(window)).toBe(true);
    const id = sender.send.mock.calls[0]![1].id as string;

    const sendSamples = ipcHandlers.get(ELECTRON_CHANNELS.microphoneSamples)!;
    const samples = new Float32Array(1_600);
    sendSamples({ sender: createSender() }, { id, samples });
    expect(onSamples).not.toHaveBeenCalled();
    for (const bad of [new Float32Array(0), new Float32Array(16_001), [0.1]]) {
      expect(() => sendSamples({ sender }, { id, samples: bad })).toThrow(/Invalid/);
    }
    sendSamples({ sender }, { id, samples });
    expect(onSamples).toHaveBeenCalledExactlyOnceWith(samples);

    const sendResult = ipcHandlers.get(ELECTRON_CHANNELS.microphoneResult)!;
    expect(() => sendResult({ sender }, { id, end: 'broken' })).toThrow(/Invalid/);
    sendResult({ sender }, { id, end: 'stopped' });
    await expect(ended).resolves.toBe('stopped');
    expect(isRecording(window)).toBe(false);
  });

  it('validates request IDs and cancels only the trusted owner request', async () => {
    const registration = register();
    const read = (options: unknown) => ipcHandlers.get(ELECTRON_CHANNELS.providersCall)!({ sender }, { scheme: 'hackmd', method: 'readDocument', args: [HACKMD_NOTE] }, options);
    const cancel = ipcHandlers.get(ELECTRON_CHANNELS.providersCancelRequest)!;
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const other = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const requestId = '930d83f6-a454-4a54-9d7c-0535ab682112';
    await expect(read({ requestId: 'invalid' })).rejects.toThrow(/Invalid/);
    expect(hackmdMock.notes.read).not.toHaveBeenCalled();
    let signal!: AbortSignal;
    hackmdMock.notes.read.mockImplementationOnce((_note, input: AbortSignal) => {
      signal = input;
      return new Promise((_resolve, reject) => input.addEventListener('abort', () => reject(input.reason), { once: true }));
    });
    const pending = expect(read({ requestId })).rejects.toMatchObject({ name: 'AbortError' });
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
    const registration = register();
    const list = (event: object, scheme: string, method: string, workspace: string | null, options?: unknown) => (
      ipcHandlers.get(ELECTRON_CHANNELS.providersCall)!(event, { scheme, method, args: [workspace] }, options)
    );
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const requestId = '930d83f6-a454-4a54-9d7c-0535ab682112';
    const remote = (data: unknown) => ({ source: 'remote', data });
    const [first, second] = ['a', 'b'].map((id) => ({ id, name: id, parentId: null }));
    hackmdMock.notes.listNotes.mockResolvedValueOnce(remote(['mine'])).mockResolvedValueOnce(remote(['the team’s']));
    hackmdMock.notes.listFolders.mockResolvedValueOnce(remote([first, second])).mockResolvedValueOnce(remote([first, second]));
    hackmdMock.notes.readFolderOrder.mockResolvedValueOnce(remote({ root: ['b'] })).mockResolvedValueOnce(remote({}));

    expect(await list({ sender }, 'hackmd', 'listNotes', null)).toEqual(remote(['mine']));
    expect(await list({ sender }, 'hackmd', 'listNotes', 'team-a')).toEqual(remote(['the team’s']));
    expect(await list({ sender }, 'hackmd', 'listFolders', null)).toEqual(remote([second, first]));
    expect(await list({ sender }, 'hackmd', 'listFolders', 'team-a')).toEqual(remote([first, second]));
    for (const read of [hackmdMock.notes.listNotes, hackmdMock.notes.listFolders, hackmdMock.notes.readFolderOrder]) {
      expect(read.mock.calls.map(([workspace]) => workspace as unknown)).toEqual([null, 'team-a']);
    }
    expect(await list({ sender }, 'vault', 'listNotes', 'vault-1')).toEqual(remote([]));
    expect(vault.list).toHaveBeenCalledExactlyOnceWith('vault-1');

    const signals: AbortSignal[] = [];
    for (const read of [hackmdMock.notes.listFolders, hackmdMock.notes.readFolderOrder]) {
      read.mockImplementationOnce((_workspace, signal: AbortSignal) => {
        signals.push(signal);
        return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }); });
      });
    }
    const pending = expect(list({ sender }, 'hackmd', 'listFolders', null, { requestId })).rejects.toMatchObject({ name: 'AbortError' });
    ipcHandlers.get(ELECTRON_CHANNELS.providersCancelRequest)!({ sender }, requestId);
    await pending;
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);

    registration.dispose();
  });

  it('waits for startup to apply stored settings instead of reading them during registration', async () => {
    settingsMock.readStoredSettings.mockResolvedValue({
      offline: { keepHackmdNotes: true },
      agentBridge: { enabled: true },
    } as never);
    const registration = register();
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
    const registration = register();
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
    const registration = register();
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
    register();
    const update = ipcHandlers.get(ELECTRON_CHANNELS.settingsUpdate);
    hackmdMock.clearCache.mockClear();

    await update?.({}, { title: 'Renamed' });
    expect(hackmdMock.clearCache).not.toHaveBeenCalled();

    await update?.({}, { offline: { keepHackmdNotes: false } });
    expect(noteIndexMock.setKeepHackmdNotes).toHaveBeenCalledWith(false);
    expect(hackmdMock.clearCache).not.toHaveBeenCalled();

    await update?.({}, { hackmdApiToken: '' });
    expect(hackmdMock.clearCache).toHaveBeenCalledOnce();
  });

  it('searches note text and clears the cache through the note index', async () => {
    register();
    const input = { query: 'offline', scope: { type: 'hackmd', teamPath: null } };
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexSearch)?.({}, input);
    expect(noteIndexMock.search).toHaveBeenCalledWith(input);
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.noteIndexSearch)?.({}, { query: 'x'.repeat(201), scope: input.scope })).toThrow('Too big');

    hackmdMock.clearCache.mockClear();
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexClear)?.({});
    expect(hackmdMock.clearCache).toHaveBeenCalledOnce();
  });

  it('resolves note links locally, and through HackMD only on request', async () => {
    register();
    const link = { target: './b.md', kind: 'url', from: { source: 'local', vaultId: 'vault-1', noteId: 'a.md' } };
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexResolveLink)?.({}, link);
    expect(noteIndexMock.resolveLink).toHaveBeenCalledWith(link);
    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.noteIndexResolveLink)?.({}, { ...link, kind: 'image' })).toThrow();

    const target = { source: 'hackmd', id: 'note-1', shortId: 'abc', permalink: null, userPath: 'me', teamPath: null };
    await ipcHandlers.get(ELECTRON_CHANNELS.noteIndexBacklinks)?.({}, { target });
    expect(noteIndexMock.backlinks).toHaveBeenCalledWith({ target });

    const found = { title: 'Beta', shortId: 'beta', note: { provider: 'hackmd', workspace: 'team-a', id: 'note-2' } };
    hackmdMock.notes.resolveLink.mockResolvedValueOnce(found);
    expect(await callProvider('hackmd', 'resolveLink', ' @fixture/beta ')).toEqual(found);
    expect(hackmdMock.notes.resolveLink.mock.calls[0]?.[0]).toBe('@fixture/beta');
  });

  it('keeps what HackMD answers on the disk', () => {
    register();
    expect(hackmdMock.setDurableFallback).toHaveBeenLastCalledWith(noteIndexMock.hackmdFallback);
  });

  it('imports hackmd-cli token by validating then saving it', async () => {
    register();

    const handler = ipcHandlers.get(ELECTRON_CHANNELS.settingsImportHackmdCliToken);
    const result = await handler?.({});

    expect(settingsMock.readHackmdCliAccessToken).toHaveBeenCalledOnce();
    expect(hackmdMock.account.validateToken).toHaveBeenCalledWith('cli-token');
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
    hackmdMock.account.validateToken.mockRejectedValueOnce(new Error('Invalid token'));
    register();

    const handler = ipcHandlers.get(ELECTRON_CHANNELS.settingsImportHackmdCliToken);

    await expect(handler?.({})).rejects.toThrow('Invalid token');
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
  });

  it('validates and applies renderer menu shortcut policy changes', async () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appSetMenuShortcutsIgnored);

    await handler?.({}, true);
    expect(windowManager.setMenuShortcutsIgnored).toHaveBeenCalledWith(true);

    expect(() => handler?.({}, 'true')).toThrow(/Invalid app:set-menu-shortcuts-ignored payload/);
  });

  it('exposes the status of the global shortcuts', () => {
    register();
    expect(ipcHandlers.get(ELECTRON_CHANNELS.appGetGlobalShortcutStatus)?.({})).toEqual({ shortcuts: {}, wayland: false });
  });

  it('opens a popup that a plugin has', () => {
    register();
    const open = ipcHandlers.get(ELECTRON_CHANNELS.appOpenPopup);
    open?.({}, 'hackdesk.quick-hack.popup');
    expect(windowManager.showPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'hackdesk.quick-hack.popup', title: 'Quick Hack' }));
    expect(() => open?.({}, 'hackdesk.none.popup')).toThrow('hackdesk.none.popup');
    expect(() => open?.({}, 1)).toThrow(/Invalid app:open-popup payload/);
  });

  it('opens no popup of a plugin that is off, also for a window that does not know it yet', () => {
    register();
    setPluginsWithActions(listBuiltInManifests(['hackdesk.quick-hack']));
    try {
      ipcHandlers.get(ELECTRON_CHANNELS.appOpenPopup)?.({}, 'hackdesk.quick-hack.popup');
    } finally { setPluginsWithActions(BUILT_IN_MANIFESTS); }
    expect(windowManager.showPopup).not.toHaveBeenCalled();
  });

  it('adds and removes the Linux applications menu entry', async () => {
    register();
    const get = ipcHandlers.get(ELECTRON_CHANNELS.appGetDesktopEntryStatus);
    const set = ipcHandlers.get(ELECTRON_CHANNELS.appSetDesktopEntryInstalled);

    await expect(get?.({})).resolves.toBe('missing');
    await expect(set?.({}, true)).resolves.toBe('installed');
    await expect(set?.({}, false)).resolves.toBe('missing');
    expect(() => set?.({}, 'yes')).toThrow(/Invalid app:set-desktop-entry-installed payload/);
  });

  it('says whether a tray can bring HackDesk back', async () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appGetTrayAvailable);

    await expect(handler?.({})).resolves.toBe(false);
  });

  it('reads and changes whether HackDesk opens at login', async () => {
    register();
    const get = ipcHandlers.get(ELECTRON_CHANNELS.appGetLoginItem);
    const set = ipcHandlers.get(ELECTRON_CHANNELS.appSetLoginItem);

    await expect(get?.({})).resolves.toMatchObject({ openAtLogin: false });
    await expect(set?.({}, true)).resolves.toMatchObject({ openAtLogin: true });
    expect(() => set?.({}, 'yes')).toThrow(/Invalid app:set-login-item payload/);
  });

  it('exposes the requesting window presentation state', () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appGetWindowPresentationState);

    expect(handler?.({ sender: 'sender' })).toEqual({ fullScreen: true, maximized: false });
    expect(windowManager.getWindowPresentationStateForSender).toHaveBeenCalledWith('sender');
  });

  it('runs a validated window control on the requesting window', () => {
    register();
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
    register();

    expect(ipcHandlers.get(ELECTRON_CHANNELS.appGetMenuBar)?.({ sender: 'sender' })).toEqual(['File', 'Edit']);
    const popup = ipcHandlers.get(ELECTRON_CHANNELS.appPopupMenu);
    await expect(popup?.({ sender: 'sender' }, { section: 1, x: 40, y: 32 })).resolves.toBe(true);
    expect(popupWindowMenu).toHaveBeenCalledWith(window, { section: 1, x: 40, y: 32 });
    expect(() => popup?.({ sender: 'sender' }, { section: 1, x: -4, y: 32 })).toThrow();
    windowManager.getMainWindowForWebContents.mockReturnValue(null);
  });

  it('opens a new window with a validated workspace', () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appNewWindow);

    handler?.({}, { workspace: { type: 'team', label: 'Atlas', teamPath: 'atlas' } });

    expect(windowManager.newMainWindow).toHaveBeenCalledWith({
      workspace: { type: 'team', label: 'Atlas', teamPath: 'atlas' },
    });
  });

  it('rejects a new window whose team workspace names no team', () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appNewWindow);

    expect(() => handler?.({}, { workspace: { type: 'team', label: 'Atlas' } })).toThrow('must name its team');
    expect(windowManager.newMainWindow).not.toHaveBeenCalled();
  });

  it('waits for the native clipboard write to finish', async () => {
    let finishWrite!: () => void;
    clipboardMock.writeText.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishWrite = resolve;
    }));
    register();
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
  const callProvider = async (scheme: string, method: string, ...args: unknown[]) => ipcHandlers.get(ELECTRON_CHANNELS.providersCall)?.({}, { scheme, method, args });
  const HACKMD_NOTE = { provider: 'hackmd', workspace: null, id: 'note-1' };
  const openFolder = (id = 'vault-1') => callProvider('vault', 'list', id);

  it('applies a local workspace edit without reading a folder', async () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultWorkspace);

    const result = await handler?.({}, { type: 'create', name: 'Work', vaultIds: ['vault-a'] });

    expect(settingsMock.updateStoredSettings).toHaveBeenCalledWith({
      localWorkspace: { type: 'create', name: 'Work', vaultIds: ['vault-a'] },
    });
    expect(result).toBe(await settingsMock.updateStoredSettings.mock.results[0].value);
    expect(vault.openFolder).not.toHaveBeenCalled();
  });

  it('rejects a local workspace edit that names no valid action', async () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultWorkspace);

    await expect(handler?.({}, { type: 'explode' })).rejects.toThrow();
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
  });

  it('indexes a folder once a window reads it', async () => {
    register();
    expect(await openFolder('vault-b')).toEqual(vaultLists);
    expect(vault.list).toHaveBeenCalledExactlyOnceWith('vault-b');
    expect(noteIndexMock.indexVault).toHaveBeenLastCalledWith(vaultLists);
    // Which folder is open is for the settings to say.
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
    // Reading a folder is no change to tell of.
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
  });

  it('says when a folder cannot be read', async () => {
    vault.list.mockRejectedValueOnce(new Error('That local folder is no longer available.'));
    register();
    await expect(openFolder('vault-gone')).rejects.toThrow('no longer available');
    expect(noteIndexMock.indexVault).not.toHaveBeenCalled();
    await expect(openFolder('')).rejects.toThrow('Invalid');
    await expect(callProvider('vault', 'list', null)).rejects.toThrow();
  });

  it('indexes what another program changed, and tells every window', () => {
    register();
    onDidChange.mock.lastCall![0]('vault', vaultLists);
    expect(noteIndexMock.indexVault).toHaveBeenCalledExactlyOnceWith(vaultLists);
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.providersDidChange, 'vault', vaultLists);
  });

  it('shows a folder or a note as a file, or copies several, and tells no one', async () => {
    register();
    await callProvider('vault', 'revealNote', { provider: 'vault', workspace: null, id: 'local-1' });
    await callProvider('vault', 'revealFolder', 'vault-1', 'local-folder:Projects');
    await callProvider('vault', 'revealFolder', 'vault-1', null);
    expect(vault.revealNote).toHaveBeenCalledExactlyOnceWith('local-1');
    expect(vault.revealFolder.mock.calls).toEqual([['vault-1', 'local-folder:Projects'], ['vault-1', null]]);
    const items = { notes: ['local-1'], folders: ['local-folder:Projects'] };
    await callProvider('vault', 'copyFiles', 'vault-1', items);
    expect(vault.copyFiles).toHaveBeenCalledExactlyOnceWith('vault-1', items);
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
  });

  it('gets the files of a drag ready with an icon, and starts only a drag that is ready', async () => {
    register();
    const sender = { startDrag: vi.fn() };
    const items = { notes: ['local-1'], folders: ['local-folder:Projects'] };
    const prepare = (what: unknown) => ipcHandlers.get(ELECTRON_CHANNELS.appPrepareFileDrag)!({ sender }, 'vault-1', what);
    const start = () => ipcHandlers.get(ELECTRON_CHANNELS.appStartFileDrag)!({ sender });
    start();
    expect(sender.startDrag).not.toHaveBeenCalled();

    const icon = { isEmpty: () => false };
    getFileIconMock.mockResolvedValueOnce(icon).mockRejectedValueOnce(new Error('A folder has none.'));
    const files = ['/vault/Projects', '/vault/One.md'];
    expect(await prepare(items)).toEqual(files);
    start();
    expect(sender.startDrag).toHaveBeenLastCalledWith({ file: files[0], files, icon });
    await prepare(items);
    start();
    expect(sender.startDrag).toHaveBeenLastCalledWith({ file: files[0], files, icon: 'a plain square' });

    // Files that cannot be found leave none of the drag before.
    await expect(prepare({ notes: 'local-1' })).rejects.toThrow('Invalid');
    start();
    expect(sender.startDrag).toHaveBeenCalledTimes(2);
  });

  it('chooses a vault from an in-app picker path after resolving it, with no native dialog', async () => {
    folderPickerMock.resolveLocalDirectory.mockResolvedValueOnce('/tmp/picked');
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultChoosePath);

    expect(await handler?.({}, { path: '/tmp/picked' })).toMatchObject({ canceled: false, lists: vaultLists });
    // The page confirms the folder in its own dialog first.
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(folderPickerMock.resolveLocalDirectory).toHaveBeenCalledWith('/tmp/picked');
    expect(vault.openFolder).toHaveBeenCalledWith('/tmp/picked');
    expect(settingsMock.updateStoredSettings).toHaveBeenCalledWith({ localVaultPath: '/tmp/picked' });
    expect(noteIndexMock.indexVault).toHaveBeenCalledExactlyOnceWith(vaultLists);
  });

  it('adds no folder that cannot be read', async () => {
    vault.openFolder.mockRejectedValueOnce(new Error('No access.'));
    register();
    await expect(ipcHandlers.get(ELECTRON_CHANNELS.localVaultChoosePath)?.({}, { path: '/tmp/picked' })).rejects.toThrow('No access.');
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
  });

  it('measures a picked folder for the confirmation without adding it', async () => {
    folderPickerMock.resolveLocalDirectory.mockResolvedValueOnce('/home/test');
    vault.measureFolder.mockResolvedValueOnce({ notes: 900, exceedsLimit: true, limit: 20_000 });
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultMeasure);

    expect(await handler?.({}, { path: '/home/test' })).toEqual({ path: '/home/test', name: 'test', notes: 900, exceedsLimit: true, limit: 20_000 });
    expect(vault.openFolder).not.toHaveBeenCalled();
    expect(settingsMock.updateStoredSettings).not.toHaveBeenCalled();
  });

  it('rejects a picker path that is not a folder', async () => {
    folderPickerMock.resolveLocalDirectory.mockRejectedValueOnce(new Error('That path is not a folder.'));
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.localVaultChoosePath);

    await expect(handler?.({}, { path: '/tmp/note.md' })).rejects.toThrow('not a folder');
    expect(vault.openFolder).not.toHaveBeenCalled();
  });

  it('browses folders and creates one from the in-app picker', async () => {
    register();

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultBrowse)?.({}, { path: '/tmp' });
    expect(folderPickerMock.browseLocalDirectories).toHaveBeenCalledWith('/tmp');

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultBrowse)?.({}, undefined);
    expect(folderPickerMock.browseLocalDirectories).toHaveBeenCalledWith(undefined);

    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultCreateDirectory)?.({}, { parentPath: '/tmp', name: 'New' });
    expect(folderPickerMock.createLocalDirectory).toHaveBeenCalledWith('/tmp', 'New');

    expect(() => ipcHandlers.get(ELECTRON_CHANNELS.localVaultCreateDirectory)?.({}, { parentPath: '/tmp', name: '' })).toThrow();
  });

  const VAULT_NOTE = { provider: 'vault', workspace: null, id: 'local-1' };
  it.each<[string, unknown[], keyof typeof vault, unknown[], unknown]>([
    ['importFolder', ['vault-1', { path: '/home/me/Trip ', parent: null }],
      'importFolder', ['vault-1', { path: '/home/me/Trip ', parent: null }], { id: 'copied' }],
    ['createFolder', ['vault-1', { name: 'Design', parent: 'local-folder:Projects' }],
      'createFolder', ['vault-1', { name: 'Design', parent: 'local-folder:Projects' }], { id: 'made' }],
    ['updateFolder', ['vault-1', 'local-folder:Projects/Old', { name: 'Design' }],
      'updateFolder', ['vault-1', 'local-folder:Projects/Old', { name: 'Design' }], { id: 'renamed' }],
    ['moveFolder', ['vault-1', 'local-folder:Old ', { from: null, to: 'local-folder:Projects' }],
      'moveFolder', ['vault-1', 'local-folder:Old ', 'local-folder:Projects'], { id: 'local-folder:Projects/Old ' }],
    ['deleteFolder', ['vault-1', 'local-folder:Old'], 'deleteFolder', ['vault-1', 'local-folder:Old'], undefined],
    ['moveNote', [VAULT_NOTE, null, 'Plan'],
      'moveNote', ['local-1', null, 'Plan'], { kind: 'vault', document: toDocumentSummary(vaultNote.note, 'Body', vaultLists) }],
    ['deleteNote', [VAULT_NOTE], 'delete', ['local-1'], undefined],
    ['addImage', [VAULT_NOTE, IMAGE], 'addImage', ['local-1', IMAGE], { link: 'attachments/a.png' }],
  ])('makes %s in the Local Vault, and tells every window', async (method, args, name, sent, expected) => {
    register();
    expect(await callProvider('vault', method, ...args)).toEqual(expected);
    expect(vault[name]).toHaveBeenCalledExactlyOnceWith(...sent);
    expect(noteIndexMock.indexVault).toHaveBeenCalledExactlyOnceWith(vaultLists);
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.providersDidChange, 'vault', vaultLists);
  });

  it('tells every window that a plugin’s notes may have changed, also when that failed', async () => {
    const box = { read: vi.fn(async () => ({ title: 'A', content: '' })), deleteNote: vi.fn(async () => undefined) };
    const providers = [{ scheme: 'box', title: 'Box', features: null }];
    const listRunning = vi.fn(async () => []);
    register({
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
    register();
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
      ['hackmd', 'listNotes', 1],
      ['hackmd', 'listTrash', ''],
      ['hackmd', 'updateDetails', HACKMD_NOTE, { title: 'New', content: 'Text' }],
      ['hackmd', 'resolveLink', ' '],
      ['hackmd', 'restoreNotes', null, []],
      ['hackmd', 'restoreNotes', null, ['note-1', '']],
      ['hackmd', 'restoreNotes', null, 'note-1'],
      ['hackmd', 'restoreNotes', null, Array.from({ length: 101 }, (_, index) => `note-${index}`)],
      ['hackmd', 'listComments', HACKMD_NOTE, { page: 0 }],
      ['hackmd', 'listComments', HACKMD_NOTE, { limit: 5 }],
      ['hackmd', 'setCommentResolved', HACKMD_NOTE, 'c-1/../x', true],
      ['hackmd', 'setCommentResolved', HACKMD_NOTE, '930d83f6-a454-4a54-9d7c-0535ab682112', 'yes'],
      ['hackmd', 'listVersions', HACKMD_NOTE, { page: 0 }],
      ['hackmd', 'listVersions', HACKMD_NOTE, { limit: 500 }],
      ['hackmd', 'listVersions', HACKMD_NOTE, { sort: 'asc' }],
      ['hackmd', 'getVersion', HACKMD_NOTE, ''],
      ['hackmd', 'compareVersions', HACKMD_NOTE, 'version:v-1&target=x', 'note_content'],
      ['hackmd', 'compareVersions', HACKMD_NOTE, 'HEAD', 'note_content'],
      ['hackmd', 'createVersion', HACKMD_NOTE, { name: '   ' }],
      ['hackmd', 'createVersion', HACKMD_NOTE, { name: 'x'.repeat(81) }],
      ['hackmd', 'createVersion', HACKMD_NOTE, { name: 'ok', description: 'x'.repeat(501) }],
      ['hackmd', 'createVersion', HACKMD_NOTE, { name: 'ok', base: 'HEAD' }],
      ['hackmd', 'updateVersion', HACKMD_NOTE, 'v/2', { name: 'x', description: '' }],
      ['hackmd', 'updateVersion', HACKMD_NOTE, 'v-2', { name: '  ', description: '' }],
      ['hackmd', 'updateVersion', HACKMD_NOTE, 'v-2', { name: 'x', description: 'x'.repeat(501) }],
      ['hackmd', 'updateVersion', HACKMD_NOTE, 'v-2', { name: 'x' }],
    ] as [string, string, ...unknown[]][]) await expect(callProvider(...wrong), JSON.stringify(wrong)).rejects.toThrow(/Invalid providers:call payload/);
    await expect(callProvider('example', 'deleteFolder', null, 'folder-1')).rejects.toThrow('No plugin that is on has notes at example://.');
  });

  const TWO_FOLDERS = { vaults: [{ id: 'vault-a', path: '/a' }, { id: 'vault-b', path: '/b' }], activeVaultId: 'vault-a', workspaces: [], activeWorkspaceId: null };
  it.each([
    ['the open folder', 'localVaultDisconnect', undefined, { localVaultPath: null }, '/a'],
    ['one that was open', 'localVaultForget', { vaultId: 'vault-a' }, { localVaultRemoveId: 'vault-a' }, '/a'],
    ['one that was not open', 'localVaultForget', { vaultId: 'vault-b' }, { localVaultRemoveId: 'vault-b' }, '/b'],
  ] as const)('removes %s, and stops reading and searching only that one', async (_name, channel, input, update, path) => {
    settingsMock.readStoredSettings.mockResolvedValueOnce({ localVault: TWO_FOLDERS });
    vault.closeFolder.mockResolvedValueOnce('its-own-id');
    register();
    await ipcHandlers.get(ELECTRON_CHANNELS[channel])?.({}, input);
    expect(settingsMock.updateStoredSettings).toHaveBeenCalledExactlyOnceWith(update);
    expect(vault.closeFolder).toHaveBeenCalledExactlyOnceWith(path);
    expect(noteIndexMock.forgetVault).toHaveBeenCalledExactlyOnceWith('its-own-id');
    expect(noteIndexMock.forgetVaults).not.toHaveBeenCalled();
  });

  it('removes a folder that is gone from the disk', async () => {
    settingsMock.readStoredSettings.mockResolvedValueOnce({ localVault: TWO_FOLDERS });
    register();
    await ipcHandlers.get(ELECTRON_CHANNELS.localVaultForget)?.({}, { vaultId: 'vault-b' });
    expect(settingsMock.updateStoredSettings).toHaveBeenCalledOnce();
    expect(noteIndexMock.forgetVault).not.toHaveBeenCalled();
  });

  it('asks HackMD for what only it keeps, about a note or its workspace', async () => {
    const notes: Record<string, Mock> = hackmdMock.notes;
    register();
    const commentId = '930d83f6-a454-4a54-9d7c-0535ab682112';
    const query = { namedOnly: true, page: 2, limit: 20 };
    for (const [method, args, name, ...sent] of [
      ['listHistory', [40], 'listHistory', 40],
      ['listTrash', [null], 'listTrash', null],
      ['listTrash', ['team/path'], 'listTrash', 'team/path'],
      ['readDocument', [{ ...HACKMD_NOTE, workspace: 'team-a' }], 'read', { ...HACKMD_NOTE, workspace: 'team-a' }],
      ['listComments', [HACKMD_NOTE, { page: 2 }], 'listComments', HACKMD_NOTE, { page: 2 }],
      ['setCommentResolved', [HACKMD_NOTE, commentId, true], 'setCommentResolved', HACKMD_NOTE, commentId, true],
      ['listVersions', [HACKMD_NOTE, query], 'listVersions', HACKMD_NOTE, query],
      ['getVersion', [HACKMD_NOTE, 'v-1'], 'getVersion', HACKMD_NOTE, 'v-1'],
      ['compareVersions', [HACKMD_NOTE, 'version:v-1', 'note_content'], 'compareVersions', HACKMD_NOTE, 'version:v-1', 'note_content'],
      ['createVersion', [HACKMD_NOTE, { name: '  Before launch  ', description: ' Ready ' }], 'createVersion', HACKMD_NOTE, { name: 'Before launch', description: 'Ready' }],
      ['createVersion', [HACKMD_NOTE, { name: 'Draft A', base: 'version:v-1' }], 'createVersion', HACKMD_NOTE, { name: 'Draft A', base: 'version:v-1' }],
      ['updateVersion', [HACKMD_NOTE, 'v-2', { name: ' Launch v2 ', description: '' }], 'updateVersion', HACKMD_NOTE, 'v-2', { name: 'Launch v2', description: '' }],
      ['addImage', [HACKMD_NOTE, IMAGE], 'addImage', HACKMD_NOTE, IMAGE],
    ] as [string, unknown[], string, ...unknown[]][]) {
      const answer = { from: name };
      notes[name].mockResolvedValueOnce(answer);
      const event = { sender: Object.assign(new EventEmitter(), { isDestroyed: () => false }) };
      const requestId = '930d83f6-a454-4a54-9d7c-0535ab682112';
      expect(await ipcHandlers.get(ELECTRON_CHANNELS.providersCall)!(event, { scheme: 'hackmd', method, args }, { requestId }), method).toBe(answer);
      expect(notes[name].mock.lastCall, method).toEqual([...sent, expect.any(AbortSignal)]);
    }
    // None of these changes a list or a note.
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
  });

  /** Every window hears of `change` once the HackMD call `name` gives `answer`, and not before. */
  async function expectNotice(name: string, answer: unknown, ask: () => unknown, change: object) {
    const notes: Record<string, Mock> = hackmdMock.notes;
    const pending = Promise.withResolvers<unknown>();
    notes[name].mockReturnValueOnce(pending.promise);
    register();

    const request = ask();
    await vi.waitFor(() => expect(notes[name]).toHaveBeenCalled());
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
    pending.resolve(answer);
    const result = await request;
    expect(windowManager.sendToAllMainWindows).toHaveBeenCalledExactlyOnceWith(ELECTRON_CHANNELS.providersDidChange, 'hackmd', change);
    return { result, sent: notes[name].mock.lastCall };
  }

  it('tells every window of a new HackMD note, and what it is', async () => {
    const answer = { provider: 'hackmd', workspace: 'team-a', id: 'note-1', title: 'New' };
    const details = { description: 'About', tags: ['a'], readPermission: 'signed_in', writePermission: 'owner' };
    const { sent } = await expectNotice('create', answer, () => (
      callProvider('hackmd', 'create', { workspace: 'team-a', folder: 'top' }, { title: 'New', content: 'Text', ...details })
    ), { workspace: 'team-a', note: { ...answer, content: 'Text' } });
    expect(sent).toEqual(['team-a', { title: 'New', content: 'Text', ...details, parentFolderId: 'top' }]);
  });

  const made = { id: 'folder-1' };
  const RESTORED = { 'note-1': { status: 'failure', reason: 'NOT_FOUND' }, 'note-2': { status: 'success' } };
  it.each<[string, unknown[], string, unknown[], object, unknown, unknown?]>([
    ['createFolder', [{ name: 'Work', icon: '1F4C1', parent: 'top' }], 'createFolder', [{ name: 'Work', icon: '1F4C1', parentFolderId: 'top' }], { lists: ['folders'] }, made, made],
    ['updateFolder', ['folder-1', { name: 'Work', color: null }], 'updateFolder', ['folder-1', { name: 'Work', color: null }], { lists: ['folders'] }, made, made],
    ['moveFolder', ['folder-1', { from: null, to: 'top' }], 'updateFolder', ['folder-1', { parentFolderId: 'top' }], { lists: ['folders'] }, made, { id: 'folder-1' }],
    // The notes in the folder move out of it.
    ['deleteFolder', ['folder-1'], 'removeFolder', ['folder-1'], { lists: ['notes', 'folders'] }, undefined],
    ['restoreNotes', [['note-1', 'note-2']], 'restore', [['note-1', 'note-2']], { lists: ['notes', 'trash'], noteIds: ['note-2'] }, RESTORED, RESTORED],
  ])('tells every window of a HackMD %s once it is made', async (method, args, name, sent, change, answer, expected) => {
    for (const workspace of [null, 'team-a']) {
      vi.mocked(windowManager.sendToAllMainWindows).mockClear();
      const notice = await expectNotice(name, answer, () => callProvider('hackmd', method, workspace, ...args), { workspace, ...change });
      expect(notice).toEqual({ result: expected, sent: name === 'restore' ? sent : [workspace, ...sent] });
    }
  });

  it.each<[string, unknown[], string, unknown[], object, unknown, unknown?]>([
    ['moveNote', ['top'], 'update', [{ parentFolderId: 'top' }], { note: { id: 'note-1' } }, { id: 'note-1' }, { kind: 'hackmd', document: { id: 'note-1' } }],
    ['updateDetails', [{ tags: ['a'] }], 'update', [{ tags: ['a'] }], { note: { id: 'note-1' } }, { id: 'note-1' }, { id: 'note-1' }],
    ['deleteNote', [], 'remove', [], { lists: ['notes', 'trash'], noteIds: ['note-1'] }, undefined],
  ])('tells every window of a HackMD %s once it is made', async (method, args, name, sent, change, answer, expected) => {
    for (const workspace of [null, 'team-a']) {
      vi.mocked(windowManager.sendToAllMainWindows).mockClear();
      const note = { ...HACKMD_NOTE, workspace };
      const notice = await expectNotice(name, answer, () => callProvider('hackmd', method, note, ...args), { workspace, ...change });
      expect(notice).toEqual({ result: expected, sent: [note, ...sent] });
    }
  });

  it('tells no window of a change HackMD did not make', async () => {
    hackmdMock.notes.restore.mockResolvedValueOnce({ 'note-1': { status: 'failure', reason: 'NOT_FOUND' } });
    hackmdMock.notes.removeFolder.mockRejectedValueOnce(new Error('Unable to reach HackMD.'));
    register();

    await expect(callProvider('hackmd', 'deleteFolder', null, 'folder-1')).rejects.toThrow('Unable to reach HackMD.');
    await callProvider('hackmd', 'restoreNotes', null, ['note-1']);
    expect(windowManager.sendToAllMainWindows).not.toHaveBeenCalled();
  });

  it('validates and forwards quick capture submissions', () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.popupCreateDraft);

    handler?.({}, '  # Capture  ');

    expect(windowManager.createDraft).toHaveBeenCalledWith('  # Capture  ');
    expect(() => handler?.({}, '   ')).toThrow(/Invalid popup:create-draft payload/);
  });

  it('validates decks to present, and serves and closes the presentation', () => {
    register();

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
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.popupClose);

    handler?.({});

    expect(windowManager.hidePopup).toHaveBeenCalledOnce();
  });

  it('gives a popup its state', () => {
    register();
    expect(ipcHandlers.get(ELECTRON_CHANNELS.popupGetState)?.({})).toEqual({ open: true, shortcuts: {} });
  });

  it('validates and forwards agent request acknowledgements', () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appResolveAgentRequest);

    handler?.({}, { requestId: 'agent-request', type: 'agent:run-action', said: 'Done.' });

    expect(windowManager.resolveAgentRequest).toHaveBeenCalledWith({ requestId: 'agent-request', type: 'agent:run-action', said: 'Done.' });
    expect(() => handler?.({}, { requestId: 'agent-request', type: 'agent:run-action' })).toThrow(/Invalid app:resolve-agent-request payload/);
  });

  it('reports agent access and installs, removes and resets it in the home folder', async () => {
    register();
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

  it('asks the window for what agents run', async () => {
    settingsMock.readStoredSettings.mockResolvedValue({ agentBridge: defaultSettings.agentBridge });
    const window = { id: 7 } as Electron.BrowserWindow;
    windowManager.getMainWindow.mockReturnValueOnce(window);
    register();
    const { run } = createAgentBridgeMock.mock.calls.at(-1)![0] as import('./agent-bridge/router').AgentBridgeDependencies;
    const snapshot = { workspace: null, tabs: [], activeTab: { uri: 'draft://d1', title: 'Plan', unsaved: true, active: true, content: '# Plan', selection: null } };

    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:editor-snapshot', snapshot } });
    await expect(run({ args: ['read'] })).resolves.toEqual({ exit: 0, output: '# Plan' });
    expect(windowManager.requestForAgent).toHaveBeenLastCalledWith('agent:editor-snapshot', {});

    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:run-action', error: 'No book is open.' } });
    await expect(run({ args: ['run', 'close-book'] })).resolves.toEqual({ exit: 1, output: 'No book is open.\n' });
    expect(windowManager.requestForAgent).toHaveBeenLastCalledWith('agent:run-action', { commandId: 'close-book', note: null, args: {}, confirmed: null }, window);

    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:list-problems', problems: { 'close-book': 'No book is open.' } } });
    await expect(run({ args: ['commands', 'close-book'] })).resolves.toMatchObject({ exit: 0, output: expect.stringContaining('Not now: No book is open.') });

    windowManager.requestForAgent.mockResolvedValueOnce({ status: 'no-window' });
    await expect(run({ args: ['run', 'close-book'] })).resolves.toMatchObject({ exit: 1, output: expect.stringContaining('No HackDesk window is open.') });
    settingsMock.readStoredSettings.mockReset();
  });

  it('goes on in the window that asked once the user agrees', async () => {
    const window = { id: 7 } as Electron.BrowserWindow;
    windowManager.getMainWindow.mockReturnValueOnce(window);
    windowManager.getMainWindows.mockReturnValue([{ id: 8 } as Electron.BrowserWindow, window]);
    register();
    const { run } = createAgentBridgeMock.mock.calls.at(-1)![0] as import('./agent-bridge/router').AgentBridgeDependencies;
    const ask = { title: 'Delete Note', detail: '', confirmLabel: 'Delete' };
    windowManager.requestForAgent
      .mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:run-action', ask, again: { note: 'draft://d1', args: {} } } })
      .mockResolvedValueOnce({ status: 'answered', ack: { requestId: 'r', type: 'agent:run-action', said: 'Deleted.' } });
    const running = run({ args: ['run', 'delete-note'] });
    const getQuestion = () => ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeGetQuestion)?.({}) as { id: string } | null;
    await vi.waitFor(() => expect(getQuestion()).toMatchObject({ kind: 'confirm', ...ask }));
    ipcHandlers.get(ELECTRON_CHANNELS.agentBridgeAnswer)?.({}, getQuestion()!.id, true);
    await expect(running).resolves.toEqual({ exit: 0, output: 'Deleted.\n' });
    expect(windowManager.requestForAgent).toHaveBeenLastCalledWith('agent:run-action', { commandId: 'delete-note', note: 'draft://d1', args: {}, confirmed: ask }, window);
    windowManager.getMainWindows.mockReturnValue([]);
  });

  it('gives agents no command of a built-in plugin that is off', async () => {
    settingsMock.readStoredSettings.mockResolvedValue({ agentBridge: defaultSettings.agentBridge });
    const off: string[] = [];
    const plugins = { listRunning: async () => ({ plugins: [], off, safeMode: null }) } as Partial<UserPluginsService> as UserPluginsService;
    register({ plugins });
    const { run } = createAgentBridgeMock.mock.calls.at(-1)![0] as import('./agent-bridge/router').AgentBridgeDependencies;
    windowManager.requestForAgent.mockResolvedValue({ status: 'no-window' });
    await expect(run({ args: ['help', 'hackdesk.ai.check'] })).resolves.toMatchObject({ exit: 0 });
    off.push('hackdesk.ai');
    await expect(run({ args: ['help', 'hackdesk.ai.check'] })).resolves.toMatchObject({ exit: 2, output: expect.stringContaining('no command hackdesk.ai.check') });
    settingsMock.readStoredSettings.mockReset();
  });

  it('passes on what the user decides about plugins, validated', async () => {
    const plugins = {
      turnOn: vi.fn(async () => 'on'), reload: vi.fn(async () => 'reloaded'), data: { readAll: vi.fn(), read: vi.fn(async () => ({})), set: vi.fn(async () => ({ value: 1 })) },
      secrets: { list: vi.fn(async () => ['token']), set: vi.fn(async () => undefined), get: vi.fn() }, ensureFolder: vi.fn(async () => '/plugins'),
    } as unknown as UserPluginsService;
    register({ plugins });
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

    await expect(call(ELECTRON_CHANNELS.pluginsListSecrets, 'acme.a')).resolves.toEqual(['token']);
    expect(() => call(ELECTRON_CHANNELS.pluginsListSecrets, '../settings')).toThrow(/Invalid plugins:list-secrets payload/);
    const secret = { id: 'acme.a', name: 'token', value: 'abc' };
    await call(ELECTRON_CHANNELS.pluginsSetSecret, secret);
    await call(ELECTRON_CHANNELS.pluginsSetSecret, { ...secret, value: null });
    expect(plugins.secrets.set).toHaveBeenNthCalledWith(1, secret);
    expect(plugins.secrets.set).toHaveBeenNthCalledWith(2, { ...secret, value: null });
    for (const wrong of [{ id: '../settings' }, { name: '' }, { value: '' }, { value: 'x'.repeat(10_001) }]) {
      expect(() => call(ELECTRON_CHANNELS.pluginsSetSecret, { ...secret, ...wrong })).toThrow(/^Invalid plugins:set-secret payload: (?!.*xxx)/);
    }
  });

  it('lets a popup use only the data of the plugins it runs', async () => {
    const data = { readAll: vi.fn(), read: vi.fn(async () => ({})), set: vi.fn(async () => ({ value: 1 })) };
    register({ plugins: { data } as unknown as UserPluginsService });
    const call = (channel: string, ...args: unknown[]) => ipcHandlers.get(channel)?.({}, ...args);
    windowManager.getPopupPlugins.mockReturnValue(new Set(['hackdesk.quick-hack', 'hackdesk.editor']));
    try {
      await call(ELECTRON_CHANNELS.popupReadPluginData);
      expect(data.read).toHaveBeenCalledExactlyOnceWith(['hackdesk.quick-hack', 'hackdesk.editor']);

      const update = { id: 'hackdesk.quick-hack', kind: 'storage', key: 'text', value: 'Hi' };
      await expect(call(ELECTRON_CHANNELS.pluginsSetData, update)).resolves.toEqual({ value: 1 });
      expect(() => call(ELECTRON_CHANNELS.pluginsSetData, { ...update, id: 'hackdesk.ai' })).toThrow('This popup does not run hackdesk.ai.');
      expect(data.set).toHaveBeenCalledExactlyOnceWith(update);
    } finally {
      windowManager.getPopupPlugins.mockReturnValue(null);
    }
    await call(ELECTRON_CHANNELS.popupReadPluginData);
    expect(data.read).toHaveBeenLastCalledWith([]);
  });

  it('shares unsaved text between the windows, validated', async () => {
    register();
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
    register();
    const heard: string[] = [];
    const sender = { on: vi.fn(), isDestroyed: () => false, send: vi.fn((_channel: string, message: { type: string }) => heard.push(message.type)) };
    vi.mocked(windowManager.sendToAllMainWindows).mockImplementation((channel, scheme) => { heard.push(`${channel} ${scheme}`); });
    const send = (request: unknown) => ipcHandlers.get(ELECTRON_CHANNELS.unsavedNotesSend)?.({ sender }, request);
    send({ type: 'start', windowId: 'one' });
    send({ type: 'open', id: 'a', key: '["w","note"]', text: 'Body', details: { title: 'Draft', baseTitle: 'Draft', baseContent: '', baseRevision: 'old' } });
    heard.length = 0;
    await ipcHandlers.get(ELECTRON_CHANNELS.unsavedNotesSave)?.({ sender }, { key: '["w","note"]', target: { note: { provider: 'vault', workspace: null, id: 'note-1' } } });
    await vi.waitFor(() => expect(heard).toEqual(['saved', `${ELECTRON_CHANNELS.providersDidChange} vault`]));
  });

  it('validates and forwards quick capture submission acknowledgements', () => {
    register();
    const handler = ipcHandlers.get(ELECTRON_CHANNELS.appResolveDraftRequest);

    handler?.({}, { requestId: 'capture-request', accepted: true as const });

    expect(windowManager.resolveDraftRequest).toHaveBeenCalledWith({
      requestId: 'capture-request',
      accepted: true,
    });
    expect(() => handler?.({}, { requestId: '', accepted: false, error: '' })).toThrow(
      /Invalid app:resolve-draft-request payload/,
    );
  });
});
