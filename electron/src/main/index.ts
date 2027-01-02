import type { ElectronSafeSettings, PluginCommandId } from '../../../src/lib/electron-api';
import type { WindowWorkspaceScope } from '../../../src/lib/window-workspace';
import { getActiveLocalVault } from '../../../src/lib/settings';
import type { RunningPlugins } from '../../../src/lib/user-plugins';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, clipboard, ClipboardItem, dialog, net, session, shell, utilityProcess, type BrowserWindow } from 'electron';

import { attachWindowMenu, createApplicationMenu, type ApplicationMenuOptions } from './app-menu';
import { createApplicationTray, setApplicationTrayMenu } from './app-tray';
import { setAppIcon } from './app-icon';
import { APP_ID } from './app-id';
import { updateDockMenu } from './dock-menu';
import { keepE2EWindowsInBackground } from './e2e-background-windows';
import { setGlobalShortcuts } from './global-shortcuts';
import { authorizeHackmdImages } from './hackmd-images';
import { registerIpcHandlers } from './ipc-handlers';
import { ELECTRON_CHANNELS } from '../shared/channels';
import { refreshDesktopEntry } from './linux-desktop-entry';
import { refreshLinuxAutostart, wasOpenedAtLogin } from './login-item';
import { preferSecretService, allowSystemKeyringInE2E } from './linux-password-store';
import { initCrashReporter, initLogging, writeLog } from './logging';
import { showNotification } from './notifications';
import { createPathOpener } from './open-paths';
import { recordMicrophone } from './microphone';
import { findNativeHelper } from './native-helper';
import { getHackDeskRootPath } from './paths';
import { BUILT_IN_MANIFESTS, getBuiltInPopup, listBuiltInManifests } from '../../../src/core/built-in-manifests';
import { getActionsWithShortcut, isPluginPopup, resolveWorkbenchShortcut, setPluginsWithActions } from '../../../src/lib/electron-actions';
import { readTerminalPath } from '../../../src/lib/terminal-path';
import type { NoteOpener } from '../../../src/core/documents/open-notes';
import { createHackmd } from './hackmd/hackmd';
import { startBuiltInPlugins } from './plugins/built-in-plugins';
import { createPluginHost } from './plugins/plugin-host';
import { locatePluginTools } from './plugins/plugin-tools';
import { createTrayCommandRunner, listTrayCommands, type TrayCommand } from './plugins/tray-commands';
import { createUserPlugins } from './plugins/user-plugins';
import { createQuitWait } from './quit-wait';
import { registerRendererProtocol } from './renderer-protocol';
import { readHackmdApiToken, readStoredSettings, updateStoredSettings } from './settings';
import { ensureReadableSettings } from './settings-recovery';
import { isTrayAvailable } from './tray-availability';
import { shouldStartInBackground, waitForTray } from './startup-mode';
import { createTrayHint } from './tray-hint';
import { WindowManager, type TrayBackground } from './window-manager';


keepE2EWindowsInBackground();

const windowManager = new WindowManager();
const quickHack = getBuiltInPopup('hackdesk.quick-hack.popup');
const isQuickHackOn = () => isPluginPopup(quickHack.id as PluginCommandId);
let tray: Electron.Tray | null = null;
let trayCommands: TrayCommand[] = listTrayCommands(BUILT_IN_MANIFESTS);
let disposeIpcHandlers: (() => void) | null = null;
let noteOpener: NoteOpener | null = null;
let finishSaves: () => Promise<unknown> | null = () => null;
// Windows must not open before settings are readable; the renderer depends on them.
let startupComplete = false;
/** Resolves once HackDesk knows which plugins are on. */
let pluginsFollowed: Promise<unknown> = Promise.resolve();
let windowRequestedDuringStartup = false;
let latestMenuSettings: Pick<ElectronSafeSettings, 'shortcuts' | 'keyboardNavigation'> | null = null;

const homeOverride = app.commandLine.getSwitchValue('hackdesk-home');
if (homeOverride) {
  app.setPath('home', homeOverride);
}
allowSystemKeyringInE2E(app.commandLine, app.isPackaged);
preferSecretService(app.commandLine);
app.setName('HackDesk');
app.setAppUserModelId(APP_ID);
initLogging();
initCrashReporter();

