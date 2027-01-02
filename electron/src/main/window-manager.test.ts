import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ELECTRON_CHANNELS } from '../shared/channels';

const mockState = vi.hoisted(() => {
  class Emitter {
    private listeners = new Map<string, Array<(...args: unknown[]) => void>>();

    on(event: string, listener: (...args: unknown[]) => void) {
      const listeners = this.listeners.get(event) ?? [];
      listeners.push(listener);
      this.listeners.set(event, listeners);
      return this;
    }

    once(event: string, listener: (...args: unknown[]) => void) {
      const onceListener = (...args: unknown[]) => {
        this.removeListener(event, onceListener);
        listener(...args);
      };
      return this.on(event, onceListener);
    }

    removeListener(event: string, listener: (...args: unknown[]) => void) {
      const listeners = this.listeners.get(event) ?? [];
      this.listeners.set(event, listeners.filter((candidate) => candidate !== listener));
      return this;
    }

    emit(event: string, ...args: unknown[]) {
      for (const listener of this.listeners.get(event) ?? []) {
        listener(...args);
      }
      return true;
    }
  }

  const state = {
    nativeTheme: { themeSource: 'system' as 'system' | 'dark' | 'light' },
    lastWindow: null as unknown,
    windows: [] as BrowserWindowMock[],
    appHide: vi.fn(() => {
      state.lastWindow = null;
    }),
    appShow: vi.fn(),
    cursorPoint: { x: 1800, y: 120 },
    cursorScreenPointError: false,
    cursorDisplay: {
      workArea: { x: 1440, y: 0, width: 1920, height: 1080 },
    },
    primaryDisplay: {
      workArea: { x: 0, y: 0, width: 1440, height: 900 },
    },
    writeLog: vi.fn(),
    loadError: null as Error | null,
  };

  class BrowserWindowMock extends Emitter {
    static getFocusedWindow = vi.fn(() => state.lastWindow);

    isDestroyedValue = false;
    destroy = vi.fn(() => {
      this.isDestroyedValue = true;
      this.emit('closed');
    });
    close = vi.fn(() => {
      let prevented = false;
      this.emit('close', { preventDefault: vi.fn(() => { prevented = true; }) });
      if (!prevented) {
        this.destroy();
      }
    });
    visibleValue = false;
    hide = vi.fn(() => {
      this.visibleValue = false;
      if (state.lastWindow === this) {
        state.lastWindow = null;
      }
    });
    loadURL = vi.fn(async () => {
      if (state.loadError) throw state.loadError;
    });
    isMaximizedValue = false;
    isMaximized = vi.fn(() => this.isMaximizedValue);
    maximize = vi.fn(() => { this.isMaximizedValue = true; });
    unmaximize = vi.fn(() => { this.isMaximizedValue = false; });
    minimize = vi.fn();
    setBackgroundColor = vi.fn();
    setVibrancy = vi.fn();
    getBounds = vi.fn(() => ({ x: 0, y: 0, width: 1180, height: 760 }));
    show = vi.fn(() => { this.visibleValue = true; });
    focus = vi.fn(() => {
      state.lastWindow = this;
      this.emit('focus');
    });
    restore = vi.fn();
    isFocused = vi.fn(() => state.lastWindow === this);
    isVisible = vi.fn(() => this.visibleValue);
    isMinimized = vi.fn(() => false);
    isFullScreenValue = false;
    isFullScreen = vi.fn(() => this.isFullScreenValue);
    setFullScreen = vi.fn((fullScreen: boolean) => {
      this.isFullScreenValue = fullScreen;
      this.emit(fullScreen ? 'enter-full-screen' : 'leave-full-screen');
    });
    isDestroyed = vi.fn(() => this.isDestroyedValue);
    isLoadingValue = false;
    options: unknown;
    webContents = Object.assign(new Emitter(), {
      id: 1,
      mainFrame: {},
      session: {
        flushStorageData: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
      },
      isDestroyed: vi.fn(() => false),
      isLoading: vi.fn(() => this.isLoadingValue),
      getURL: vi.fn(() => 'hackdesk://renderer/index.html'),
      send: vi.fn(),
      reload: vi.fn(),
      setIgnoreMenuShortcuts: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    });

    constructor(options?: unknown) {
      super();
      this.options = options;
      state.lastWindow = this;
      state.windows.push(this);
    }
  }

  return { BrowserWindowMock, state };
});

vi.mock('electron', () => ({
  app: {
    getName: () => 'HackDesk',
    hide: mockState.state.appHide,
    quit: vi.fn(),
    setActivationPolicy: vi.fn(),
    relaunch: vi.fn(),
    show: mockState.state.appShow,
    exit: vi.fn(),
  },
  BrowserWindow: mockState.BrowserWindowMock,
  nativeTheme: mockState.state.nativeTheme,
  dialog: {
    showMessageBox: vi.fn(async () => ({ response: 3 })),
  },
  screen: {
    getCursorScreenPoint: vi.fn(() => {
      if (mockState.state.cursorScreenPointError) {
        throw new Error('Cursor position unavailable');
      }
      return mockState.state.cursorPoint;
    }),
    getDisplayNearestPoint: vi.fn(() => mockState.state.cursorDisplay),
    getPrimaryDisplay: vi.fn(() => mockState.state.primaryDisplay),
    getDisplayMatching: vi.fn(() => ({ bounds: { x: 1440, y: 0, width: 1920, height: 1080 } })),
  },
}));

vi.mock('./paths', () => ({
  getRendererEntryUrl: () => 'hackdesk://renderer/index.html',
  getRendererRouteUrl: (route: string) => `hackdesk://renderer/index.html#${route}`,
}));

vi.mock('./url-policy', () => ({
  openExternalUrl: vi.fn(),
}));

vi.mock('./app-icon', () => ({
  getAppIconPath: () => '/tmp/icon.png',
}));

vi.mock('./logging', () => ({
  exportDebugLogs: vi.fn(),
  writeLog: mockState.state.writeLog,
}));

// The buttons' order on each system is message-box.test.ts's to check.
vi.mock('./message-box', async () => {
  const { dialog } = await import('electron');
  return { showMessageBox: (window: BrowserWindow, options: Electron.MessageBoxOptions) => dialog.showMessageBox(window, options) };
});

vi.mock('./renderer-url', () => ({
  isTrustedRendererUrl: (url: string) => url !== 'https://example.com',
}));

vi.mock('./unresponsive-sampler', () => ({
  createUnresponsiveSampler: () => ({
    start: vi.fn(),
    stopAndFlush: vi.fn(),
  }),
}));

vi.mock('./window-state', () => ({
  persistWindowState: vi.fn(),
  readWindowState: (fallback: unknown) => ({ bounds: fallback, isMaximized: false }),
}));

import { app, dialog, type BrowserWindow } from 'electron';
import { exportDebugLogs } from './logging';
import { isGrantedRendererPermission, isQuickCaptureOwnedShortcut, WindowManager } from './window-manager';

function getMockWindow(window: unknown) {
  if (!(window instanceof mockState.BrowserWindowMock)) throw new Error('Expected a mocked BrowserWindow');
  return window;
}

function createManagerWithWindow() {
  const manager = new WindowManager();
  const window = createListeningWindow(manager);
  return { manager, window };
}

/** A main window that has loaded, and listens for close requests. */
function createListeningWindow(manager: WindowManager) {
  const window = getMockWindow(manager.createMainWindow());
  listenForClose(manager, window);
  return window;
}

function listenForClose(manager: WindowManager, window: InstanceType<typeof mockState.BrowserWindowMock>) {
  manager.listenForCloseForSender(window.webContents as unknown as Electron.WebContents);
}

const closeRequestsTo = (window: InstanceType<typeof mockState.BrowserWindowMock>) => (
  window.webContents.send.mock.calls.filter(([channel]) => channel === ELECTRON_CHANNELS.appCloseRequested).map(([, request]) => request as unknown)
);

function emitClose(window: InstanceType<typeof mockState.BrowserWindowMock>) {
  const event = { preventDefault: vi.fn(), defaultPrevented: false };
  window.emit('close', event);
  return event;
}

describe('renderer permissions', () => {
  it('grants only installed-font access, and only to a trusted renderer', () => {
    expect(isGrantedRendererPermission('local-fonts', 'hackdesk://renderer')).toBe(true);
    expect(isGrantedRendererPermission('local-fonts', undefined)).toBe(false);
    for (const permission of ['notifications', 'media', 'clipboard-read', 'geolocation']) {
      expect(isGrantedRendererPermission(permission, 'hackdesk://renderer')).toBe(false);
    }
  });

  it('grants the microphone only to a window that is recording, and never the camera', () => {
    const grant = (types: string[], isRecording = true, url = 'hackdesk://renderer') => isGrantedRendererPermission('media', url, { types, isRecording });
    expect(grant(['audio'])).toBe(true);
    expect(grant(['audio'], false)).toBe(false);
    expect(grant(['audio'], true, 'https://example.com')).toBe(false);
    for (const types of [['video'], ['audio', 'video'], ['unknown'], []]) expect(grant(types)).toBe(false);
  });
});

