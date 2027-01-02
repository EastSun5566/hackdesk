import { app, BrowserWindow, nativeTheme, screen } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import type {
  HackDeskCommandPaletteCommand,
  NewWindowInput,
  PresentationDeck,
  PresentedDeck,
  QuickCaptureState,
  QuickCaptureSubmissionAck,
  QuickCaptureSubmitResult,
  WindowControlAction,
  WindowPresentationState,
} from '../../../src/lib/electron-api';
import type { AgentRequestAck } from '../../../src/lib/agent-bridge';
import { matchShortcutConfig } from '../../../src/lib/keyboard-shortcuts';
import { DEFAULT_QUICK_CAPTURE_PIN_SHORTCUT } from '../../../src/lib/quick-capture-shortcuts';
import { WINDOW_TRANSLUCENCY_MATERIALS, type WindowTranslucency } from '../../../src/lib/window-translucency';
import { appendWindowWorkspaceToUrl } from '../../../src/lib/window-workspace';
import { getRendererEntryUrl, getRendererRouteUrl } from './paths';
import { openExternalUrl } from './url-policy';
import { getAppIconPath } from './app-icon';
import { isE2EBackgroundRun } from './e2e-background-windows';
import { ELECTRON_CHANNELS } from '../shared/channels';
import { exportDebugLogs, writeLog } from './logging';
import { showMessageBox } from './message-box';
import { isRecording } from './microphone';
import { isTrustedRendererUrl } from './renderer-url';
import { onceReadyToShow } from './show-when-ready';

/**
 * What the app's own renderer may use: installed font names, for the Appearance font picker, and the
 * microphone in a window that is recording. Every other permission, and every other origin, stays denied.
 */
export function isGrantedRendererPermission(permission: string, url: string | undefined, media?: { types: readonly string[]; isRecording: boolean }) {
  if (!url || !isTrustedRendererUrl(url)) return false;
  if (permission === 'local-fonts') return true;
  return permission === 'media' && Boolean(media?.isRecording) && media!.types.length > 0 && media!.types.every(type => type === 'audio');
}
import { createUnresponsiveSampler } from './unresponsive-sampler';
import { centerInWorkArea, mainWindowMinimumSize, quickCaptureBounds } from './window-geometry';
import { persistWindowState, readWindowState } from './window-state';

const PRESENTATION_BACKGROUND_COLOR = '#191919';
const WINDOW_BACKGROUND_COLOR = process.platform === 'darwin' ? '#00000000' : '#fdfdfd';
const DEFAULT_WINDOW_SIZE = { width: 1180, height: 760 };
const QUICK_CAPTURE_SIZE = { width: 480, height: 320 };
const QUICK_CAPTURE_PRESENTATION_TIMEOUT_MS = 1000;
const QUICK_CAPTURE_SUBMISSION_TIMEOUT_MS = 15_000;
const AGENT_REQUEST_TIMEOUT_MS = 10_000;
const SLOW_AGENT_REQUESTS_MS: Partial<Record<AgentRequestAck['type'], number>> = {
  // A command can wait for the user to pick something.
  'agent:run-command': 10 * 60_000,
  // Longer than the window waits for a note or a workspace to show, so it can say what went wrong. Some then wait for HackMD.
  'agent:run-action': 45_000,
};

// Channels only the Quick Hack and presentation windows may call; the main window may call the rest.
const QUICK_CAPTURE_CHANNELS = new Set<string>([
  ELECTRON_CHANNELS.appSubmitQuickCapture,
  ELECTRON_CHANNELS.appHideQuickCapture,
  ELECTRON_CHANNELS.appGetQuickCaptureState,
  ELECTRON_CHANNELS.appSetQuickCapturePinned,
]);
const PRESENTATION_CHANNELS = new Set<string>([
  ELECTRON_CHANNELS.appGetPresentation,
  ELECTRON_CHANNELS.appClosePresentation,
  ELECTRON_CHANNELS.appTogglePresentationFullScreen,
]);

const RENDERER_PLATFORM_OVERRIDES = new Set(['darwin', 'linux', 'win32']);

/**
 * Unpackaged dev/screenshot runs can set HACKDESK_RENDERER_PLATFORM to preview another OS's title
 * bar chrome and shortcut labels without switching machines. Packaged builds ignore the variable.
 */
function getRendererPlatformOverride(): string | null {
  if (app.isPackaged) return null;
  const candidate = process.env.HACKDESK_RENDERER_PLATFORM;
  return candidate && RENDERER_PLATFORM_OVERRIDES.has(candidate) ? candidate : null;
}

function presentationStateOf(window: BrowserWindow | null | undefined): WindowPresentationState {
  return {
    fullScreen: window?.isFullScreen() ?? false,
    maximized: window?.isMaximized() ?? false,
  };
}

type QuickCaptureKeyInput = Pick<Electron.Input, 'type' | 'key' | 'meta' | 'control' | 'alt' | 'shift'>;

/**
 * Keys the Quick Hack popup handles itself: bold, italic and the pin shortcut. The application menu
 * also serves the popup, so without this its accelerators, such as Toggle Sidebar on Mod+B, would
 * fire too.
 */
export function isQuickCaptureOwnedShortcut(
  input: QuickCaptureKeyInput,
  pinShortcut: string = DEFAULT_QUICK_CAPTURE_PIN_SHORTCUT,
  platform: NodeJS.Platform = process.platform,
) {
  if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return false;
  const press = {
    key: input.key ?? '',
    altKey: input.alt,
    ctrlKey: input.control,
    metaKey: input.meta,
    shiftKey: input.shift,
  };
  return ['mod+b', 'mod+i', pinShortcut].some(config => matchShortcutConfig(config, press, platform));
}

/** A command the main window must answer; its `requestId` matches the answer to the request. */
type MainWindowRequestCommand = Extract<HackDeskCommandPaletteCommand, { requestId: string }>;
type MainWindowRequestType = MainWindowRequestCommand['type'];
/** The answer the renderer sends back for each kind of request. */
type MainWindowRequestAcks = {
  'quick-capture:create-draft': QuickCaptureSubmissionAck;
  'agent:editor-snapshot': Extract<AgentRequestAck, { type: 'agent:editor-snapshot' }>;
  'agent:list-problems': Extract<AgentRequestAck, { type: 'agent:list-problems' }>;
  'agent:run-action': Extract<AgentRequestAck, { type: 'agent:run-action' }>;
  'agent:open-tab': Extract<AgentRequestAck, { type: 'agent:open-tab' }>;
  'agent:start-plugin': Extract<AgentRequestAck, { type: 'agent:start-plugin' }>;
  'agent:run-command': Extract<AgentRequestAck, { type: 'agent:run-command' }>;
};
export type AgentRequestType = AgentRequestAck['type'];
export type AgentRequestOutcome<T extends AgentRequestType> =
  | { status: 'answered'; ack: MainWindowRequestAcks[T] }
  | { status: 'timed-out' }
  | { status: 'no-window' };