async function runInWindow(commandId: string, args: unknown, windowId?: number) {
  const window = windowId === undefined ? windowManager.getMainWindow() : windowManager.getMainWindows().find(({ id }) => id === windowId) ?? null;
  const outcome = await windowManager.requestForAgent('agent:run-command', { commandId, args }, window);
  if (outcome.status === 'no-window') throw new Error('No HackDesk window is open.');
  if (outcome.status === 'timed-out') throw new Error(`${commandId} did not end in time.`);
  if (outcome.ack.error !== null) throw new Error(outcome.ack.error);
  return outcome.ack.value;
}

const pluginTools = locatePluginTools(app);
const pluginHost = createPluginHost({
  fork: () => utilityProcess.fork(join(__dirname, 'plugin-host.cjs'), [], { serviceName: 'HackDesk Plugins' }),
  getMainPath: plugin => plugins.getMainPath(plugin),
  readData: () => plugins.data.readAll(),
  readPath: readTerminalPath,
  setData: update => plugins.data.set(update),
  getSecret: (id, name) => plugins.secrets.get(id, name),
  notify: (message, description) => {
    const command = { type: 'app:notify', message, description } as const;
    if (windowManager.sendCommandToWindowInFront(command)) return;
    if (showNotification({ title: message, body: description, onClick: () => windowManager.showAndFocusMainWindow() })) return;
    // Without the system's notifications, it waits in the window used last.
    if (windowManager.getMainWindow()) windowManager.sendCommandToMainWindow(command, { focus: false });
  },
  // Plugins start later than it.
  getNoteOpener: () => noteOpener!,
  runInWindow,
  // They start later than it, too.
  runBuiltIn: (commandId, args, run) => builtInPlugins.runCommand(commandId, args, run),
  addToLog: entry => plugins.log(entry),
  onDidChange: () => { void plugins.refresh(); },
  onDidChangeProviders: providers => windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.providersPluginsChanged, providers),
  log: (message, error) => writeLog('plugins', message, error, 'warn'),
});
const toOldData = (storage: unknown) => (storage === undefined ? null : { storage });
const plugins = createUserPlugins({
  root: getHackDeskRootPath(),
  home: app.getPath('home'),
  askedForSafeMode: app.commandLine.hasSwitch('safe-mode'),
  esbuildPath: pluginTools.esbuild,
  trashItem: path => shell.trashItem(path),
  onDidChange: (running) => {
    windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.pluginsChanged, running);
    followPlugins(running);
  },
  onDidChangeData: change => {
    pluginHost.receiveData(change);
    builtInPlugins.receiveData(change);
    windowManager.sendToAllMainWindows(ELECTRON_CHANNELS.pluginsDataChanged, change);
    windowManager.sendToPopup(ELECTRON_CHANNELS.pluginsDataChanged, change);
  },
  // Until they became plugins, these had their settings in `settings.json`. They stay there for an older HackDesk.
  oldData: {
    'hackdesk.ai': async () => toOldData((await readStoredSettings()).ai),
    'hackdesk.dictation': async () => toOldData((await readStoredSettings()).dictation),
    'hackdesk.quick-hack': async () => {
      const { keepOpen } = (await readStoredSettings()).quickCapture;
      return keepOpen ? { settings: { keepOpen } } : null;
    },
  },
  background: pluginHost,
  log: (message, error) => writeLog('plugins', message, error, error ? 'warn' : 'info'),
});
app.on('render-process-gone', (_event, contents, { reason }) => {
  if (reason !== 'clean-exit' && windowManager.getMainWindowForWebContents(contents)) plugins.windowFailed();
});
app.on('browser-window-created', (_event, window) => {
  window.on('unresponsive', () => {
    if (windowManager.getMainWindows().includes(window)) plugins.windowFailed();
  });
});