describe('WindowManager close intent', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockState.state.lastWindow = null;
    mockState.state.windows = [];
    mockState.state.appHide.mockClear();
    mockState.state.appShow.mockClear();
    mockState.state.cursorScreenPointError = false;
    mockState.state.writeLog.mockClear();
    mockState.state.loadError = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('updates native menu shortcut handling for the active renderer', () => {
    const { manager, window } = createManagerWithWindow();

    manager.setMenuShortcutsIgnored(true);
    manager.setMenuShortcutsIgnored(false);

    expect(window.webContents.setIgnoreMenuShortcuts).toHaveBeenNthCalledWith(1, true);
    expect(window.webContents.setIgnoreMenuShortcuts).toHaveBeenNthCalledWith(2, false);
  });

  it('reloads the failing main window even when Quick Hack has focus', async () => {
    const { manager, window } = createManagerWithWindow();
    const capture = getMockWindow(manager.showQuickCaptureWindow());
    capture.focus();
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false });

    window.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    await vi.advanceTimersByTimeAsync(0);

    expect(dialog.showMessageBox).toHaveBeenCalledWith(window, expect.anything());
    expect(window.loadURL).toHaveBeenCalledTimes(2);
    expect(window.loadURL).toHaveBeenLastCalledWith('hackdesk://renderer/index.html');
    expect(capture.loadURL).toHaveBeenCalledTimes(1);
  });

  it('recovers Quick Hack on its own route and ignores canceled or subframe loads', async () => {
    const { manager, window } = createManagerWithWindow();
    const capture = getMockWindow(manager.showQuickCaptureWindow());
    window.focus();
    const url = 'hackdesk://renderer/index.html#/quick-capture';
    capture.webContents.emit('did-fail-load', {}, -3, 'Canceled', url, true);
    capture.webContents.emit('did-fail-load', {}, -2, 'Subframe failed', url, false);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();

    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false });
    capture.webContents.emit('did-fail-load', {}, -2, 'Load failed', url, true);
    capture.webContents.emit('did-fail-provisional-load', {}, -2, 'Load failed', url, true);
    await vi.advanceTimersByTimeAsync(0);

    expect(dialog.showMessageBox).toHaveBeenCalledOnce();
    expect(dialog.showMessageBox).toHaveBeenCalledWith(capture, expect.anything());
    expect(capture.loadURL).toHaveBeenLastCalledWith(url);
    expect(capture.loadURL).toHaveBeenCalledTimes(2);
    expect(window.loadURL).toHaveBeenCalledTimes(1);
  });

  it.each([0, 2, 3])('ignores recovery choice %s after the failing window is destroyed', async response => {
    const { manager, window } = createManagerWithWindow();
    let answer!: (value: { response: number; checkboxChecked: boolean }) => void;
    vi.mocked(dialog.showMessageBox).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    window.webContents.emit('preload-error', {}, '/preload.cjs', new Error('Preload failed'));
    window.destroy();
    const replacement = getMockWindow(manager.createMainWindow());
    // On Linux, losing the last window quits; only the late answer is under test.
    vi.mocked(app.quit).mockClear();
    window.emit('ready-to-show');
    answer({ response, checkboxChecked: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(window.loadURL).toHaveBeenCalledTimes(1);
    expect(replacement.loadURL).toHaveBeenCalledTimes(1);
    expect(replacement.show).not.toHaveBeenCalled();
    expect(app.quit).not.toHaveBeenCalled();
    expect(app.relaunch).not.toHaveBeenCalled();
  });

  it.each(['dialog', 'reload', 'export'])('logs a failed recovery %s and allows another attempt', async failure => {
    const { window } = createManagerWithWindow();
    const error = new Error(`${failure} failed`);
    if (failure === 'dialog') vi.mocked(dialog.showMessageBox).mockRejectedValueOnce(error);
    else vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: failure === 'reload' ? 0 : 1, checkboxChecked: false });
    if (failure === 'reload') window.loadURL.mockRejectedValueOnce(error);
    if (failure === 'export') vi.mocked(exportDebugLogs).mockRejectedValueOnce(error);

    window.emit('unresponsive');
    await vi.advanceTimersByTimeAsync(0);
    expect(mockState.state.writeLog).toHaveBeenCalledWith('main', 'window recovery failed', error, 'error');
    window.emit('unresponsive');
    await vi.advanceTimersByTimeAsync(0);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });

  it('handles rejected initial loads for both window types', async () => {
    const error = new Error('Load failed');
    mockState.state.loadError = error;
    const { manager } = createManagerWithWindow();
    manager.showQuickCaptureWindow();
    await vi.advanceTimersByTimeAsync(0);
    expect(mockState.state.writeLog).toHaveBeenCalledWith('renderer', 'HackDesk load failed', error, 'error');
    expect(mockState.state.writeLog).toHaveBeenCalledWith('renderer', 'Quick Hack load failed', error, 'error');
  });

  it('logs a rejected close fallback dialog', async () => {
    const { window } = createManagerWithWindow();
    const error = new Error('Dialog failed');
    vi.mocked(dialog.showMessageBox).mockRejectedValueOnce(error);
    emitClose(window);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mockState.state.writeLog).toHaveBeenCalledWith('main', 'window close dialog failed', error, 'error');
    expect(app.quit).not.toHaveBeenCalled();
  });

  it('drops the close fallback once the window says it is asking the user', async () => {
    const { manager, window } = createManagerWithWindow();
    emitClose(window);
    await vi.advanceTimersByTimeAsync(5_000);
    manager.holdClose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();

    // The answer still settles the original request.
    manager.confirmClose();
    expect(window.destroy).toHaveBeenCalled();
  });

  it('ignores a late close fallback answer after the original window is destroyed', async () => {
    const { manager, window } = createManagerWithWindow();
    let answer!: (value: { response: number; checkboxChecked: boolean }) => void;
    vi.mocked(dialog.showMessageBox).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    emitClose(window);
    await vi.advanceTimersByTimeAsync(15_000);
    window.destroy();
    manager.createMainWindow();
    // On Linux, losing the last window quits; only the late answer is under test.
    vi.mocked(app.quit).mockClear();
    answer({ response: 1, checkboxChecked: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.quit).not.toHaveBeenCalled();
  });

  it('reports and broadcasts main window fullscreen state', () => {
    const { manager, window } = createManagerWithWindow();

    expect(manager.getWindowPresentationState()).toEqual({ fullScreen: false, maximized: false });

    window.isFullScreenValue = true;
    window.emit('enter-full-screen');
    expect(manager.getWindowPresentationState()).toEqual({ fullScreen: true, maximized: false });
    expect(window.webContents.send).toHaveBeenLastCalledWith(
      ELECTRON_CHANNELS.appWindowPresentationStateChanged,
      { fullScreen: true, maximized: false },
    );

    window.isFullScreenValue = false;
    window.emit('leave-full-screen');
    expect(window.webContents.send).toHaveBeenLastCalledWith(
      ELECTRON_CHANNELS.appWindowPresentationStateChanged,
      { fullScreen: false, maximized: false },
    );
  });

  it('reports maximize changes, trusting the event over a window that has not caught up', () => {
    const { manager, window } = createManagerWithWindow();

    window.emit('maximize');
    expect(window.webContents.send).toHaveBeenLastCalledWith(
      ELECTRON_CHANNELS.appWindowPresentationStateChanged,
      { fullScreen: false, maximized: true },
    );

    window.isMaximizedValue = true;
    expect(manager.getWindowPresentationState()).toEqual({ fullScreen: false, maximized: true });
    window.emit('unmaximize');
    expect(window.webContents.send).toHaveBeenLastCalledWith(
      ELECTRON_CHANNELS.appWindowPresentationStateChanged,
      { fullScreen: false, maximized: false },
    );
  });

  it('runs the title bar window controls on the requesting window', () => {
    const { manager, window } = createManagerWithWindow();
    const sender = window.webContents as never;

    manager.controlWindowForSender(sender, 'minimize');
    expect(window.minimize).toHaveBeenCalledOnce();

    manager.controlWindowForSender(sender, 'toggle-maximize');
    expect(window.maximize).toHaveBeenCalledOnce();
    manager.controlWindowForSender(sender, 'toggle-maximize');
    expect(window.unmaximize).toHaveBeenCalledOnce();

    // Close goes through the usual close request, so unsaved notes are asked about first.
    manager.controlWindowForSender(sender, 'close');
    expect(window.close).toHaveBeenCalledOnce();
  });

  it('sends a close request instead of closing immediately', () => {
    const { window } = createManagerWithWindow();

    const event = emitClose(window);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(window.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCloseRequested, {
      source: 'window-button',
    });
    expect(window.destroy).not.toHaveBeenCalled();
  });

  it('routes app quit through the renderer close coordinator', () => {
    const { manager, window } = createManagerWithWindow();
    const event = { preventDefault: vi.fn(), defaultPrevented: false };
    manager.handleBeforeQuit(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(window.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCloseRequested, { source: 'app-quit' });
  });

  describe('while the window loads', () => {
    const quitEvent = () => ({ preventDefault: vi.fn(), defaultPrevented: false });

    it('passes on a quit once the page listens, and quits when it agrees', async () => {
      const manager = new WindowManager();
      const window = getMockWindow(manager.createMainWindow());
      manager.handleBeforeQuit(quitEvent());
      expect(closeRequestsTo(window)).toEqual([]);

      listenForClose(manager, window);
      expect(closeRequestsTo(window)).toEqual([{ source: 'app-quit' }]);
      manager.confirmClose();
      expect(app.quit).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dialog.showMessageBox).not.toHaveBeenCalled();
    });

    it('passes on a window close once the page listens, however often it was asked for', () => {
      const manager = new WindowManager();
      const window = getMockWindow(manager.createMainWindow());
      emitClose(window);
      emitClose(window);

      listenForClose(manager, window);
      expect(closeRequestsTo(window)).toEqual([{ source: 'window-button' }]);
      manager.confirmClose();
      expect(window.destroy).toHaveBeenCalledOnce();
    });

    it('asks a reloaded page again when the one before it went without an answer', () => {
      const { manager, window } = createManagerWithWindow();
      emitClose(window);
      window.webContents.emit('did-navigate');
      emitClose(window);
      expect(closeRequestsTo(window)).toHaveLength(1);

      listenForClose(manager, window);
      expect(closeRequestsTo(window)).toHaveLength(2);
    });

    it('gives the page the full time to answer, and asks the user once when it does not', async () => {
      const manager = new WindowManager();
      const window = getMockWindow(manager.createMainWindow());
      manager.handleBeforeQuit(quitEvent());
      await vi.advanceTimersByTimeAsync(14_000);
      listenForClose(manager, window);
      await vi.advanceTimersByTimeAsync(14_000);
      expect(dialog.showMessageBox).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dialog.showMessageBox).toHaveBeenCalledOnce();
    });

    it('asks the user when the page never listens, and drops the quit when they wait', async () => {
      const manager = new WindowManager();
      const window = getMockWindow(manager.createMainWindow());
      vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false });
      manager.handleBeforeQuit(quitEvent());
      await vi.advanceTimersByTimeAsync(15_000);
      expect(dialog.showMessageBox).toHaveBeenCalledOnce();

      listenForClose(manager, window);
      expect(closeRequestsTo(window)).toEqual([]);
      expect(app.quit).not.toHaveBeenCalled();
    });
  });

  it('lets the approved quit close the main window without a second request', () => {
    const { manager, window } = createManagerWithWindow();
    const quitEvent = { preventDefault: vi.fn(), defaultPrevented: false };

    manager.handleBeforeQuit(quitEvent);
    manager.confirmClose();
    const closeEvent = emitClose(window);

    expect(quitEvent.preventDefault).toHaveBeenCalledOnce();
    expect(app.quit).toHaveBeenCalledOnce();
    expect(closeEvent.preventDefault).not.toHaveBeenCalled();
    expect(window.webContents.send).toHaveBeenCalledTimes(1);
    expect(window.destroy).not.toHaveBeenCalled();
  });

  describe('on Linux, once nothing is on screen', () => {
    beforeEach(() => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    });

    function closeMainWindow(manager: WindowManager, window = manager.getMainWindow()) {
      manager.closeMainWindow(window);
      manager.confirmClose(window);
    }

    it('shows windows once their page loads, since Wayland may never report the first paint', () => {
      const manager = new WindowManager();
      const main = getMockWindow(manager.createMainWindow());
      const opened = getMockWindow(manager.newMainWindow());
      const capture = getMockWindow(manager.showQuickCaptureWindow());

      for (const window of [main, opened, capture]) window.webContents.emit('did-finish-load');

      expect(main.show).toHaveBeenCalledOnce();
      expect(opened.show).toHaveBeenCalledOnce();
      expect(opened.focus).toHaveBeenCalledOnce();
      expect(capture.show).toHaveBeenCalledOnce();
      expect(capture.focus).toHaveBeenCalledOnce();
    });

    it.each(['linux', 'win32'] as const)('quits on %s when its only window closes', (platform) => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
      const { manager } = createManagerWithWindow();

      closeMainWindow(manager);

      expect(app.quit).toHaveBeenCalledOnce();
    });

    it('quits when the last main window closes after Quick Hack was dismissed', () => {
      const { manager } = createManagerWithWindow();
      const capture = getMockWindow(manager.showQuickCaptureWindow());
      capture.emit('ready-to-show');
      emitClose(capture);
      expect(app.quit).not.toHaveBeenCalled();

      closeMainWindow(manager);

      expect(capture.destroy).not.toHaveBeenCalled();
      expect(app.quit).toHaveBeenCalledOnce();
    });

    it('keeps running while Quick Hack is on screen and quits once it is dismissed', () => {
      const { manager } = createManagerWithWindow();
      const capture = getMockWindow(manager.showQuickCaptureWindow());
      capture.emit('ready-to-show');

      closeMainWindow(manager);
      expect(app.quit).not.toHaveBeenCalled();

      manager.hideQuickCaptureWindow();
      expect(app.quit).toHaveBeenCalledOnce();
    });

    it('keeps running while another main window is open', () => {
      const { manager, window } = createManagerWithWindow();
      manager.createMainWindow();
      emitClose(getMockWindow(manager.showQuickCaptureWindow()));

      closeMainWindow(manager, window as unknown as BrowserWindow);

      expect(app.quit).not.toHaveBeenCalled();
    });

    it('keeps running while a presentation is open, and quits when it closes', () => {
      const { manager } = createManagerWithWindow();
      emitClose(getMockWindow(manager.showQuickCaptureWindow()));
      const presentation = getMockWindow(manager.showPresentationWindow({ title: 'Deck', content: '# One' }));

      closeMainWindow(manager);
      expect(app.quit).not.toHaveBeenCalled();

      presentation.destroy();
      expect(app.quit).toHaveBeenCalledOnce();
    });

    it('keeps running while a summoned Quick Hack is still on its way to the screen', () => {
      const { manager } = createManagerWithWindow();
      manager.showQuickCaptureWindow();

      closeMainWindow(manager);

      expect(app.quit).not.toHaveBeenCalled();
    });

    it('shows the window a refused capture opened, so it is not left running off screen', async () => {
      const { manager } = createManagerWithWindow();
      const capture = getMockWindow(manager.showQuickCaptureWindow());
      capture.emit('ready-to-show');
      closeMainWindow(manager);

      const submission = manager.submitQuickCapture('# Refused');
      const opened = getMockWindow(manager.getMainWindow());
      opened.emit('ready-to-show');
      const command = opened.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];
      manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: false, error: 'Connect HackMD in Settings before capturing here.' });
      await expect(submission).resolves.toMatchObject({ accepted: false });

      expect(opened.show).toHaveBeenCalled();
      expect(app.quit).not.toHaveBeenCalled();
    });

    describe('with Keep running in the tray on', () => {
      function keepRunningInTray(manager: WindowManager, hasTray = true) {
        const background = {
          hasTray: vi.fn(async () => hasTray),
          onStayedInBackground: vi.fn(),
        };
        manager.setKeepRunningInTray(true, background);
        return background;
      }

      it.each(['linux', 'win32'] as const)('stays running in the tray on %s when its only window closes', async (platform) => {
        vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
        const { manager } = createManagerWithWindow();
        const background = keepRunningInTray(manager);

        closeMainWindow(manager);
        manager.handleAllWindowsClosed();

        await vi.waitFor(() => expect(background.onStayedInBackground).toHaveBeenCalledOnce());
        expect(background.hasTray).toHaveBeenCalledOnce();
        expect(app.quit).not.toHaveBeenCalled();
      });

      it('quits as before when no tray is there to come back from', async () => {
        const { manager } = createManagerWithWindow();
        const background = keepRunningInTray(manager, false);

        closeMainWindow(manager);

        await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
        expect(background.onStayedInBackground).not.toHaveBeenCalled();
      });

      it('quits when the tray check fails', async () => {
        const { manager } = createManagerWithWindow();
        const background = keepRunningInTray(manager);
        background.hasTray.mockRejectedValue(new Error('no session bus'));

        closeMainWindow(manager);

        await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
      });

      it('stays running when a dismissed Quick Hack was the last thing on screen', async () => {
        const { manager } = createManagerWithWindow();
        const background = keepRunningInTray(manager);
        const capture = getMockWindow(manager.showQuickCaptureWindow());
        capture.emit('ready-to-show');
        closeMainWindow(manager);

        manager.hideQuickCaptureWindow();

        await vi.waitFor(() => expect(background.onStayedInBackground).toHaveBeenCalledOnce());
        expect(app.quit).not.toHaveBeenCalled();
      });

      it('neither quits nor hides away when a window opens while the tray is checked', async () => {
        const { manager } = createManagerWithWindow();
        let answer: (hasTray: boolean) => void = () => {};
        const background = keepRunningInTray(manager);
        background.hasTray.mockReturnValue(new Promise(resolve => { answer = resolve; }));

        closeMainWindow(manager);
        manager.showAndFocusMainWindow();
        answer(false);
        await Promise.resolve();
        await Promise.resolve();

        expect(app.quit).not.toHaveBeenCalled();
        expect(background.onStayedInBackground).not.toHaveBeenCalled();
      });

      it('still quits from an explicit Quit', () => {
        const { manager } = createManagerWithWindow();
        keepRunningInTray(manager);
        const event = { preventDefault: vi.fn() };
        manager.handleBeforeQuit(event as unknown as Electron.Event);
        manager.confirmClose(manager.getMainWindow());

        expect(app.quit).toHaveBeenCalled();
      });

      it('neither quits again nor stays in the tray when Quit comes while the tray is checked', async () => {
        const { manager } = createManagerWithWindow();
        let answer: (hasTray: boolean) => void = () => {};
        const background = keepRunningInTray(manager);
        background.hasTray.mockReturnValue(new Promise(resolve => { answer = resolve; }));
        closeMainWindow(manager);
        expect(background.hasTray).toHaveBeenCalledOnce();

        // Quit from the tray menu: with no window left to ask, the app quits at once.
        const event = { preventDefault: vi.fn() };
        manager.handleBeforeQuit(event as unknown as Electron.Event);
        expect(event.preventDefault).not.toHaveBeenCalled();
        answer(true);
        await Promise.resolve();
        await Promise.resolve();

        expect(background.onStayedInBackground).not.toHaveBeenCalled();
        expect(app.quit).not.toHaveBeenCalled();
      });

      it('quits again once the setting is turned off', () => {
        const { manager } = createManagerWithWindow();
        const background = keepRunningInTray(manager);
        manager.setKeepRunningInTray(false, background);

        closeMainWindow(manager);

        expect(app.quit).toHaveBeenCalledOnce();
        expect(background.hasTray).not.toHaveBeenCalled();
      });
    });

    it('stays in the background on macOS', () => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
      const { manager } = createManagerWithWindow();
      emitClose(getMockWindow(manager.showQuickCaptureWindow()));

      closeMainWindow(manager);

      expect(app.quit).not.toHaveBeenCalled();
    });
  });

  it('moves to background on macOS after closing the main window and restores it on app activation', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager, window } = createManagerWithWindow();

    manager.closeMainWindow();
    expect(window.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCloseRequested, {
      source: 'window-button',
    });
    manager.confirmClose();

    expect(window.destroy).toHaveBeenCalledOnce();
    expect(app.setActivationPolicy).toHaveBeenCalledWith('accessory');
    expect(manager.getMainWindow()).toBeNull();

    manager.handleAppActivation();

    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular');
    expect(manager.getMainWindow()).not.toBeNull();
  });

  it('asks before quitting when the renderer does not answer', async () => {
    const { window } = createManagerWithWindow();

    emitClose(window);
    await vi.advanceTimersByTimeAsync(15_000);

    expect(window.destroy).not.toHaveBeenCalled();
    expect(dialog.showMessageBox).toHaveBeenCalled();
    expect(mockState.state.writeLog).toHaveBeenCalledWith(
      'main',
      'renderer did not respond to close request',
      undefined,
      'warn',
    );
  });

  it('clears pending fallback when renderer cancels close', async () => {
    const { manager, window } = createManagerWithWindow();

    emitClose(window);
    manager.cancelClose();
    await vi.advanceTimersByTimeAsync(3000);

    expect(window.destroy).not.toHaveBeenCalled();
  });

  it('clears pending fallback and destroys the window when renderer confirms close', async () => {
    const { manager, window } = createManagerWithWindow();

    emitClose(window);
    manager.confirmClose();
    await vi.advanceTimersByTimeAsync(3000);

    expect(window.destroy).toHaveBeenCalledTimes(1);
  });

  it('opens and focuses a reusable quick capture window', () => {
    const { manager } = createManagerWithWindow();

    const firstCapture = getMockWindow(manager.showQuickCaptureWindow());
    const secondCapture = getMockWindow(manager.showQuickCaptureWindow());

    expect(firstCapture).toBe(secondCapture);
    expect(firstCapture.loadURL).toHaveBeenCalledWith('hackdesk://renderer/index.html#/quick-capture');
    expect(firstCapture.options).toEqual(expect.objectContaining({
      width: 480,
      height: 320,
      x: 2160,
      y: 194,
      resizable: false,
    }));
    expect(secondCapture.show).toHaveBeenCalledOnce();
    expect(secondCapture.focus).toHaveBeenCalledOnce();
    expect(mockState.state.windows).toHaveLength(2);
  });

  it('presents a deck in a window over the main one, and shows a new deck in the same window', () => {
    const { manager, window } = createManagerWithWindow();

    const presentation = getMockWindow(manager.showPresentationWindow({ title: 'Deck', content: '# One' }));
    expect(presentation.loadURL).toHaveBeenCalledWith('hackdesk://renderer/index.html#/present');
    expect(presentation.options).toEqual(expect.objectContaining({
      x: 0,
      y: 0,
      width: 1180,
      height: 760,
      webPreferences: expect.objectContaining({ preload: expect.stringContaining('presentation-preload.cjs'), sandbox: true, contextIsolation: true }),
    }));
    expect(presentation.options).not.toHaveProperty('fullscreen');
    expect(manager.getPresentationDeck()).toEqual({ title: 'Deck', content: '# One', fullScreen: false });

    expect(manager.showPresentationWindow({ title: 'Deck', content: '# Two' })).toBe(presentation);
    expect(presentation.webContents.reload).toHaveBeenCalledOnce();
    expect(manager.getPresentationDeck()?.content).toBe('# Two');

    manager.closePresentationWindow();
    expect(manager.getPresentationWindow()).toBeNull();
    expect(manager.getPresentationDeck()).toBeNull();
    expect(window.focus).toHaveBeenCalled();
  });

  it('puts the slides in and out of full screen only when asked, and tells them', () => {
    const { manager } = createManagerWithWindow();
    expect(manager.togglePresentationFullScreen()).toBe(false);

    const presentation = getMockWindow(manager.showPresentationWindow({ title: 'Deck', content: '# One' }));
    expect(presentation.setFullScreen).not.toHaveBeenCalled();
    expect(manager.togglePresentationFullScreen()).toBe(true);
    expect(presentation.setFullScreen).toHaveBeenLastCalledWith(true);
    expect(presentation.webContents.send).toHaveBeenLastCalledWith(ELECTRON_CHANNELS.appPresentationFullScreenChanged, { fullScreen: true });
    expect(manager.togglePresentationFullScreen()).toBe(false);
    expect(presentation.setFullScreen).toHaveBeenLastCalledWith(false);
    expect(presentation.webContents.send).toHaveBeenLastCalledWith(ELECTRON_CHANNELS.appPresentationFullScreenChanged, { fullScreen: false });
  });

  it('starts slides presented again in a full-screen window as full screen', () => {
    const { manager } = createManagerWithWindow();
    const presentation = getMockWindow(manager.showPresentationWindow({ title: 'Deck', content: '# One' }));
    manager.togglePresentationFullScreen();
    expect(presentation.isFullScreen()).toBe(true);

    manager.showPresentationWindow({ title: 'Deck', content: '# Two' });
    expect(presentation.webContents.reload).toHaveBeenCalledOnce();
    expect(manager.getPresentationDeck()).toEqual({ title: 'Deck', content: '# Two', fullScreen: true });
  });

  it('steps back out of full screen when asked again before the window has switched', () => {
    const { manager } = createManagerWithWindow();
    const presentation = getMockWindow(manager.showPresentationWindow({ title: 'Deck', content: '# One' }));
    // The window switches (and reports it) later, as macOS does after its animation.
    presentation.setFullScreen.mockImplementation(() => undefined);

    expect(manager.togglePresentationFullScreen()).toBe(true);
    expect(manager.togglePresentationFullScreen()).toBe(false);
    expect(presentation.setFullScreen.mock.calls).toEqual([[true], [false]]);
  });

  it('keeps the full screen asked for while macOS works through queued switches', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager } = createManagerWithWindow();
    const presentation = getMockWindow(manager.showPresentationWindow({ title: 'Deck', content: '# One' }));
    // macOS queues a switch asked for during another one, and reports each switch as it ends.
    const queued: boolean[] = [];
    presentation.setFullScreen.mockImplementation((fullScreen: boolean) => { queued.push(fullScreen); });
    const finishNextSwitch = () => {
      const fullScreen = queued.shift()!;
      presentation.isFullScreenValue = fullScreen;
      presentation.emit(fullScreen ? 'enter-full-screen' : 'leave-full-screen');
    };

    // The button, F, F, then Esc, before the first switch has ended.
    expect([1, 2, 3, 4].map(() => manager.togglePresentationFullScreen())).toEqual([true, false, true, false]);
    presentation.webContents.send.mockClear();
    finishNextSwitch();
    finishNextSwitch();
    finishNextSwitch();
    // Esc again closes the slides rather than putting them back in full screen.
    expect(manager.getPresentationDeck()?.fullScreen).toBe(false);
    expect(presentation.webContents.send).not.toHaveBeenCalled();

    finishNextSwitch();
    expect(manager.getPresentationDeck()?.fullScreen).toBe(false);
    expect(presentation.webContents.send.mock.calls).toEqual([[ELECTRON_CHANNELS.appPresentationFullScreenChanged, { fullScreen: false }]]);

    // The window's own green button still switches when nothing is queued.
    presentation.isFullScreenValue = true;
    presentation.emit('enter-full-screen');
    expect(manager.getPresentationDeck()?.fullScreen).toBe(true);
    expect(presentation.webContents.send).toHaveBeenLastCalledWith(ELECTRON_CHANNELS.appPresentationFullScreenChanged, { fullScreen: true });
  });

  it('lets each window call only its own IPC channels', () => {
    const { manager, window } = createManagerWithWindow();
    const capture = getMockWindow(manager.showQuickCaptureWindow());
    const presentation = getMockWindow(manager.showPresentationWindow({ title: 'Deck', content: '' }));
    const allowed = (from: typeof window) => [
      ELECTRON_CHANNELS.settingsGet,
      ELECTRON_CHANNELS.appOpenPresentation,
      ELECTRON_CHANNELS.appSubmitQuickCapture,
      ELECTRON_CHANNELS.appSetQuickCapturePinned,
      ELECTRON_CHANNELS.appGetPresentation,
      ELECTRON_CHANNELS.appClosePresentation,
      ELECTRON_CHANNELS.appTogglePresentationFullScreen,
    ].filter(channel => manager.isTrustedIpcSender({ sender: from.webContents, senderFrame: from.webContents.mainFrame } as never, channel));

    expect(allowed(window)).toEqual([ELECTRON_CHANNELS.settingsGet, ELECTRON_CHANNELS.appOpenPresentation]);
    expect(allowed(capture)).toEqual([ELECTRON_CHANNELS.appSubmitQuickCapture, ELECTRON_CHANNELS.appSetQuickCapturePinned]);
    expect(allowed(presentation)).toEqual([
      ELECTRON_CHANNELS.appGetPresentation,
      ELECTRON_CHANNELS.appClosePresentation,
      ELECTRON_CHANNELS.appTogglePresentationFullScreen,
    ]);
  });

  it('keeps main hidden across external quick capture dismissal and reopening on macOS', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager, window } = createManagerWithWindow();
    mockState.state.lastWindow = null;
    window.show.mockClear();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());

    expect(window.hide).toHaveBeenCalledTimes(2);
    manager.handleAppActivation();
    expect(window.show).not.toHaveBeenCalled();

    const closeEvent = emitClose(captureWindow);

    expect(closeEvent.preventDefault).toHaveBeenCalledOnce();
    expect(captureWindow.hide).toHaveBeenCalledOnce();
    expect(captureWindow.destroy).not.toHaveBeenCalled();
    expect(mockState.state.appHide).toHaveBeenCalledOnce();
    expect(manager.showQuickCaptureWindow()).toBe(captureWindow);
    expect(window.show).not.toHaveBeenCalled();
    expect(window.hide).toHaveBeenCalledTimes(4);
  });

  it('shows main on app activation only after external quick capture is hidden', () => {
    const { manager, window } = createManagerWithWindow();
    mockState.state.lastWindow = null;
    window.show.mockClear();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    captureWindow.emit('ready-to-show');

    manager.handleAppActivation();
    expect(window.show).not.toHaveBeenCalled();

    manager.hideQuickCaptureWindow();
    manager.handleAppActivation();

    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
  });

  it('returns focus to main when quick capture was opened from main on macOS', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager, window } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    window.show.mockClear();
    window.focus.mockClear();

    manager.hideQuickCaptureWindow();

    expect(captureWindow.hide).toHaveBeenCalledOnce();
    expect(window.hide).not.toHaveBeenCalled();
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
    expect(mockState.state.appHide).not.toHaveBeenCalled();
  });

  it('returns to the window Quick Hack opened from, even after another window closes', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const manager = new WindowManager();
    const other = getMockWindow(manager.createMainWindow());
    const opener = getMockWindow(manager.createMainWindow());
    opener.focus();
    manager.showQuickCaptureWindow();
    other.destroy();
    opener.show.mockClear();
    opener.focus.mockClear();

    manager.hideQuickCaptureWindow();

    expect(opener.show).toHaveBeenCalledOnce();
    expect(opener.focus).toHaveBeenCalledOnce();
    expect(mockState.state.appHide).not.toHaveBeenCalled();
  });

  it('keeps quick capture recoverable while quit is still unconfirmed', () => {
    const { manager } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    captureWindow.close();

    expect(captureWindow.hide).toHaveBeenCalledOnce();
    expect(captureWindow.destroy).not.toHaveBeenCalled();
  });

  it('keeps Quick Hack on a work area too short for its usual place', () => {
    const { manager } = createManagerWithWindow();
    const cursorDisplay = mockState.state.cursorDisplay;
    // A 1920×1080 screen at 300% is 640×360 in window units.
    mockState.state.cursorDisplay = { workArea: { x: 0, y: 0, width: 640, height: 360 } };
    try {
      const captureWindow = getMockWindow(manager.showQuickCaptureWindow());

      expect(captureWindow.options).toEqual(expect.objectContaining({ x: 80, y: 40, width: 480, height: 320 }));
    } finally {
      mockState.state.cursorDisplay = cursorDisplay;
    }
  });

  it('falls back to the primary display when cursor display lookup is unavailable', () => {
    const { manager } = createManagerWithWindow();
    mockState.state.cursorScreenPointError = true;

    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());

    expect(captureWindow.options).toEqual(expect.objectContaining({ x: 480, y: 162 }));
  });

  it('submits Quick Hack from another app without focusing the main window after acceptance', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager, window } = createManagerWithWindow();
    mockState.state.lastWindow = null;
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());

    window.show.mockClear();
    window.focus.mockClear();
    const submission = manager.submitQuickCapture('  # Capture  ');
    const command = window.webContents.send.mock.calls.find(([channel]) => (
      channel === ELECTRON_CHANNELS.appCommand
    ))?.[1];

    expect(command).toEqual(expect.objectContaining({
      type: 'quick-capture:create-draft',
      content: '  # Capture  ',
      requestId: expect.any(String),
      expiresAt: expect.any(Number),
    }));
    expect(captureWindow.hide).not.toHaveBeenCalled();
    expect(window.show).not.toHaveBeenCalled();

    manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: true });

    await expect(submission).resolves.toEqual({ accepted: true });
    expect(window.webContents.session.flushStorageData).toHaveBeenCalledOnce();
    expect(captureWindow.hide).toHaveBeenCalledOnce();
    expect(window.show).not.toHaveBeenCalled();
    expect(window.focus).not.toHaveBeenCalled();
    expect(mockState.state.appHide).toHaveBeenCalledOnce();
  });

  it('routes Cmd+Q from the accessory Quick Hack popup to a full app quit', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager } = createManagerWithWindow();
    manager.closeMainWindow();
    manager.confirmClose();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    const event = { preventDefault: vi.fn(), defaultPrevented: false };

    captureWindow.webContents.emit('before-input-event', event, {
      type: 'keyDown', key: 'q', meta: true, alt: false, control: false, shift: false,
    });

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(app.quit).toHaveBeenCalledOnce();
    expect(app.setActivationPolicy).toHaveBeenCalledTimes(1);
    expect(app.setActivationPolicy).toHaveBeenCalledWith('accessory');
  });

  it('toggles Quick Hack from the hotkey: dismisses it in front, otherwise opens or focuses it', () => {
    const { manager } = createManagerWithWindow();
    expect(manager.toggleQuickCaptureWindow()).not.toBeNull();
    const captureWindow = getMockWindow(manager.getQuickCaptureWindow());
    captureWindow.emit('ready-to-show');
    expect(captureWindow.isFocused()).toBe(true);

    expect(manager.toggleQuickCaptureWindow()).toBeNull();
    expect(captureWindow.hide).toHaveBeenCalledOnce();

    expect(manager.toggleQuickCaptureWindow()).toBe(captureWindow);
    expect(captureWindow.isVisible()).toBe(true);
    // Visible behind another app's window, the hotkey brings it back instead of closing it.
    mockState.state.lastWindow = null;
    expect(manager.toggleQuickCaptureWindow()).toBe(captureWindow);
    expect(captureWindow.hide).toHaveBeenCalledOnce();
  });

  it('keeps a pinned Quick Hack open after an accepted capture', async () => {
    const { manager, window } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    expect(manager.setQuickCapturePinned(true)).toEqual({ pinned: true, pinShortcut: 'mod+shift+p' });
    expect(captureWindow.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appQuickCaptureStateChanged, { pinned: true, pinShortcut: 'mod+shift+p' });

    const submission = manager.submitQuickCapture('# Pinned capture');
    const command = window.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];
    manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: true });

    await expect(submission).resolves.toEqual({ accepted: true });
    expect(captureWindow.hide).not.toHaveBeenCalled();
    expect(manager.getQuickCaptureState()).toEqual({ pinned: true, pinShortcut: 'mod+shift+p' });
  });

  it('starts each Quick Hack opening from the keep-open setting', () => {
    const { manager } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    manager.setQuickCapturePinned(true);

    manager.hideQuickCaptureWindow();
    expect(manager.getQuickCaptureState()).toEqual({ pinned: false, pinShortcut: 'mod+shift+p' });
    expect(captureWindow.webContents.send).toHaveBeenLastCalledWith(ELECTRON_CHANNELS.appQuickCaptureStateChanged, { pinned: false, pinShortcut: 'mod+shift+p' });

    // Turning the setting on pins the popup now and after each dismissal.
    manager.setQuickCaptureKeepOpen(true);
    expect(manager.getQuickCaptureState()).toEqual({ pinned: true, pinShortcut: 'mod+shift+p' });
    manager.setQuickCapturePinned(false);
    manager.hideQuickCaptureWindow();
    expect(manager.getQuickCaptureState()).toEqual({ pinned: true, pinShortcut: 'mod+shift+p' });

    // Re-applying the same setting (any settings save) leaves a changed pin alone.
    manager.setQuickCapturePinned(false);
    manager.setQuickCaptureKeepOpen(true);
    expect(manager.getQuickCaptureState()).toEqual({ pinned: false, pinShortcut: 'mod+shift+p' });
  });

  it('keeps the application menu off the keys the Quick Hack editor handles', () => {
    const { manager } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    const input = { type: 'keyDown', key: 'b', meta: process.platform === 'darwin', control: process.platform !== 'darwin', alt: false, shift: false };

    captureWindow.webContents.emit('before-input-event', { preventDefault: vi.fn() }, input);
    expect(captureWindow.webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);
    captureWindow.webContents.emit('before-input-event', { preventDefault: vi.fn() }, { ...input, key: 'n' });
    expect(captureWindow.webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false);
  });

  it('recognises the Quick Hack editor shortcuts on each platform', () => {
    const key = (key: string, modifiers: Partial<{ meta: boolean; control: boolean; alt: boolean; shift: boolean }>) => ({
      type: 'keyDown', key, meta: false, control: false, alt: false, shift: false, ...modifiers,
    });
    expect(isQuickCaptureOwnedShortcut(key('b', { meta: true }), 'mod+shift+p', 'darwin')).toBe(true);
    expect(isQuickCaptureOwnedShortcut(key('I', { meta: true }), 'mod+shift+p', 'darwin')).toBe(true);
    expect(isQuickCaptureOwnedShortcut(key('P', { meta: true, shift: true }), 'mod+shift+p', 'darwin')).toBe(true);
    expect(isQuickCaptureOwnedShortcut(key('p', { meta: true }), 'mod+shift+p', 'darwin')).toBe(false);
    expect(isQuickCaptureOwnedShortcut(key('b', { meta: true, shift: true }), 'mod+shift+p', 'darwin')).toBe(false);
    expect(isQuickCaptureOwnedShortcut(key('b', { control: true }), 'mod+shift+p', 'darwin')).toBe(false);
    expect(isQuickCaptureOwnedShortcut(key('b', { control: true }), 'mod+shift+p', 'win32')).toBe(true);
    expect(isQuickCaptureOwnedShortcut(key('b', { control: true, alt: true }), 'mod+shift+p', 'linux')).toBe(false);
    expect(isQuickCaptureOwnedShortcut({ ...key('b', { control: true }), type: 'keyUp' }, 'mod+shift+p', 'linux')).toBe(false);

    // A pin shortcut chosen in Settings replaces the default one.
    expect(isQuickCaptureOwnedShortcut(key('k', { control: true, alt: true }), 'mod+alt+k', 'win32')).toBe(true);
    expect(isQuickCaptureOwnedShortcut(key('P', { control: true, shift: true }), 'mod+alt+k', 'win32')).toBe(false);
    expect(isQuickCaptureOwnedShortcut(key('P', { control: true, shift: true }), 'none', 'win32')).toBe(false);
  });

  it('sends a changed pin shortcut to an open Quick Hack and its menu handling', () => {
    const { manager } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());

    manager.setQuickCapturePinShortcut('mod+alt+k');
    expect(manager.getQuickCaptureState()).toEqual({ pinned: false, pinShortcut: 'mod+alt+k' });
    expect(captureWindow.webContents.send).toHaveBeenLastCalledWith(
      ELECTRON_CHANNELS.appQuickCaptureStateChanged,
      { pinned: false, pinShortcut: 'mod+alt+k' },
    );

    const mac = process.platform === 'darwin';
    const input = { type: 'keyDown', key: 'k', meta: mac, control: !mac, alt: true, shift: false };
    captureWindow.webContents.emit('before-input-event', { preventDefault: vi.fn() }, input);
    expect(captureWindow.webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);

    // Every settings save applies it again; an unchanged shortcut sends nothing.
    const sends = captureWindow.webContents.send.mock.calls.length;
    manager.setQuickCapturePinShortcut('mod+alt+k');
    expect(captureWindow.webContents.send).toHaveBeenCalledTimes(sends);
  });

  it('creates a hidden draft in background mode and reveals it only when HackDesk is opened', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager } = createManagerWithWindow();
    manager.closeMainWindow();
    manager.confirmClose();
    mockState.state.lastWindow = null;
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());

    const submission = manager.submitQuickCapture('# Background draft');
    const hiddenMain = getMockWindow(manager.getMainWindow());
    const command = hiddenMain.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];
    expect(command).toEqual(expect.objectContaining({ content: '# Background draft' }));
    expect(hiddenMain.show).not.toHaveBeenCalled();

    manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: true });
    await expect(submission).resolves.toEqual({ accepted: true });

    expect(captureWindow.hide).toHaveBeenCalledOnce();
    expect(hiddenMain.show).not.toHaveBeenCalled();
    expect(app.setActivationPolicy).toHaveBeenCalledTimes(1);

    manager.showAndFocusMainWindow();
    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular');
    expect(hiddenMain.show).toHaveBeenCalledOnce();
    expect(hiddenMain.focus).toHaveBeenCalledOnce();
  });

  it('brings back the window it is given, or the last one used once that is closed', () => {
    const { manager, window } = createManagerWithWindow();
    const second = getMockWindow(manager.newMainWindow());
    second.focus();
    expect(manager.isMainWindowFocused()).toBe(true);
    window.focus.mockClear();
    second.focus.mockClear();

    manager.showAndFocusMainWindow(window.webContents.id);
    expect(window.focus).toHaveBeenCalledOnce();
    expect(second.focus).not.toHaveBeenCalled();
    manager.showAndFocusMainWindow(-1);
    expect(window.focus.mock.calls.length + second.focus.mock.calls.length).toBe(2);
  });

  it('shows the draft on Linux when Quick Hack captured it with every window closed', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    const { manager } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    captureWindow.emit('ready-to-show');
    manager.closeMainWindow();
    manager.confirmClose();

    const submission = manager.submitQuickCapture('# Linux draft');
    const hiddenMain = getMockWindow(manager.getMainWindow());
    const command = hiddenMain.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];
    manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: true });
    await expect(submission).resolves.toEqual({ accepted: true });

    expect(captureWindow.hide).toHaveBeenCalledOnce();
    expect(hiddenMain.show).toHaveBeenCalledOnce();
    expect(hiddenMain.focus).toHaveBeenCalledOnce();
    expect(app.quit).not.toHaveBeenCalled();
  });

  it('returns to main after Quick Hack opened from the main window is accepted', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    const { manager, window } = createManagerWithWindow();
    window.focus();
    manager.showQuickCaptureWindow();
    window.show.mockClear();
    window.focus.mockClear();
    const submission = manager.submitQuickCapture('# Draft');
    const command = window.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];

    manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: true });

    await expect(submission).resolves.toEqual({ accepted: true });
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
  });

  it('keeps quick capture open when the main window rejects the submission', async () => {
    const { manager, window } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    window.show.mockClear();
    const submission = manager.submitQuickCapture('# Capture');
    const command = window.webContents.send.mock.calls.find(([channel]) => (
      channel === ELECTRON_CHANNELS.appCommand
    ))?.[1];

    manager.resolveQuickCaptureSubmission({
      requestId: command.requestId,
      accepted: false,
      error: 'Connect HackMD in Settings before capturing here.',
    });

    await expect(submission).resolves.toEqual({
      accepted: false,
      error: 'Connect HackMD in Settings before capturing here.',
    });
    expect(captureWindow.hide).not.toHaveBeenCalled();
    expect(captureWindow.focus).toHaveBeenCalled();
    expect(window.show).not.toHaveBeenCalled();
  });

  it('ignores unknown quick capture acknowledgements', () => {
    const { manager } = createManagerWithWindow();

    expect(() => manager.resolveQuickCaptureSubmission({
      requestId: 'unknown-request',
      accepted: true,
    })).not.toThrow();
    expect(mockState.state.writeLog).toHaveBeenCalledWith(
      'main',
      'received unknown quick capture submission acknowledgement',
      { requestId: 'unknown-request' },
      'warn',
    );
  });

  it('sends app menu commands to the main window when quick capture is focused', () => {
    const { manager, window } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());

    expect(mockState.BrowserWindowMock.getFocusedWindow()).toBe(captureWindow);

    manager.sendCommandToMainWindow({ type: 'refresh' });

    expect(window.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, { type: 'refresh' });
    expect(captureWindow.webContents.send).not.toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, expect.anything());
  });

  it('sends a message to the window in front, unless that is another app or Quick Hack', () => {
    const { manager, window } = createManagerWithWindow();
    const command = { type: 'app:notify', message: 'Time is up' } as const;
    window.isFocused.mockReturnValue(true);
    expect(manager.sendCommandToWindowInFront(command)).toBe(true);
    expect(window.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, command);
    window.isFocused.mockReturnValue(false);
    window.webContents.send.mockClear();
    expect(manager.sendCommandToWindowInFront(command)).toBe(false);
    expect(window.webContents.send).not.toHaveBeenCalled();
  });

  it('drops expired queued quick capture commands and preserves the submission', async () => {
    const { manager, window } = createManagerWithWindow();
    window.isLoadingValue = true;

    const submission = manager.submitQuickCapture('# Later');

    expect(window.webContents.send).not.toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, expect.anything());

    await vi.advanceTimersByTimeAsync(15_000);
    await expect(submission).resolves.toEqual({
      accepted: false,
      error: 'Quick Hack did not reach HackDesk. Your text is still here.',
    });

    window.isLoadingValue = false;
    window.webContents.emit('did-finish-load');

    expect(window.webContents.send).not.toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, expect.objectContaining({
      type: 'quick-capture:create-draft',
    }));
  });

  it('refuses an empty capture without contacting the main window', async () => {
    const { manager, window } = createManagerWithWindow();

    await expect(manager.submitQuickCapture('  \n ')).resolves.toEqual({
      accepted: false,
      error: 'Write something before capturing.',
    });
    expect(window.webContents.send).not.toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, expect.anything());
  });

  it('delivers a queued capture once the main window finishes loading', async () => {
    const { manager, window } = createManagerWithWindow();
    window.isLoadingValue = true;
    const submission = manager.submitQuickCapture('# Queued');

    await vi.advanceTimersByTimeAsync(5_000);
    window.isLoadingValue = false;
    window.webContents.emit('did-finish-load');
    const command = window.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];
    expect(command).toEqual(expect.objectContaining({ type: 'quick-capture:create-draft', content: '# Queued' }));

    manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: true });
    await expect(submission).resolves.toEqual({ accepted: true });
  });

  it('reopens Quick Hack and forgets the capture when the main window never answers', async () => {
    const { manager, window } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    captureWindow.focus.mockClear();
    const submission = manager.submitQuickCapture('# Unanswered');
    const command = window.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];

    await vi.advanceTimersByTimeAsync(15_000);

    await expect(submission).resolves.toEqual({
      accepted: false,
      error: 'Quick Hack did not reach HackDesk. Your text is still here.',
    });
    expect(captureWindow.focus).toHaveBeenCalled();

    // A late answer belongs to nothing any more.
    manager.resolveQuickCaptureSubmission({ requestId: command.requestId, accepted: true });
    expect(mockState.state.writeLog).toHaveBeenCalledWith(
      'main',
      'received unknown quick capture submission acknowledgement',
      { requestId: command.requestId },
      'warn',
    );
    expect(window.webContents.session.flushStorageData).not.toHaveBeenCalled();
  });

  it('settles concurrent captures by their own request ids', async () => {
    const { manager, window } = createManagerWithWindow();
    const first = manager.submitQuickCapture('# First');
    const second = manager.submitQuickCapture('# Second');
    const [firstCommand, secondCommand] = window.webContents.send.mock.calls
      .filter(([channel]) => channel === ELECTRON_CHANNELS.appCommand)
      .map(([, command]) => command);
    expect(firstCommand.requestId).not.toBe(secondCommand.requestId);

    manager.resolveQuickCaptureSubmission({ requestId: secondCommand.requestId, accepted: false, error: 'No vault.' });
    manager.resolveQuickCaptureSubmission({ requestId: firstCommand.requestId, accepted: true });

    await expect(first).resolves.toEqual({ accepted: true });
    await expect(second).resolves.toEqual({ accepted: false, error: 'No vault.' });
  });

  it('answers no-window for an agent request while no main window is open, and opens none', async () => {
    const manager = new WindowManager();

    await expect(manager.requestForAgent('agent:editor-snapshot', {})).resolves.toEqual({ status: 'no-window' });
    expect(mockState.state.windows).toHaveLength(0);
  });

  it('asks the main window for an agent request without focusing it, and settles with its answer', async () => {
    const { manager, window } = createManagerWithWindow();
    window.focus();
    window.focus.mockClear();
    window.show.mockClear();
    const request = manager.requestForAgent('agent:run-action', { commandId: 'open-note', note: 'draft://d1', args: {}, confirmed: null });
    const command = window.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];
    expect(command).toEqual({ type: 'agent:run-action', commandId: 'open-note', note: 'draft://d1', args: {}, confirmed: null, requestId: expect.any(String), expiresAt: expect.any(Number) });

    // An answer of another kind under the same id is not this request's answer.
    manager.resolveAgentRequest({ requestId: command.requestId, type: 'agent:editor-snapshot', snapshot: { workspace: null, tabs: [], activeTab: null } });
    expect(mockState.state.writeLog).toHaveBeenCalledWith('main', 'received unknown agent request acknowledgement', {
      requestId: command.requestId,
      type: 'agent:editor-snapshot',
    }, 'warn');

    manager.resolveAgentRequest({ requestId: command.requestId, type: 'agent:run-action', said: 'Opened the note.' });
    await expect(request).resolves.toEqual({
      status: 'answered',
      ack: { requestId: command.requestId, type: 'agent:run-action', said: 'Opened the note.' },
    });
    expect(window.focus).not.toHaveBeenCalled();
    expect(window.show).not.toHaveBeenCalled();
  });

  it('asks the window it is told to, while that one is open', async () => {
    const { manager, window } = createManagerWithWindow();
    const other = manager.createMainWindow() as unknown as typeof window;
    other.focus();
    const input = { commandId: 'delete-note', note: null, args: {}, confirmed: null };
    void manager.requestForAgent('agent:run-action', input, window as never);
    expect(window.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, expect.objectContaining({ commandId: 'delete-note' }));
    expect(other.webContents.send).not.toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, expect.anything());
    await expect(manager.requestForAgent('agent:run-action', input, null)).resolves.toEqual({ status: 'no-window' });
  });

  it('times out an agent request the main window never answers', async () => {
    const { manager, window } = createManagerWithWindow();
    window.focus();
    const request = manager.requestForAgent('agent:editor-snapshot', {});

    // The window waits for a note to show, and then has to say that it didn't.
    const slow = manager.requestForAgent('agent:run-action', { commandId: 'open-note', note: 'draft://d1', args: {}, confirmed: null });
    const settled = vi.fn();
    void slow.then(settled);

    await vi.advanceTimersByTimeAsync(10_000);

    await expect(request).resolves.toEqual({ status: 'timed-out' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(slow).resolves.toEqual({ status: 'timed-out' });
  });

  it('answers every waiting capture when the Quick Hack window is destroyed', async () => {
    const { manager, window } = createManagerWithWindow();
    const captureWindow = getMockWindow(manager.showQuickCaptureWindow());
    const first = manager.submitQuickCapture('# First');
    const second = manager.submitQuickCapture('# Second');
    const firstCommand = window.webContents.send.mock.calls.find(([channel]) => channel === ELECTRON_CHANNELS.appCommand)?.[1];

    captureWindow.destroy();

    const closed = {
      accepted: false,
      error: 'Quick Hack closed before HackDesk could create the draft. Your text is still saved.',
    };
    await expect(first).resolves.toEqual(closed);
    await expect(second).resolves.toEqual(closed);
    manager.resolveQuickCaptureSubmission({ requestId: firstCommand.requestId, accepted: true });
    expect(mockState.state.writeLog).toHaveBeenCalledWith(
      'main',
      'received unknown quick capture submission acknowledgement',
      { requestId: firstCommand.requestId },
      'warn',
    );
  });
});