/** What the caller supplies for a request; the type, id and expiry are added when it is sent. */
type MainWindowRequestInput<T extends MainWindowRequestType> = Omit<Extract<MainWindowRequestCommand, { type: T }>, 'type' | 'requestId' | 'expiresAt'>;
type MainWindowRequestOutcome<TAck> =
  | { status: 'answered'; ack: TAck }
  | { status: 'timed-out' }
  | { status: 'cancelled' };
type PendingMainWindowRequest = {
  type: MainWindowRequestType;
  settle: (outcome: MainWindowRequestOutcome<unknown>) => void;
  timeout: NodeJS.Timeout;
};

/** How the app stays running once nothing is on screen (Windows and Linux, when the setting is on). */
export type TrayBackground = {
  /** Whether a tray icon is there to bring HackDesk back; without one the app quits as before. */
  hasTray: () => Promise<boolean>;
  /** Called each time the app stays running with nothing on screen. */
  onStayedInBackground: () => void;
};

export class WindowManager {
  private mainWindows = new Set<BrowserWindow>();
  private mainWindowFocusOrder: BrowserWindow[] = [];
  private pendingCloseByWindow = new Map<BrowserWindow, {
    source: import('../../../src/lib/electron-api').HackDeskCloseRequestSource;
    timeout: NodeJS.Timeout | null;
  }>();
  /** Windows whose page listens for close requests. One that is still loading would miss them. */
  private listeningForClose = new WeakSet<BrowserWindow>();
  private quickCaptureWindow: BrowserWindow | null = null;
  private presentationWindow: BrowserWindow | null = null;
  private presentationDeck: PresentationDeck | null = null;
  private presentationFullScreen = false;
  /** Full-screen switches asked of macOS whose end it has not reported yet. */
  private presentationFullScreenSwitches = 0;
  private recoveryDialogs = new Set<BrowserWindow>();
  private allowAppQuit = false;
  private activationMode: 'regular' | 'accessory' = 'regular';
  private pendingMainWindowCommands: HackDeskCommandPaletteCommand[] = [];
  private pendingMainWindowRequests = new Map<string, PendingMainWindowRequest>();
  /** The main window that had focus when Quick Hack opened; dismissing Quick Hack returns to it. */
  private quickCaptureOpener: BrowserWindow | null = null;
  private quickCapturePresentationInProgress = false;
  private quickCapturePresentationTimeout: NodeJS.Timeout | null = null;
  /** The Keep open setting: whether each Quick Hack opening starts pinned. */
  private quickCaptureKeepOpen = false;
  /** Pinned keeps the popup open after a capture; it lasts until the popup is dismissed. */
  private quickCapturePinned = false;
  /** The Pin Quick Hack shortcut from Settings, which the popup and its menu handling both follow. */
  private quickCapturePinShortcut = DEFAULT_QUICK_CAPTURE_PIN_SHORTCUT;
  /** Windows and Linux: the Keep running in the tray setting. */
  private keepRunningInTray = false;
  private trayBackground: TrayBackground | null = null;
  /** The tray check under way once nothing is on screen; a second request waits for the same one. */
  private trayBackgroundCheck: Promise<void> | null = null;

  getMainWindow() {
    const focused = BrowserWindow.getFocusedWindow();
    if (focused && !focused.isDestroyed() && this.mainWindows.has(focused)) {
      return focused;
    }
    for (let index = this.mainWindowFocusOrder.length - 1; index >= 0; index -= 1) {
      const window = this.mainWindowFocusOrder[index];
      if (window && !window.isDestroyed() && this.mainWindows.has(window)) {
        return window;
      }
    }
    return null;
  }

  getMainWindows() {
    const windows: BrowserWindow[] = [];
    for (const window of this.mainWindows) {
      if (!window.isDestroyed()) {
        windows.push(window);
      }
    }
    return windows;
  }

  private menuStateListeners = new Set<() => void>();
  /** The theme's page background, which the window paints until the page loads (and, opaque, behind it). */
  private themeBackground: string | null = null;
  private themeSource: 'dark' | 'light' | 'system' = 'system';
  private translucency: WindowTranslucency = 'off';

  /** Rebuild native menus when windows open, close, focus or retitle. */
  onMenuStateChanged(listener: () => void) {
    this.menuStateListeners.add(listener);
    return () => {
      this.menuStateListeners.delete(listener);
    };
  }

  private emitMenuStateChanged() {
    for (const listener of this.menuStateListeners) {
      listener();
    }
  }

  getMainWindowForWebContents(webContents: Electron.WebContents) {
    for (const window of this.mainWindows) {
      if (!window.isDestroyed() && window.webContents === webContents) {
        return window;
      }
    }
    return null;
  }

  sendToAllMainWindows(channel: string, ...payload: unknown[]) {
    for (const window of this.getMainWindows()) {
      if (!window.webContents.isDestroyed()) {
        window.webContents.send(channel, ...payload);
      }
    }
  }

  getTargetWindow() {
    const focusedWindow = BrowserWindow.getFocusedWindow() ?? this.getMainWindow();
    return focusedWindow && !focusedWindow.isDestroyed() ? focusedWindow : null;
  }

  getPresentationWindow() {
    return this.presentationWindow && !this.presentationWindow.isDestroyed() ? this.presentationWindow : null;
  }

  getQuickCaptureWindow() {
    return this.quickCaptureWindow && !this.quickCaptureWindow.isDestroyed() ? this.quickCaptureWindow : null;
  }

  isQuickCaptureActive() {
    const window = this.getQuickCaptureWindow();
    return this.quickCapturePresentationInProgress
      || Boolean(window?.isVisible() || window?.isFocused());
  }

  handleAppActivation() {
    if (this.isQuickCaptureActive()) {
      return;
    }

    this.showAndFocusMainWindow();
  }

  closeMainWindow(target?: BrowserWindow | null) {
    (target ?? this.getMainWindow())?.close();
  }

  /** Opens a fresh main window next to the focused one. Every window runs the same app. */
  newMainWindow(input: NewWindowInput = {}) {
    const entryUrl = getRendererEntryUrl();
    const window = this.createMainWindow({
      showOnReady: false,
      initialUrl: input.workspace ? appendWindowWorkspaceToUrl(entryUrl, input.workspace) : entryUrl,
    });
    onceReadyToShow(window, () => {
      if (window.isDestroyed()) return;
      window.show();
      window.focus();
    });
    return window;
  }

  sendCommand(command: HackDeskCommandPaletteCommand) {
    this.getTargetWindow()?.webContents.send(ELECTRON_CHANNELS.appCommand, command);
  }