const hackmd = createHackmd({ readToken: readHackmdApiToken });
const builtInPlugins = startBuiltInPlugins({
  app: {
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    dataFolder: getHackDeskRootPath(),
    userDataFolder: app.getPath('userData'),
    findHelper: name => findNativeHelper(app, name),
    getPreferredLanguages: () => app.getPreferredSystemLanguages(),
  },
  fetch: (url, init) => net.fetch(url, init),
  microphone: {
    record: (options) => {
      const window = windowManager.getMainWindow();
      if (!window) throw new Error('Open a HackDesk window first.');
      return recordMicrophone(window.webContents, options);
    },
  },
  processes: {
    start: (script, { name, env }) => (
      utilityProcess.fork(resolve(__dirname, script), [], { serviceName: name, env: { ...process.env, ...env } as Record<string, string> })
    ),
  },
  data: plugins.data,
  hackmd: hackmd.api,
  listFolders: async () => {
    const settings = await readStoredSettings();
    const open = getActiveLocalVault(settings);
    return open ? [open, ...settings.localVault.vaults.filter(vault => vault.id !== open.id)] : [];
  },
  files: {
    trash: path => shell.trashItem(path),
    show: path => shell.showItemInFolder(path),
    // Electron turns this into the system's own format for copied files.
    copy: paths => clipboard.write([new ClipboardItem({ 'text/uri-list': paths.map(path => pathToFileURL(path).href).join('\r\n') })]),
    open: async (path) => {
      const problem = await shell.openPath(path);
      if (problem) throw new Error(problem);
    },
  },
  log: (message, error) => writeLog('plugins', message, error, 'warn'),
});
const { vault } = builtInPlugins;

const pathOpener = createPathOpener({
  readVaults: async () => (await readStoredSettings()).localVault.vaults,
  readFolderId: vault.getWorkspace,
  findNote: async (folder, relativePath) => {
    const { workspace, notes } = await vault.list(folder);
    const note = notes.find(candidate => candidate.path === relativePath);
    return note ? { vaultId: workspace, noteId: note.id } : null;
  },
  defaultApp: Boolean(process.defaultApp),
  // The window in front opens it; a folder that is no vault yet waits for the user to confirm it there.
  open: target => windowManager.sendCommandToMainWindow({ type: 'app:open-path', target }),
  refuse: (message) => {
    windowManager.showAndFocusMainWindow();
    return dialog.showMessageBox({ type: 'warning', message, buttons: ['OK'] });
  },
  log: (message, error) => writeLog('main', message, error, error ? 'warn' : 'info'),
});

// macOS hands over files and folders (open -a, Finder's Open With, the dock icon) as open-file
// events, the first ones before the app is ready.
app.on('open-file', (event, path) => {
  event.preventDefault();
  pathOpener.openPaths([path]);
});

function showWindow() {
  writeLog('main', 'second instance requested focus');
  windowManager.showAndFocusMainWindow();
}

function toggleQuickHackOrShowWindow() {
  if (!isQuickHackOn()) return showWindow();
  writeLog('main', 'second instance requested Quick Hack');
  windowManager.togglePopup(quickHack);
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  writeLog('main', 'second instance exiting');
  app.quit();
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    if (pathOpener.openCommandLine(argv, workingDirectory)) return;
    if (!startupComplete) {
      // Opened by hand while a login launch still waits for the tray: open the window now.
      windowRequestedDuringStartup = true;
      return;
    }
    // A desktop keyboard shortcut bound to `hackdesk --quick-capture` acts like the global hotkey,
    // which a Wayland desktop without the GlobalShortcuts portal (GNOME 46) cannot give apps.
    if (argv.includes('--quick-capture')) void pluginsFollowed.then(toggleQuickHackOrShowWindow);
    else showWindow();
  });
}

/**
 * Rebuilds every native menu from the latest settings and window list. macOS draws one global
 * menu bar, so it shows the focused window checked; Linux and Windows draw the bar inside each
 * window, so each window gets its own copy with itself checked.
 */
