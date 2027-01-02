import { beforeEach, describe, expect, it, vi } from 'vitest';

const trayMocks = vi.hoisted(() => {
  const image = {
    isEmpty: vi.fn(() => false),
    resize: vi.fn(() => image),
    setTemplateImage: vi.fn(),
  };
  const tray = {
    isDestroyed: vi.fn(() => false),
    on: vi.fn(),
    setContextMenu: vi.fn(),
    setImage: vi.fn(),
    setToolTip: vi.fn(),
  };
  const iconListeners: Array<() => void> = [];

  return {
    buildFromTemplate: vi.fn((template: unknown) => template),
    createEmpty: vi.fn(() => image),
    iconListeners,
    image,
    quit: vi.fn(),
    tray,
    Tray: vi.fn(function TrayMock() {
      return tray;
    }),
  };
});

vi.mock('electron', () => ({
  app: {
    getName: () => 'HackDesk',
    quit: trayMocks.quit,
  },
  Menu: {
    buildFromTemplate: trayMocks.buildFromTemplate,
  },
  nativeImage: {
    createEmpty: trayMocks.createEmpty,
  },
  Tray: trayMocks.Tray,
}));

vi.mock('./app-icon', () => ({
  createTrayIcon: () => trayMocks.image,
  onAppIconChanged: (listener: () => void) => {
    trayMocks.iconListeners.push(listener);
    return () => trayMocks.iconListeners.splice(trayMocks.iconListeners.indexOf(listener), 1);
  },
}));

import { createApplicationTray, setApplicationTrayMenu } from './app-tray';

function currentTemplate() {
  return trayMocks.buildFromTemplate.mock.calls.at(-1)?.[0] as Electron.MenuItemConstructorOptions[];
}

describe('createApplicationTray', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    trayMocks.iconListeners.length = 0;
    trayMocks.tray.isDestroyed.mockReturnValue(false);
    trayMocks.image.isEmpty.mockReturnValue(false);
    trayMocks.image.resize.mockReturnValue(trayMocks.image);
  });

  const popup = { id: 'hackdesk.quick-hack.popup', title: 'Quick Hack', description: '', keywords: [], width: 480, height: 320 };
  const quickHack = { id: popup.id, title: 'Quick Hack', popup };

  it('puts popups before the main window action', () => {
    const showMainWindow = vi.fn();
    const runPluginCommand = vi.fn();

    createApplicationTray({ showMainWindow, runPluginCommand }, [quickHack]);

    const template = currentTemplate();
    expect(template.map(({ label, type }) => label ?? type)).toEqual(['Quick Hack', 'Show HackDesk', 'separator', 'Quit']);

    template[0]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    template[1]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);

    expect(runPluginCommand).toHaveBeenCalledExactlyOnceWith(quickHack);
    expect(showMainWindow).toHaveBeenCalledOnce();
  });

  it('shows the shortcut that works from any app, and follows a change', () => {
    const actions = { showMainWindow: vi.fn(), runPluginCommand: vi.fn() };
    const tray = createApplicationTray(actions, [{ ...quickHack, shortcut: 'control+alt+h' }]);
    expect(currentTemplate()[0]?.label).toMatch(/^Quick Hack \((⌃⌥H|Ctrl\+Alt\+H)\)$/);

    setApplicationTrayMenu(tray, actions, [{ ...quickHack, shortcut: 'control+shift+space' }]);
    expect(currentTemplate()[0]?.label).toMatch(/^Quick Hack \((⌃⇧Space|Ctrl\+Shift\+Space)\)$/);

    // Turned off, the tray still opens it, without a shortcut to show.
    setApplicationTrayMenu(tray, actions, [{ ...quickHack, shortcut: 'none' }]);
    expect(currentTemplate()[0]?.label).toBe('Quick Hack');
  });

  it('keeps the quit action after a separator', () => {
    createApplicationTray({
      showMainWindow: vi.fn(),
      runPluginCommand: vi.fn(),
    });

    const template = currentTemplate();
    expect(template[1]).toMatchObject({ type: 'separator' });
    expect(template[2]).toMatchObject({ label: 'Quit' });

    template[2]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);

    expect(trayMocks.quit).toHaveBeenCalledOnce();
  });

  it('puts what plugins add between HackDesk\'s own items and Quit', () => {
    const actions = { showMainWindow: vi.fn(), runPluginCommand: vi.fn() };
    const tray = createApplicationTray(actions);
    const command = { id: 'me.timer.start', title: 'Start & Stop' };

    setApplicationTrayMenu(tray, actions, [command, quickHack]);
    expect(currentTemplate().map(({ label, type }) => label ?? type))
      .toEqual(['Quick Hack', 'Show HackDesk', 'separator', 'Start && Stop', 'separator', 'Quit']);
    currentTemplate()[3]?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
    expect(actions.runPluginCommand).toHaveBeenCalledExactlyOnceWith(command);

    setApplicationTrayMenu(tray, actions, [quickHack]);
    expect(currentTemplate()).toHaveLength(4);
  });

  it('follows app icon changes outside macOS, and stops once the tray is gone', () => {
    const platform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      createApplicationTray({ showMainWindow: vi.fn(), runPluginCommand: vi.fn() });
      expect(trayMocks.iconListeners).toHaveLength(1);

      trayMocks.iconListeners[0]();
      expect(trayMocks.tray.setImage).toHaveBeenCalledWith(trayMocks.image);

      trayMocks.tray.isDestroyed.mockReturnValue(true);
      trayMocks.iconListeners[0]();
      expect(trayMocks.tray.setImage).toHaveBeenCalledTimes(1);
      expect(trayMocks.iconListeners).toHaveLength(0);
    } finally {
      Object.defineProperty(process, 'platform', { value: platform });
    }
  });

  it('shows HackDesk on a left click outside macOS, where the menu opens on any click', () => {
    const platform = process.platform;
    try {
      for (const os of ['win32', 'linux'] as const) {
        Object.defineProperty(process, 'platform', { value: os });
        trayMocks.tray.on.mockClear();
        const showMainWindow = vi.fn();
        createApplicationTray({ showMainWindow, runPluginCommand: vi.fn() });
        const click = trayMocks.tray.on.mock.calls.find(([event]) => event === 'click')?.[1] as (() => void) | undefined;
        click?.();
        expect(showMainWindow).toHaveBeenCalledOnce();
      }

      Object.defineProperty(process, 'platform', { value: 'darwin' });
      trayMocks.tray.on.mockClear();
      createApplicationTray({ showMainWindow: vi.fn(), runPluginCommand: vi.fn() });
      expect(trayMocks.tray.on).not.toHaveBeenCalledWith('click', expect.anything());
    } finally {
      Object.defineProperty(process, 'platform', { value: platform });
    }
  });

  it('keeps the fixed menu bar template on macOS', () => {
    const platform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    try {
      createApplicationTray({ showMainWindow: vi.fn(), runPluginCommand: vi.fn() });
      expect(trayMocks.iconListeners).toHaveLength(0);
    } finally {
      Object.defineProperty(process, 'platform', { value: platform });
    }
  });
});