  sendCommandToMainWindow(command: HackDeskCommandPaletteCommand, options: { focus?: boolean } = {}) {
    const focus = options.focus ?? true;
    // Only macOS keeps a hidden window in the background. Elsewhere a window opened to take a
    // request shows, so nothing is left running off screen whatever the window answers.
    const window = this.getMainWindow() ?? this.createMainWindow({ showOnReady: focus || process.platform !== 'darwin' });
    if (focus) {
      this.showAndFocusMainWindow();
    }

    this.dispatchCommandToWindow(window, command);
  }

  /** Sends a command to the window the user looks at. False when that is none of HackDesk's. */
  sendCommandToWindowInFront(command: HackDeskCommandPaletteCommand) {
    const window = this.getMainWindows().find((candidate) => candidate.isFocused());
    if (!window) return false;
    this.dispatchCommandToWindow(window, command);
    return true;
  }

  /** Sends a menu command to the window whose menu was clicked, falling back to the focused one. */
  sendCommandToWindow(command: HackDeskCommandPaletteCommand, sourceWindow?: BrowserWindow | null) {
    const window = sourceWindow && !sourceWindow.isDestroyed() && this.mainWindows.has(sourceWindow)
      ? sourceWindow
      : this.getMainWindow() ?? this.createMainWindow({ showOnReady: true });

    this.dispatchCommandToWindow(window, command);
  }

  private dispatchCommandToWindow(window: BrowserWindow, command: HackDeskCommandPaletteCommand) {
    if (window.webContents.isLoading()) {
      this.pendingMainWindowCommands.push(command);
      return;
    }

    if (this.canDispatchMainWindowCommand(command)) {
      window.webContents.send(ELECTRON_CHANNELS.appCommand, command);
    }
  }

  focusMainWindow(target: BrowserWindow) {
    if (target.isDestroyed() || !this.mainWindows.has(target)) {
      return;
    }

    if (target.isMinimized()) {
      target.restore();
    }

    target.show();
    target.focus();
  }

  setThemeSurface(background: string, source?: 'dark' | 'light' | 'system') {
    this.themeBackground = background;
    if (source) this.themeSource = source;
    this.applyWindowSurfaces();
  }

  /** Appearance > Translucency, one setting for every window (it is kept per computer). */
  setWindowTranslucency(level: WindowTranslucency) {
    this.translucency = level;
    this.applyWindowSurfaces();
  }

  /**
   * A translucent window (macOS only) stays transparent, whatever the theme's background, so its
   * vibrancy material shows through the page, and takes the level's material. The material follows
   * the window's appearance, so the app's theme setting decides it while translucency is on; off,
   * the system does, as before.
   */
  private applyWindowSurfaces() {
    const material = process.platform === 'darwin' && this.translucency !== 'off'
      ? WINDOW_TRANSLUCENCY_MATERIALS[this.translucency]
      : null;
    if (process.platform === 'darwin') nativeTheme.themeSource = material ? this.themeSource : 'system';
    for (const window of this.getMainWindows()) {
      if (window.isDestroyed()) continue;
      if (material) {
        window.setVibrancy(material);
        window.setBackgroundColor('#00000000');
      } else if (this.themeBackground) {
        window.setBackgroundColor(this.themeBackground);
      }
    }
  }

  setMenuShortcutsIgnored(ignore: boolean) {
    this.getTargetWindow()?.webContents.setIgnoreMenuShortcuts(ignore);
  }

  getWindowPresentationState() {
    return presentationStateOf(this.getMainWindow());
  }

  getWindowPresentationStateForSender(sender: Electron.WebContents) {
    return presentationStateOf(this.getMainWindowForWebContents(sender));
  }

  /** The renderer's own window controls, on Linux and Windows. Closing asks about unsaved notes as usual. */
  controlWindowForSender(sender: Electron.WebContents, action: WindowControlAction) {
    const window = this.getMainWindowForWebContents(sender);
    if (!window || window.isDestroyed()) return;
    if (action === 'minimize') {
      window.minimize();
    } else if (action === 'toggle-maximize') {
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    } else {
      window.close();
    }
  }

  /** The window's page listens for close requests from now on, and gets the one made while it was loading. */
  listenForCloseForSender(sender: Electron.WebContents) {
    const window = this.getMainWindowForWebContents(sender);
    if (!window) return;
    this.listeningForClose.add(window);
    const pending = this.pendingCloseByWindow.get(window);
    if (pending) this.sendCloseRequest(window, pending.source);
  }

  confirmCloseForSender(sender: Electron.WebContents) {
    this.confirmClose(this.getMainWindowForWebContents(sender));
  }

  cancelCloseForSender(sender: Electron.WebContents) {
    this.cancelClose(this.getMainWindowForWebContents(sender));
  }

  holdCloseForSender(sender: Electron.WebContents) {
    this.holdClose(this.getMainWindowForWebContents(sender));
  }

  confirmClose(target?: BrowserWindow | null) {
    const window = target ?? this.getMainWindow();
    if (!window) {
      return;
    }
    const pending = this.pendingCloseByWindow.get(window);
    this.clearPendingCloseTimeout(window);
    if (!pending) {
      return;
    }

    const source = pending.source;
    writeLog('main', 'renderer confirmed close', { source });
    if (source === 'app-quit') {
      this.confirmAppQuitForWindow(window);
    } else {
      this.pendingCloseByWindow.delete(window);
      window.destroy();
    }
  }

  /**
   * One window has answered an app quit. The app quits once no other window is still asking
   * about its unsaved changes; a clean window answers at once, so quitting on the first answer
   * would close a window whose question is still open.
   */
  private confirmAppQuitForWindow(window: BrowserWindow) {
    this.pendingCloseByWindow.delete(window);
    if (this.hasPendingAppQuit()) {
      writeLog('main', 'waiting for other windows to confirm app quit');
      return;
    }
    this.allowAppQuit = true;
    app.quit();
  }

  private hasPendingAppQuit() {
    for (const [candidate, pending] of this.pendingCloseByWindow) {
      if (pending.source === 'app-quit' && !candidate.isDestroyed() && this.mainWindows.has(candidate)) return true;
    }
    return false;
  }

  /** A window kept its unsaved changes: the whole app quit stops, and later answers are ignored. */
  private abandonAppQuit() {
    for (const [candidate, pending] of [...this.pendingCloseByWindow]) {
      if (pending.source !== 'app-quit') continue;
      this.clearPendingCloseTimeout(candidate);
      this.pendingCloseByWindow.delete(candidate);
    }
  }

  /**
   * The window has the close request and is asking the user about unsaved changes. The timeout
   * guards against a window that never answers, not a person reading the question, so it stops.
   */
  holdClose(target?: BrowserWindow | null) {
    const window = target ?? this.getMainWindow();
    if (!window || !this.pendingCloseByWindow.has(window)) return;
    this.clearPendingCloseTimeout(window);
    writeLog('main', 'renderer is confirming close with the user');
  }