function rebuildMenus() {
  if (!latestMenuSettings) return;
  const settings = latestMenuSettings;
  const baseOptions = {
    sendCommand: (command, sourceWindow?: BrowserWindow | null) => (
      windowManager.sendCommandToWindow(command, sourceWindow)
    ),
    shortcuts: settings.shortcuts ?? {},
    closeWindow: (target?: BrowserWindow | null) => windowManager.closeMainWindow(target ?? undefined),
    newWindow: () => windowManager.newMainWindow(),
    ignoresShortcuts: window => window !== null && window === windowManager.getPopupWindow(),
    focusWindow: (target: BrowserWindow) => windowManager.focusMainWindow(target),
    characterShortcutsEnabled: settings.keyboardNavigation?.characterShortcutsEnabled ?? true,
  } satisfies Partial<ApplicationMenuOptions>;

  if (process.platform === 'darwin') {
    const windows = windowManager.getMainWindows().map((window) => ({
      window,
      title: window.getTitle(),
      focused: window.isFocused(),
    }));
    createApplicationMenu({ ...baseOptions, windows });
    return;
  }

  // Windows without a menu of their own (Quick Hack, presentation) use the application menu.
  // Without one, Electron's default menu, with Reload and DevTools, would appear there instead.
  createApplicationMenu({
    ...baseOptions,
    windows: windowManager.getMainWindows().map((window) => ({ window, title: window.getTitle(), focused: false })),
  });
  for (const window of windowManager.getMainWindows()) {
    if (window.isDestroyed()) continue;
    const windows = windowManager.getMainWindows().map((candidate) => ({
      window: candidate,
      title: candidate.getTitle(),
      focused: candidate === window,
    }));
    attachWindowMenu(window, { ...baseOptions, windows });
  }
}

function openWorkspaceWindow(workspace: WindowWorkspaceScope) {
  windowManager.newMainWindow({ workspace });
}

function refreshMenus(settings: Pick<ElectronSafeSettings, 'shortcuts' | 'keyboardNavigation'>) {
  latestMenuSettings = settings;
  rebuildMenus();
}

const trayActions = {
  showMainWindow: () => windowManager.showAndFocusMainWindow(),
  runPluginCommand: createTrayCommandRunner({
    runInBackground: pluginHost.runInBackground,
    showWindow: () => windowManager.showAndFocusMainWindow(),
    runInWindow,
    showPopup: popup => { windowManager.showPopup(popup); },
    onError: ({ id, title }, error) => {
      writeLog('plugins', `${id} failed from the tray`, error, 'warn');
      showNotification({
        title: `${title} failed`,
        body: error instanceof Error ? error.message : String(error),
        onClick: () => windowManager.showAndFocusMainWindow(),
      });
    },
  }),
};

const getShortcut = (commandId: string) => (
  resolveWorkbenchShortcut(commandId as PluginCommandId, latestMenuSettings?.shortcuts) ?? 'none'
);
const listTrayMenuCommands = () => trayCommands.map(command => (
  command.popup ? { ...command, shortcut: getShortcut(command.id) } : command
));

function refreshTrayMenu() {
  if (tray) setApplicationTrayMenu(tray, trayActions, listTrayMenuCommands());
}

/** Makes the shortcuts that no main window handles follow the settings and which plugins are on. */
function applyShortcuts() {
  const actions = getActionsWithShortcut();
  windowManager.setPopupShortcuts(Object.fromEntries(actions.filter(({ inPopup }) => inPopup).map(({ id }) => [id, getShortcut(id)])));
  // At startup, the global ones and the tray wait until the main window is up.
  if (!startupComplete) return;
  setGlobalShortcuts(actions.filter(({ global }) => global).map(({ id }) => ({
    commandId: id,
    shortcut: getShortcut(id),
    // Pressed again while the popup is in front, it dismisses it, like Escape.
    onPressed: () => { windowManager.togglePopup(getBuiltInPopup(id)); },
  })));
  refreshTrayMenu();
}

/** Makes the menus and the plugins in this process follow which plugins are on. */
function followPlugins({ plugins: running, off }: RunningPlugins) {
  const builtIn = listBuiltInManifests(off);
  trayCommands = listTrayCommands([...builtIn, ...running.map(({ manifest }) => manifest)]);
  builtInPlugins.setOff(off);
  setPluginsWithActions(builtIn);
  windowManager.closePopupOf(off);
  rebuildMenus();
  applyShortcuts();
}

const showTrayHintOnce = createTrayHint({
  readSettings: async () => {
    const { tray: { hintShown } } = await readStoredSettings();
    return { hintShown, toggleShortcut: isQuickHackOn() ? getShortcut(quickHack.id) : 'none' };
  },
  markShown: () => updateStoredSettings({ tray: { hintShown: true } }),
  notify: (title, body) => {
    showNotification({ title, body, onClick: () => windowManager.showAndFocusMainWindow() });
  },
});

const trayBackground: TrayBackground = {
  hasTray: async () => Boolean(tray && !tray.isDestroyed()) && isTrayAvailable(),
  onStayedInBackground: () => {
    showTrayHintOnce().catch(error => writeLog('main', 'failed to show the tray hint', error, 'warn'));
  },
};