describe('WindowManager multi-window', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockState.state.lastWindow = null;
    mockState.state.windows = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('tracks every created main window and keeps the focused one current', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());

    expect(manager.getMainWindows()).toHaveLength(2);
    second.focus();
    expect(manager.getMainWindow()).toBe(second);
    first.focus();
    expect(manager.getMainWindow()).toBe(first);
  });

  it('fits the first window on a screen scaled smaller than the default window', () => {
    // A 1920×1080 screen at 200% display scaling is 960×540 in window units.
    const primary = mockState.state.primaryDisplay;
    mockState.state.primaryDisplay = { workArea: { x: 0, y: 0, width: 960, height: 540 } };
    try {
      const window = getMockWindow(new WindowManager().createMainWindow());

      expect(window.options).toEqual(expect.objectContaining({
        x: 0, y: 0, width: 960, height: 540, minWidth: 900, minHeight: 540,
      }));
    } finally {
      mockState.state.primaryDisplay = primary;
    }
  });

  it('cascades a new window off the focused one', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    first.getBounds.mockReturnValue({ x: 100, y: 100, width: 1180, height: 760 });
    const second = getMockWindow(manager.newMainWindow());

    expect(second.options).toEqual(expect.objectContaining({ x: 132, y: 132 }));
    expect(manager.getMainWindows()).toHaveLength(2);
  });

  it('closes one window without disturbing the other', () => {
    const manager = new WindowManager();
    const first = createListeningWindow(manager);
    const second = createListeningWindow(manager);

    manager.closeMainWindow(first as unknown as BrowserWindow);
    expect(first.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCloseRequested, { source: 'window-button' });
    expect(second.webContents.send).not.toHaveBeenCalledWith(ELECTRON_CHANNELS.appCloseRequested, expect.anything());

    manager.confirmClose(first as unknown as BrowserWindow);
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(second.destroy).not.toHaveBeenCalled();
    expect(manager.getMainWindows()).toHaveLength(1);
  });

  it('quits only after every window confirms during app quit', () => {
    const manager = new WindowManager();
    const first = createListeningWindow(manager);
    const second = createListeningWindow(manager);
    const event = { preventDefault: vi.fn(), defaultPrevented: false };

    manager.handleBeforeQuit(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(first.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCloseRequested, { source: 'app-quit' });
    expect(second.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCloseRequested, { source: 'app-quit' });

    // A clean window answers at once; the app must wait for the window still asking.
    manager.confirmClose(first as unknown as BrowserWindow);
    expect(app.quit).not.toHaveBeenCalled();
    manager.confirmClose(second as unknown as BrowserWindow);
    expect(app.quit).toHaveBeenCalledOnce();
  });

  it('stops the app quit when any window keeps its unsaved changes', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());
    manager.handleBeforeQuit({ preventDefault: vi.fn(), defaultPrevented: false });

    manager.confirmClose(first as unknown as BrowserWindow);
    manager.cancelClose(second as unknown as BrowserWindow);
    expect(app.quit).not.toHaveBeenCalled();
    // A late answer from a window after the quit stopped changes nothing.
    manager.confirmClose(second as unknown as BrowserWindow);
    expect(app.quit).not.toHaveBeenCalled();
    expect(first.destroy).not.toHaveBeenCalled();
    expect(second.destroy).not.toHaveBeenCalled();
  });

  it('finishes the app quit when the last window it waited for goes away', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());
    manager.handleBeforeQuit({ preventDefault: vi.fn(), defaultPrevented: false });

    manager.confirmClose(first as unknown as BrowserWindow);
    second.destroy();
    expect(app.quit).toHaveBeenCalledOnce();
  });

  it('trusts IPC senders from any main window', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());

    for (const window of [first, second]) {
      expect(manager.isTrustedIpcSender(
        { sender: window.webContents, senderFrame: window.webContents.mainFrame } as never,
        ELECTRON_CHANNELS.settingsGet,
      )).toBe(true);
      expect(manager.isTrustedIpcSender(
        { sender: window.webContents, senderFrame: window.webContents.mainFrame } as never,
        ELECTRON_CHANNELS.appSubmitQuickCapture,
      )).toBe(false);
    }
  });

  it('broadcasts to every main window', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());

    manager.setThemeSurface('#fff');
    expect(first.setBackgroundColor).toHaveBeenCalledWith('#fff');
    expect(second.setBackgroundColor).toHaveBeenCalledWith('#fff');
    manager.sendToAllMainWindows(ELECTRON_CHANNELS.providersDidChange, 'vault', { workspace: 'A' });
    expect(first.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.providersDidChange, 'vault', { workspace: 'A' });
    expect(second.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.providersDidChange, 'vault', { workspace: 'A' });
  });

  describe('translucency', () => {
    const originalPlatform = process.platform;
    afterEach(() => {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
      mockState.state.nativeTheme.themeSource = 'system';
    });

    it('keeps translucent macOS windows transparent, on the level\'s material, in the theme\'s appearance', () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const manager = new WindowManager();
      const window = getMockWindow(manager.createMainWindow());

      manager.setThemeSurface('#202022', 'dark');
      expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#202022');
      expect(mockState.state.nativeTheme.themeSource).toBe('system');

      manager.setWindowTranslucency('clear');
      expect(window.setVibrancy).toHaveBeenLastCalledWith('fullscreen-ui');
      expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#00000000');
      expect(mockState.state.nativeTheme.themeSource).toBe('dark');

      // A theme change while translucent keeps the window clear.
      manager.setThemeSurface('#fdfdfd', 'light');
      expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#00000000');
      expect(mockState.state.nativeTheme.themeSource).toBe('light');

      manager.setWindowTranslucency('off');
      expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#fdfdfd');
      expect(mockState.state.nativeTheme.themeSource).toBe('system');
    });

    it('does nothing to windows elsewhere', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const manager = new WindowManager();
      const window = getMockWindow(manager.createMainWindow());
      manager.setThemeSurface('#fdfdfd', 'light');
      manager.setWindowTranslucency('clear');
      expect(window.setVibrancy).not.toHaveBeenCalled();
      expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#fdfdfd');
    });
  });

  it('reports presentation state for the requesting window', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());
    second.isFullScreenValue = true;

    second.isMaximizedValue = true;

    expect(manager.getWindowPresentationStateForSender(first.webContents as never)).toEqual({ fullScreen: false, maximized: false });
    expect(manager.getWindowPresentationStateForSender(second.webContents as never)).toEqual({ fullScreen: true, maximized: true });
  });

  it('resolves close-targeted IPC against the sending window', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    getMockWindow(manager.createMainWindow());
    emitClose(first);

    manager.cancelCloseForSender(first.webContents as never);
    manager.confirmClose(first as unknown as BrowserWindow);
    expect(first.destroy).not.toHaveBeenCalled();
  });

  it('routes menu commands to the clicked window and falls back to the focused one', () => {
    const manager = new WindowManager();
    const first = getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());
    second.focus();

    manager.sendCommandToWindow({ type: 'refresh' }, first as unknown as BrowserWindow);
    expect(first.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, { type: 'refresh' });
    expect(second.webContents.send).not.toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, { type: 'refresh' });

    manager.sendCommandToWindow({ type: 'refresh' }, null);
    expect(second.webContents.send).toHaveBeenCalledWith(ELECTRON_CHANNELS.appCommand, { type: 'refresh' });
  });

  it('focuses a window from the Window menu, restoring it when minimized', () => {
    const manager = new WindowManager();
    getMockWindow(manager.createMainWindow());
    const second = getMockWindow(manager.createMainWindow());
    second.isMinimized.mockReturnValue(true);
    second.show.mockClear();
    second.focus.mockClear();

    manager.focusMainWindow(second as unknown as BrowserWindow);
    expect(second.restore).toHaveBeenCalledOnce();
    expect(second.show).toHaveBeenCalledOnce();
    expect(second.focus).toHaveBeenCalledOnce();
  });

  it('notifies menu listeners on open, focus, title change and close', () => {
    const manager = new WindowManager();
    const listener = vi.fn();
    manager.onMenuStateChanged(listener);

    const first = getMockWindow(manager.createMainWindow());
    expect(listener).toHaveBeenCalledTimes(2);
    first.emit('focus');
    expect(listener).toHaveBeenCalledTimes(3);
    first.emit('page-title-updated');
    expect(listener).toHaveBeenCalledTimes(4);

    const unsubscribe = manager.onMenuStateChanged(vi.fn());
    unsubscribe();
    emitClose(first);
    manager.confirmClose(first as unknown as BrowserWindow);
    expect(listener).toHaveBeenCalledTimes(5);
  });

  it('boots a new window into the requested workspace via its URL', () => {
    const manager = new WindowManager();
    const window = getMockWindow(manager.newMainWindow({
      workspace: { type: 'team', label: 'Atlas', teamPath: 'atlas' },
    }));

    const calls = window.loadURL.mock.calls as unknown[][];
    const url = calls[0][0] as string;
    expect(url.startsWith('hackdesk://renderer/index.html?workspace=')).toBe(true);
    expect(decodeURIComponent(url)).toContain('"team"');
    expect(decodeURIComponent(url)).toContain('atlas');
  });

  it('opens a plain window without a workspace param by default', () => {
    const manager = new WindowManager();
    const window = getMockWindow(manager.newMainWindow());

    expect(window.loadURL).toHaveBeenCalledWith('hackdesk://renderer/index.html');
  });

  it('passes a renderer platform override only when unpackaged and valid', () => {
    const previous = process.env.HACKDESK_RENDERER_PLATFORM;
    const appWithPackaged = app as unknown as { isPackaged?: boolean };
    const previousPackaged = appWithPackaged.isPackaged;
    try {
      appWithPackaged.isPackaged = false;
      process.env.HACKDESK_RENDERER_PLATFORM = 'linux';
      const manager = new WindowManager();
      const overridden = getMockWindow(manager.createMainWindow());
      expect((overridden.options as { webPreferences?: { additionalArguments?: string[] } }).webPreferences?.additionalArguments)
        .toEqual(['--hackdesk-renderer-platform=linux']);

      process.env.HACKDESK_RENDERER_PLATFORM = 'solaris';
      const invalid = getMockWindow(manager.createMainWindow());
      expect((invalid.options as { webPreferences?: { additionalArguments?: string[] } }).webPreferences?.additionalArguments)
        .toBeUndefined();

      appWithPackaged.isPackaged = true;
      process.env.HACKDESK_RENDERER_PLATFORM = 'linux';
      const packaged = getMockWindow(manager.createMainWindow());
      expect((packaged.options as { webPreferences?: { additionalArguments?: string[] } }).webPreferences?.additionalArguments)
        .toBeUndefined();
    } finally {
      appWithPackaged.isPackaged = previousPackaged;
      if (previous === undefined) delete process.env.HACKDESK_RENDERER_PLATFORM;
      else process.env.HACKDESK_RENDERER_PLATFORM = previous;
    }
  });
});