  cancelClose(target?: BrowserWindow | null) {
    const window = target ?? this.getMainWindow();
    if (!window) return;
    this.clearPendingCloseTimeout(window);
    writeLog('main', 'renderer cancelled window close');
    if (this.pendingCloseByWindow.get(window)?.source === 'app-quit') {
      this.abandonAppQuit();
    } else {
      this.pendingCloseByWindow.delete(window);
    }
  }

  handleBeforeQuit(event: Electron.Event) {
    if (this.allowAppQuit) {
      return;
    }

    const windows = this.getMainWindows();
    if (windows.length === 0) {
      this.allowAppQuit = true;
      return;
    }

    event.preventDefault();
    for (const window of windows) {
      this.sendCloseRequest(window, 'app-quit');
    }
  }

  isTrustedIpcSender(event: Electron.IpcMainInvokeEvent, channel: string) {
    if (event.senderFrame !== event.sender.mainFrame || !isTrustedRendererUrl(event.senderFrame.url)) {
      return false;
    }
    if (event.sender === this.getQuickCaptureWindow()?.webContents) {
      return QUICK_CAPTURE_CHANNELS.has(channel);
    }
    if (event.sender === this.getPresentationWindow()?.webContents) {
      return PRESENTATION_CHANNELS.has(channel);
    }
    return this.getMainWindowForWebContents(event.sender) !== null
      && !QUICK_CAPTURE_CHANNELS.has(channel)
      && !PRESENTATION_CHANNELS.has(channel);
  }

  isMainWindowFocused() {
    return this.getMainWindows().some((window) => window.isFocused());
  }

  /** `webContentsId` names a window; without it, or once that window is closed, it is the last one used. */
  showAndFocusMainWindow(webContentsId?: number) {
    this.setActivationMode('regular');
    const existingWindow = this.getMainWindows().find((window) => window.webContents.id === webContentsId)
      ?? this.getMainWindow();
    if (!existingWindow) {
      const window = this.createMainWindow({ showOnReady: false });
      onceReadyToShow(window, () => {
        if (window.isDestroyed()) return;
        window.show();
        window.focus();
      });
      return;
    }

    const window = existingWindow;

    if (window.isMinimized()) {
      window.restore();
    }

    window.show();
    window.focus();
  }

  /** Windows and Linux: whether closing the last window leaves the app running in the tray. */
  setKeepRunningInTray(keepRunning: boolean, background: TrayBackground) {
    this.keepRunningInTray = keepRunning;
    this.trayBackground = background;
  }

  /** Electron saw every window close; on Windows and Linux the app quits unless it stays in the tray. */
  handleAllWindowsClosed() {
    this.quitWhenNothingIsShown();
  }

  private isNothingShown() {
    if (process.platform === 'darwin' || this.allowAppQuit || this.mainWindows.size > 0) return false;
    // A Quick Hack still on its way to the screen counts as shown.
    return !this.isQuickCaptureActive() && !this.getPresentationWindow();
  }

  /**
   * Linux and Windows quit when the last window closes, unless Keep running in the tray is on and
   * there is a tray to come back from. A dismissed Quick Hack is only hidden, so once it has opened,
   * Electron no longer sees every window closed: without this the app would keep running with
   * nothing on screen, and on desktops without a tray, nothing to quit from.
   */
  private quitWhenNothingIsShown() {
    if (!this.isNothingShown()) return;
    const background = this.trayBackground;
    if (!this.keepRunningInTray || !background) {
      writeLog('main', 'no window left on screen, quitting');
      app.quit();
      return;
    }
    if (this.trayBackgroundCheck) return;
    this.trayBackgroundCheck = background.hasTray().catch(() => false).then((hasTray) => {
      this.trayBackgroundCheck = null;
      // A window may have opened, or the user quit, while the check ran.
      if (!this.isNothingShown()) return;
      if (!hasTray) {
        writeLog('main', 'no window left on screen and no tray to come back from, quitting');
        app.quit();
        return;
      }
      writeLog('main', 'no window left on screen, staying in the tray');
      background.onStayedInBackground();
    });
  }

  private setActivationMode(mode: 'regular' | 'accessory') {
    if (process.platform !== 'darwin' || this.activationMode === mode || this.allowAppQuit) {
      return;
    }

    app.setActivationPolicy(mode);
    this.activationMode = mode;
  }