app.whenReady().then(async () => {
  registerRendererProtocol({ getPluginFile: plugins.getBuildFile, readImage: vault.readImage });
  authorizeHackmdImages(session.defaultSession, hackmd.getImageToken);
  const ipcHandlers = registerIpcHandlers(windowManager, {
    hackmd,
    builtInPlugins,
    plugins,
    pluginTools,
    pluginHost,
    onSettingsUpdated: (settings) => {
      refreshMenus(settings);
      applyShortcuts();
      if (settings.tray) windowManager.setKeepRunningInTray(settings.tray.keepRunning, trayBackground);
      if (settings.appIcon) setAppIcon(settings.appIcon);
      updateDockMenu(settings, openWorkspaceWindow);
    },
  });
  disposeIpcHandlers = ipcHandlers.dispose;
  finishSaves = ipcHandlers.finishSaves;
  noteOpener = ipcHandlers.noteOpener;
  windowManager.onMenuStateChanged(rebuildMenus);
  if (!await ensureReadableSettings()) {
    writeLog('main', 'quit from settings recovery; settings file left unchanged');
    app.quit();
    return;
  }
  const storedSettings = await readStoredSettings();
  ipcHandlers.applyStoredSettings(storedSettings);
  setAppIcon(storedSettings.appIcon);
  windowManager.setKeepRunningInTray(storedSettings.tray.keepRunning, trayBackground);
  refreshMenus(storedSettings);
  applyShortcuts();
  updateDockMenu(storedSettings, openWorkspaceWindow);
  // The tray comes first, so a launch at login that starts in the background has one to wait for.
  tray = createApplicationTray(trayActions, listTrayMenuCommands());
  const openedAtLogin = wasOpenedAtLogin(process.argv, { app });
  const startInBackground = await shouldStartInBackground({
    openedAtLogin,
    startInBackground: storedSettings.startup.startInBackground,
    keepRunningInTray: storedSettings.tray.keepRunning,
    waitForTray: () => waitForTray(trayBackground.hasTray, { stop: () => windowRequestedDuringStartup }),
  });
  if (openedAtLogin) writeLog('main', `opened at login; ${startInBackground ? 'started in the background' : 'opening a window'}`);
  if (!startInBackground || windowRequestedDuringStartup) windowManager.createMainWindow();
  startupComplete = true;
  // A plugin that is off must not take its global shortcut from other apps, not even for a moment.
  pluginsFollowed = plugins.startBackground().then(followPlugins).catch((error) => {
    writeLog('plugins', 'failed to read which plugins are on', error, 'error');
    applyShortcuts();
  });
  pathOpener.start(process.argv, process.cwd());
  await pluginsFollowed;
  if (app.commandLine.hasSwitch('quick-capture') && isQuickHackOn()) windowManager.showPopup(quickHack);
  refreshDesktopEntry().then((refreshed) => {
    if (refreshed) writeLog('main', 'pointed the applications menu entry at this AppImage');
  }, (error) => writeLog('main', 'failed to refresh the applications menu entry', error, 'warn'));
  refreshLinuxAutostart({ app }).then((refreshed) => {
    if (refreshed) writeLog('main', 'pointed the login item at this AppImage');
  }, (error) => writeLog('main', 'failed to refresh the login item', error, 'warn'));

  app.on('activate', () => {
    windowManager.handleAppActivation();
  });
}).catch((error) => {
  writeLog('main', 'failed to start app', error, 'error');
  console.error(error);
  app.quit();
});

// Linux and Windows quit here, unless HackDesk stays in the tray; macOS keeps running.
app.on('window-all-closed', () => {
  windowManager.handleAllWindowsClosed();
});

app.on('before-quit', (event) => {
  windowManager.handleBeforeQuit(event);
});

const waitForSaves = createQuitWait({ getWork: () => finishSaves(), quit: () => app.quit() });

app.on('will-quit', (event) => {
  if (waitForSaves(event)) return;
  pluginHost.dispose();
  builtInPlugins.stop();
  plugins.dispose();
  disposeIpcHandlers?.();
  disposeIpcHandlers = null;
  setGlobalShortcuts([]);
});

export function getTrayForTesting() {
  return tray;
}