  showQuickCaptureWindow() {
    const existingWindow = this.getQuickCaptureWindow();
    if (existingWindow?.isFocused()) {
      existingWindow.show();
      existingWindow.focus();
      return existingWindow;
    }

    const mainWindow = this.getMainWindow();
    this.quickCaptureOpener = mainWindow?.isFocused() ? mainWindow : null;
    this.beginQuickCapturePresentation();
    if (process.platform === 'darwin') {
      if (!this.quickCaptureOpener) {
        mainWindow?.hide();
      }
      app.show();
      if (!this.quickCaptureOpener) {
        mainWindow?.hide();
      }
    }

    if (existingWindow) {
      existingWindow.show();
      existingWindow.focus();
      return existingWindow;
    }

    const isMac = process.platform === 'darwin';
    const workArea = this.getQuickCaptureWorkArea();
    const bounds = quickCaptureBounds(QUICK_CAPTURE_SIZE, workArea);

    const window = new BrowserWindow({
      ...bounds,
      minWidth: Math.min(360, bounds.width),
      minHeight: Math.min(220, bounds.height),
      show: false,
      title: 'Quick Hack',
      titleBarStyle: isMac ? 'hiddenInset' : 'default',
      // Linux and Windows: the app menu bar stays hidden until Alt, as in the main window.
      autoHideMenuBar: true,
      trafficLightPosition: isMac ? { x: 14, y: 12 } : undefined,
      alwaysOnTop: true,
      backgroundColor: WINDOW_BACKGROUND_COLOR,
      fullscreenable: false,
      maximizable: false,
      minimizable: false,
      resizable: false,
      icon: getAppIconPath(),
      webPreferences: {
        preload: join(__dirname, 'quick-capture-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
      },
    });
    this.quickCaptureWindow = window;
    this.configureWindowPolicy(window);
    const rendererUrl = getRendererRouteUrl('/quick-capture');
    this.configureWindowRecovery(window, rendererUrl, 'Quick Hack');

    onceReadyToShow(window, () => {
      if (window.isDestroyed()) return;
      window.show();
      window.focus();
    });
    window.on('focus', () => {
      this.completeQuickCapturePresentation();
    });
    window.webContents.on('before-input-event', (event, input) => {
      window.webContents.setIgnoreMenuShortcuts(isQuickCaptureOwnedShortcut(input, this.quickCapturePinShortcut));
      if (process.platform === 'darwin' && input.type === 'keyDown'
        && input.key?.toLowerCase() === 'q' && input.meta
        && !input.alt && !input.control && !input.shift) {
        event.preventDefault();
        app.quit();
      }
    });
    window.on('close', (event) => {
      if (this.allowAppQuit) {
        return;
      }

      event.preventDefault();
      this.hideQuickCaptureWindow();
    });
    window.on('closed', () => {
      this.completeQuickCapturePresentation();
      if (this.quickCaptureWindow === window) {
        this.quickCaptureWindow = null;
      }
      this.cancelMainWindowRequests('quick-capture:create-draft');
    });

    void window.loadURL(rendererUrl).catch(error => writeLog('renderer', 'Quick Hack load failed', error, 'error'));
    return window;
  }

  /** The Quick Hack hotkey: dismisses the popup while it is in front, otherwise opens or focuses it. */
  toggleQuickCaptureWindow() {
    const existingWindow = this.getQuickCaptureWindow();
    if (existingWindow?.isVisible() && existingWindow.isFocused()) {
      this.hideQuickCaptureWindow();
      return null;
    }

    return this.showQuickCaptureWindow();
  }

  getQuickCaptureState(): QuickCaptureState {
    return { pinned: this.quickCapturePinned, pinShortcut: this.quickCapturePinShortcut };
  }

  private sendQuickCaptureState() {
    const contents = this.getQuickCaptureWindow()?.webContents;
    if (contents && !contents.isDestroyed()) {
      contents.send(ELECTRON_CHANNELS.appQuickCaptureStateChanged, this.getQuickCaptureState());
    }
  }

  setQuickCapturePinned(pinned: boolean): QuickCaptureState {
    if (this.quickCapturePinned !== pinned) {
      this.quickCapturePinned = pinned;
      this.sendQuickCaptureState();
    }
    return this.getQuickCaptureState();
  }

  /** Applies the Pin Quick Hack shortcut from Settings, also to a popup that is open now. */
  setQuickCapturePinShortcut(pinShortcut: string) {
    if (this.quickCapturePinShortcut === pinShortcut) return;
    this.quickCapturePinShortcut = pinShortcut;
    this.sendQuickCaptureState();
  }

  /** Applies the Keep open setting; a change also re-pins or unpins a popup that is open now. */
  setQuickCaptureKeepOpen(keepOpen: boolean) {
    if (this.quickCaptureKeepOpen === keepOpen) return;
    this.quickCaptureKeepOpen = keepOpen;
    this.setQuickCapturePinned(keepOpen);
  }

  hideQuickCaptureWindow() {
    this.completeQuickCapturePresentation();
    this.getQuickCaptureWindow()?.hide();
    // The pin covers one opening; the next one starts from the setting again.
    this.setQuickCapturePinned(this.quickCaptureKeepOpen);

    if (process.platform !== 'darwin') {
      this.quitWhenNothingIsShown();
      return;
    }

    const opener = this.quickCaptureOpener;
    if (opener && !opener.isDestroyed() && this.mainWindows.has(opener)) {
      this.setActivationMode('regular');
      if (opener.isMinimized()) opener.restore();
      opener.show();
      opener.focus();
      return;
    }

    app.hide();
  }

  submitQuickCapture(content: string): Promise<QuickCaptureSubmitResult> {
    if (!content.trim()) {
      return Promise.resolve({ accepted: false, error: 'Write something before capturing.' });
    }

    return new Promise((resolve) => {
      this.requestFromMainWindow('quick-capture:create-draft', { content }, QUICK_CAPTURE_SUBMISSION_TIMEOUT_MS, (outcome) => {
        if (outcome.status === 'cancelled') {
          resolve({ accepted: false, error: 'Quick Hack closed before HackDesk could create the draft. Your text is still saved.' });
          return;
        }

        if (outcome.status === 'timed-out') {
          resolve({ accepted: false, error: 'Quick Hack did not reach HackDesk. Your text is still here.' });
          this.showQuickCaptureWindow();
          return;
        }

        const { ack } = outcome;
        if (!ack.accepted) {
          resolve({ accepted: false, error: ack.error });
          this.showQuickCaptureWindow();
          return;
        }

        this.getMainWindow()?.webContents.session.flushStorageData();
        // Pinned, the popup stays for the next capture; the renderer clears the accepted text.
        if (!this.quickCapturePinned) {
          this.hideQuickCaptureWindow();
        }
        // With every window closed, the draft went to a hidden window. macOS keeps it in the
        // background; Linux and Windows have no background mode, so show where the draft went.
        if (process.platform !== 'darwin' && !this.getMainWindows().some(window => window.isVisible())) {
          this.showAndFocusMainWindow();
        }
        resolve({ accepted: true });
      });
    });
  }

  resolveQuickCaptureSubmission(ack: QuickCaptureSubmissionAck) {
    if (!this.answerMainWindowRequest('quick-capture:create-draft', ack.requestId, ack)) {
      writeLog('main', 'received unknown quick capture submission acknowledgement', {
        requestId: ack.requestId,
      }, 'warn');
    }
  }

  /**
   * Asks the main window in front to answer an agent bridge request, without showing or focusing it.
   * With no main window open, agents get `no-window` rather than a window opened behind the user's back.
   */
  requestForAgent<T extends AgentRequestType>(type: T, input: MainWindowRequestInput<T>, window = this.getMainWindow()): Promise<AgentRequestOutcome<T>> {
    if (!window || window.isDestroyed()) return Promise.resolve({ status: 'no-window' });
    return new Promise((resolve) => {
      this.requestFromMainWindow(type, input, SLOW_AGENT_REQUESTS_MS[type] ?? AGENT_REQUEST_TIMEOUT_MS, (outcome) => {
        resolve(outcome.status === 'cancelled' ? { status: 'no-window' } : outcome);
      }, window);
    });
  }

  resolveAgentRequest(ack: AgentRequestAck) {
    let answered: boolean;
    if (ack.type === 'agent:editor-snapshot') answered = this.answerMainWindowRequest(ack.type, ack.requestId, ack);
    else if (ack.type === 'agent:list-problems') answered = this.answerMainWindowRequest(ack.type, ack.requestId, ack);
    else if (ack.type === 'agent:open-tab') answered = this.answerMainWindowRequest(ack.type, ack.requestId, ack);
    else if (ack.type === 'agent:start-plugin') answered = this.answerMainWindowRequest(ack.type, ack.requestId, ack);
    else if (ack.type === 'agent:run-command') answered = this.answerMainWindowRequest(ack.type, ack.requestId, ack);
    else answered = this.answerMainWindowRequest(ack.type, ack.requestId, ack);
    if (!answered) {
      writeLog('main', 'received unknown agent request acknowledgement', { requestId: ack.requestId, type: ack.type }, 'warn');
    }
  }

  /**
   * Sends the main window a command it must answer, without focusing it. `settle` runs once: with
   * the answer, as timed out after `timeoutMs`, or as cancelled. A command still queued behind a
   * loading window when it times out is never delivered (canDispatchMainWindowCommand).
   */
  private requestFromMainWindow<T extends MainWindowRequestType>(
    type: T,
    input: MainWindowRequestInput<T>,
    timeoutMs: number,
    settle: (outcome: MainWindowRequestOutcome<MainWindowRequestAcks[T]>) => void,
    window?: BrowserWindow,
  ) {
    const requestId = randomUUID();
    const timeout = setTimeout(() => {
      if (this.pendingMainWindowRequests.delete(requestId)) settle({ status: 'timed-out' });
    }, timeoutMs);
    this.pendingMainWindowRequests.set(requestId, {
      type,
      settle: settle as PendingMainWindowRequest['settle'],
      timeout,
    });
    const command = { ...input, type, requestId, expiresAt: Date.now() + timeoutMs } as MainWindowRequestCommand;
    if (window) this.dispatchCommandToWindow(window, command);
    else this.sendCommandToMainWindow(command, { focus: false });
  }

  /** Settles the waiting request with the renderer's answer; false when none of that type waits under the id. */
  private answerMainWindowRequest<T extends MainWindowRequestType>(type: T, requestId: string, ack: MainWindowRequestAcks[T]) {
    const pending = this.pendingMainWindowRequests.get(requestId);
    if (pending?.type !== type) return false;
    clearTimeout(pending.timeout);
    this.pendingMainWindowRequests.delete(requestId);
    pending.settle({ status: 'answered', ack });
    return true;
  }

  private cancelMainWindowRequests(type: MainWindowRequestType) {
    for (const [requestId, pending] of this.pendingMainWindowRequests) {
      if (pending.type !== type) continue;
      clearTimeout(pending.timeout);
      this.pendingMainWindowRequests.delete(requestId);
      pending.settle({ status: 'cancelled' });
    }
  }

  /**
   * Presents a note in a window over the main one, the same size and place, so the slides fill the
   * app's window without taking over the screen. Full screen is the slides' own button (or F).
   * Presenting again shows the new deck.
   */
  showPresentationWindow(deck: PresentationDeck) {
    this.presentationDeck = deck;
    const existingWindow = this.getPresentationWindow();
    if (existingWindow) {
      // The reloaded slides start from the window as it is, full screen or not.
      this.presentationFullScreen = existingWindow.isFullScreen();
      existingWindow.webContents.reload();
      existingWindow.focus();
      return existingWindow;
    }

    const mainWindow = this.getMainWindow();
    // A main window in full screen has no place to cover; the presentation fills its display's work area instead.
    const bounds = mainWindow && !mainWindow.isFullScreen() && !mainWindow.isMinimized()
      ? mainWindow.getBounds()
      : (mainWindow ? screen.getDisplayMatching(mainWindow.getBounds()) : screen.getPrimaryDisplay()).workArea;
    const window = new BrowserWindow({
      ...bounds,
      show: false,
      title: deck.title || 'Presentation',
      autoHideMenuBar: true,
      backgroundColor: PRESENTATION_BACKGROUND_COLOR,
      icon: getAppIconPath(),
      webPreferences: {
        preload: join(__dirname, 'presentation-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
      },
    });
    this.presentationWindow = window;
    this.presentationFullScreen = false;
    this.presentationFullScreenSwitches = 0;
    this.configureWindowPolicy(window);
    const rendererUrl = getRendererRouteUrl('/present');
    this.configureWindowRecovery(window, rendererUrl, 'Presentation');

    const reportFullScreen = (fullScreen: boolean) => {
      if (this.presentationWindow !== window || window.isDestroyed()) return;
      // macOS runs a switch asked for during another one after it, and reports each as it ends.
      // Only the last one says where the slides end up; the earlier ones would undo F or Esc
      // pressed since, so Esc pressed next would switch again instead of closing the slides.
      if (this.presentationFullScreenSwitches > 0 && --this.presentationFullScreenSwitches > 0) return;
      this.presentationFullScreen = fullScreen;
      window.webContents.send(ELECTRON_CHANNELS.appPresentationFullScreenChanged, { fullScreen });
    };
    window.on('enter-full-screen', () => reportFullScreen(true));
    window.on('leave-full-screen', () => reportFullScreen(false));
    onceReadyToShow(window, () => {
      if (window.isDestroyed()) return;
      window.show();
      window.focus();
    });
    window.on('closed', () => {
      if (this.presentationWindow !== window) return;
      this.presentationWindow = null;
      this.presentationDeck = null;
      this.getMainWindow()?.focus();
      this.quitWhenNothingIsShown();
    });

    void window.loadURL(rendererUrl).catch(error => writeLog('renderer', 'Presentation load failed', error, 'error'));
    return window;
  }

  /** Puts the slides in or out of full screen; returns whether they are now full screen. */
  togglePresentationFullScreen() {
    const window = this.getPresentationWindow();
    if (!window) return false;
    const next = !this.presentationFullScreen;
    // The window's events confirm the switch later; the state asked for decides the next toggle,
    // so F or Esc pressed again before they arrive still steps the right way.
    this.presentationFullScreen = next;
    if (isE2EBackgroundRun()) {
      // Full screen opens a Space of its own and takes over the screen; background e2e runs only
      // report the change, so the slides' button and keys can still be checked.
      window.webContents.send(ELECTRON_CHANNELS.appPresentationFullScreenChanged, { fullScreen: next });
      return next;
    }
    if (process.platform === 'darwin') this.presentationFullScreenSwitches += 1;
    window.setFullScreen(next);
    return next;
  }

  getPresentationDeck(): PresentedDeck | null {
    return this.presentationDeck ? { ...this.presentationDeck, fullScreen: this.presentationFullScreen } : null;
  }

  closePresentationWindow() {
    this.getPresentationWindow()?.close();
  }

  createMainWindow(options: { showOnReady?: boolean; initialUrl?: string } = {}) {
    const showOnReady = options.showOnReady ?? true;
    const isMac = process.platform === 'darwin';
    const rendererUrl = options.initialUrl ?? getRendererEntryUrl();
    const workArea = screen.getPrimaryDisplay().workArea;
    const centeredFallback = centerInWorkArea(DEFAULT_WINDOW_SIZE, workArea);
    // Later windows cascade off the focused one; the first one restores the saved bounds.
    const anchor = this.getMainWindow();
    const anchorBounds = anchor && !anchor.isDestroyed() ? anchor.getBounds() : null;
    const anchorArea = anchorBounds ? screen.getDisplayMatching(anchorBounds).workArea ?? workArea : workArea;
    const fallbackBounds = anchorBounds ? {
      width: centeredFallback.width,
      height: centeredFallback.height,
      x: anchorBounds.x + 32 + 80 < anchorArea.x + anchorArea.width ? anchorBounds.x + 32 : anchorArea.x,
      y: anchorBounds.y + 32 + 80 < anchorArea.y + anchorArea.height ? anchorBounds.y + 32 : anchorArea.y,
    } : centeredFallback;
    const windowState = anchorBounds ? { bounds: fallbackBounds, isMaximized: false } : readWindowState(fallbackBounds);
    const minimumSize = mainWindowMinimumSize(screen.getDisplayMatching(windowState.bounds ?? fallbackBounds).workArea ?? workArea);

    const platformOverride = getRendererPlatformOverride();
    const window = new BrowserWindow({
      ...windowState.bounds,
      minWidth: minimumSize.width,
      minHeight: minimumSize.height,
      show: false,
      title: 'HackDesk',
      // Linux and Windows get no system frame: the renderer draws the window controls and opens the
      // menu from its own title bar.
      titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
      trafficLightPosition: isMac ? { x: 16, y: 12 } : undefined,
      backgroundColor: WINDOW_BACKGROUND_COLOR,
      vibrancy: isMac ? 'sidebar' : undefined,
      visualEffectState: isMac ? 'active' : undefined,
      icon: getAppIconPath(),
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        ...(platformOverride ? { additionalArguments: [`--hackdesk-renderer-platform=${platformOverride}`] } : {}),
      },
    });
    this.mainWindows.add(window);
    this.trackMainWindowFocus(window);
    this.emitMenuStateChanged();
    persistWindowState(window);
    const unresponsiveSampler = createUnresponsiveSampler(window, 'main');

    if (windowState.isMaximized) {
      window.maximize();
    }

    onceReadyToShow(window, () => {
      if (showOnReady && !window.isDestroyed()) {
        window.show();
      }
    });

    window.on('close', (event) => {
      this.handleCloseRequest(event, window);
    });

    window.on('enter-full-screen', () => {
      this.sendWindowPresentationState(window, { fullScreen: true });
    });

    window.on('leave-full-screen', () => {
      this.sendWindowPresentationState(window, { fullScreen: false });
    });

    window.on('maximize', () => {
      this.sendWindowPresentationState(window, { maximized: true });
    });

    window.on('unmaximize', () => {
      this.sendWindowPresentationState(window, { maximized: false });
    });

    window.on('focus', () => {
      this.trackMainWindowFocus(window);
    });

    window.on('page-title-updated', () => {
      this.emitMenuStateChanged();
    });

    window.on('closed', () => {
      this.mainWindows.delete(window);
      this.mainWindowFocusOrder = this.mainWindowFocusOrder.filter((candidate) => candidate !== window);
      this.clearPendingCloseTimeout(window);
      const wasAskingToQuit = this.pendingCloseByWindow.get(window)?.source === 'app-quit';
      this.pendingCloseByWindow.delete(window);
      // Only the window Quick Hack opened from forgets it; closing another window changes nothing.
      if (this.quickCaptureOpener === window) this.quickCaptureOpener = null;
      this.emitMenuStateChanged();
      // The last window an app quit waited for went away without answering: the others agreed.
      if (wasAskingToQuit && !this.allowAppQuit && !this.hasPendingAppQuit()) {
        this.allowAppQuit = true;
        app.quit();
        return;
      }
      if (this.mainWindows.size === 0 && !this.allowAppQuit) {
        this.setActivationMode('accessory');
      }
      this.quitWhenNothingIsShown();
    });

    this.configureWindowPolicy(window);

    window.webContents.on('context-menu', (event, params) => {
      if (params.isEditable || params.selectionText.trim()) {
        return;
      }

      event.preventDefault();
    });

    // A new page, as after a reload, doesn't listen yet.
    window.webContents.on('did-navigate', () => {
      this.listeningForClose.delete(window);
    });

    window.webContents.on('did-finish-load', () => {
      this.flushPendingMainWindowCommands(window);
    });

    window.webContents.on('render-process-gone', () => unresponsiveSampler.stopAndFlush());
    this.configureWindowRecovery(window, rendererUrl, 'HackDesk');
    window.on('unresponsive', () => {
      writeLog('renderer', 'main window became unresponsive', undefined, 'warn');
      unresponsiveSampler.start();
      void this.showRecoveryDialog(window, rendererUrl, 'HackDesk is not responding', 'You can wait, reload the app window, or export debug logs.', true);
    });
    window.on('responsive', () => {
      unresponsiveSampler.stopAndFlush();
      writeLog('renderer', 'main window became responsive');
    });

    void window.loadURL(rendererUrl).catch(error => writeLog('renderer', 'HackDesk load failed', error, 'error'));
    return window;
  }

  private trackMainWindowFocus(window: BrowserWindow) {
    this.mainWindowFocusOrder = this.mainWindowFocusOrder.filter((candidate) => candidate !== window);
    this.mainWindowFocusOrder.push(window);
    this.emitMenuStateChanged();
  }

  private flushPendingMainWindowCommands(target?: BrowserWindow) {
    const window = target ?? this.getMainWindow();
    if (!window || window.webContents.isDestroyed() || this.pendingMainWindowCommands.length === 0) {
      return;
    }

    const commands = this.pendingMainWindowCommands;
    this.pendingMainWindowCommands = [];
    for (const command of commands) {
      if (this.canDispatchMainWindowCommand(command)) {
        window.webContents.send(ELECTRON_CHANNELS.appCommand, command);
      }
    }
  }

  private sendWindowPresentationState(window: BrowserWindow, change: Partial<WindowPresentationState>) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      // The event's own value wins: the window may not report the new state yet while it fires.
      window.webContents.send(ELECTRON_CHANNELS.appWindowPresentationStateChanged, {
        ...presentationStateOf(window),
        ...change,
      });
    }
  }

  private canDispatchMainWindowCommand(command: HackDeskCommandPaletteCommand) {
    if (!('requestId' in command)) {
      return true;
    }

    return command.expiresAt > Date.now()
      && this.pendingMainWindowRequests.get(command.requestId)?.type === command.type;
  }

  private beginQuickCapturePresentation() {
    this.completeQuickCapturePresentation();
    this.quickCapturePresentationInProgress = true;
    this.quickCapturePresentationTimeout = setTimeout(() => {
      this.quickCapturePresentationInProgress = false;
      this.quickCapturePresentationTimeout = null;
    }, QUICK_CAPTURE_PRESENTATION_TIMEOUT_MS);
  }

  private completeQuickCapturePresentation() {
    this.quickCapturePresentationInProgress = false;
    if (this.quickCapturePresentationTimeout) {
      clearTimeout(this.quickCapturePresentationTimeout);
      this.quickCapturePresentationTimeout = null;
    }
  }

  private getQuickCaptureWorkArea() {
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    } catch {
      return screen.getPrimaryDisplay().workArea;
    }
  }

  private configureWindowPolicy(window: BrowserWindow) {
    const { session } = window.webContents;

    session.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const types = 'mediaTypes' in details ? details.mediaTypes ?? [] : [];
      if (isGrantedRendererPermission(permission, details.requestingUrl, { types, isRecording: isRecording(webContents) })) {
        callback(true);
        return;
      }
      writeLog('security', 'permission request denied', {
        permission,
        requestingUrl: details.requestingUrl,
        currentUrl: webContents.getURL(),
      }, 'warn');
      callback(false);
    });

    session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const media = { types: details.mediaType ? [details.mediaType] : [], isRecording: isRecording(webContents) };
      if (isGrantedRendererPermission(permission, requestingOrigin, media)) {
        return true;
      }
      writeLog('security', 'permission check denied', {
        permission,
        requestingOrigin,
        currentUrl: webContents?.getURL(),
      }, 'warn');
      return false;
    });

    window.webContents.setWindowOpenHandler(({ url }) => {
      void openExternalUrl(url).catch((error) => writeLog('navigation', 'failed to open external URL', error, 'warn'));
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      if (url === window.webContents.getURL() || isTrustedRendererUrl(url)) {
        return;
      }
      event.preventDefault();
      void openExternalUrl(url).catch((error) => writeLog('navigation', 'failed to open external navigation', error, 'warn'));
    });
  }

  private handleCloseRequest(event: Electron.Event, window: BrowserWindow) {
    if (this.allowAppQuit) {
      return;
    }

    if (!this.mainWindows.has(window)) {
      return;
    }

    if (window.webContents.isDestroyed() || !window.webContents.mainFrame) {
      return;
    }

    event.preventDefault();
    writeLog('main', 'window close requested', { source: 'window-button' });
    this.sendCloseRequest(window, 'window-button');
  }

  private sendCloseRequest(window: BrowserWindow, source: import('../../../src/lib/electron-api').HackDeskCloseRequestSource) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      return;
    }
    this.clearPendingCloseTimeout(window);
    this.pendingCloseByWindow.set(window, { source, timeout: null });
    if (this.listeningForClose.has(window)) window.webContents.send(ELECTRON_CHANNELS.appCloseRequested, { source });
    else writeLog('main', 'close request waits for the window to load', { source });
    this.startPendingCloseTimeout(window, source);
  }

  private startPendingCloseTimeout(window: BrowserWindow, source: import('../../../src/lib/electron-api').HackDeskCloseRequestSource) {
    this.clearPendingCloseTimeout(window);
    if (window.isDestroyed() || !this.pendingCloseByWindow.has(window)) return;
    const timeout = setTimeout(() => {
      if (window.isDestroyed() || !this.mainWindows.has(window)) return;
      const current = this.pendingCloseByWindow.get(window);
      if (!current || current.source !== source) return;

      writeLog('main', 'renderer did not respond to close request', undefined, 'warn');
      void showMessageBox(window, {
        type: 'warning',
        title: app.getName(),
        message: 'HackDesk is still checking for unsaved changes.',
        detail: 'Wait for the app to respond, or quit without saving.',
        buttons: ['Wait', 'Quit without saving'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }).then(({ response }) => {
        if (window.isDestroyed() || !this.mainWindows.has(window)) return;
        const latest = this.pendingCloseByWindow.get(window);
        if (!latest || latest.source !== source) return;
        if (response === 1) {
          // Discard this window's changes only: an app quit still waits for the other windows,
          // and a window's own close button closes just that window.
          if (source === 'app-quit') {
            this.confirmAppQuitForWindow(window);
          } else {
            this.pendingCloseByWindow.delete(window);
            window.destroy();
          }
        } else if (source === 'app-quit') {
          this.abandonAppQuit();
        } else {
          this.pendingCloseByWindow.delete(window);
        }
      }).catch(error => writeLog('main', 'window close dialog failed', error, 'error'));
    }, 15_000);
    this.pendingCloseByWindow.set(window, { source, timeout });
  }

  private clearPendingCloseTimeout(window?: BrowserWindow) {
    if (window) {
      const pending = this.pendingCloseByWindow.get(window);
      if (pending?.timeout) {
        clearTimeout(pending.timeout);
        this.pendingCloseByWindow.set(window, { source: pending.source, timeout: null });
      }
      return;
    }
    for (const [candidate, pending] of this.pendingCloseByWindow) {
      if (pending.timeout) {
        clearTimeout(pending.timeout);
        this.pendingCloseByWindow.set(candidate, { source: pending.source, timeout: null });
      }
    }
  }

  private configureWindowRecovery(window: BrowserWindow, rendererUrl: string, name: string) {
    const onLoadFailure = (_event: Electron.Event, errorCode: number, errorDescription: string, validatedUrl: string, isMainFrame: boolean) => {
      if (errorCode === -3 || !isMainFrame || !isTrustedRendererUrl(validatedUrl)) return;
      writeLog('renderer', 'renderer failed to load', { window: name, errorCode, errorDescription, validatedUrl }, 'error');
      void this.showRecoveryDialog(window, rendererUrl, `${name} failed to load`, errorDescription);
    };
    window.webContents.on('did-fail-load', onLoadFailure);
    window.webContents.on('did-fail-provisional-load', onLoadFailure);
    window.webContents.on('render-process-gone', (_event, details) => {
      writeLog('renderer', 'render process gone', { window: name, ...details }, 'error');
      void this.showRecoveryDialog(window, rendererUrl, `${name} renderer stopped`, `Reason: ${details.reason}. Exit code: ${details.exitCode}.`);
    });
    window.webContents.on('preload-error', (_event, preloadPath, error) => {
      writeLog('renderer', 'preload script failed', { window: name, preloadPath, error: error.message, stack: error.stack }, 'error');
      void this.showRecoveryDialog(window, rendererUrl, `${name} preload failed`, error.message);
    });
    window.once('closed', () => this.recoveryDialogs.delete(window));
  }

  private async showRecoveryDialog(window: BrowserWindow, rendererUrl: string, message: string, detail: string, canKeepWaiting = false) {
    if (window.isDestroyed() || window.webContents.isDestroyed() || this.recoveryDialogs.has(window)) {
      return;
    }

    this.recoveryDialogs.add(window);
    const buttons = canKeepWaiting
      ? ['Reload', 'Export Logs', 'Relaunch', 'Keep Waiting']
      : ['Reload', 'Export Logs', 'Relaunch', 'Quit'];

    try {
      const result = await showMessageBox(window, {
        type: 'warning',
        title: app.getName(),
        message,
        detail,
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1,
        noLink: true,
      });
      if (window.isDestroyed() || window.webContents.isDestroyed()) return;
      switch (buttons[result.response]) {
      case 'Reload':
        await window.loadURL(rendererUrl);
        break;
      case 'Export Logs':
        await exportDebugLogs();
        break;
      case 'Relaunch':
        app.relaunch();
        app.exit(0);
        break;
      case 'Quit':
        app.quit();
        break;
      }
    } catch (error) {
      writeLog('main', 'window recovery failed', error, 'error');
    } finally {
      this.recoveryDialogs.delete(window);
    }
  }
}
