import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  globalShortcut: {
    register: vi.fn(),
    unregister: vi.fn(),
  },
  writeLog: vi.fn(),
}));

vi.mock('electron', () => ({
  globalShortcut: mocks.globalShortcut,
}));

vi.mock('./logging', () => ({
  writeLog: mocks.writeLog,
}));

import {
  getQuickCaptureShortcutStatus,
  registerQuickCaptureGlobalShortcut,
  unregisterQuickCaptureGlobalShortcut,
} from './global-shortcuts';

describe('quick capture global shortcut', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.globalShortcut.register.mockReturnValue(true);
    unregisterQuickCaptureGlobalShortcut(mocks.globalShortcut);
    registerQuickCaptureGlobalShortcut(vi.fn(), 'none', mocks.globalShortcut);
    vi.clearAllMocks();
    mocks.globalShortcut.register.mockReturnValue(true);
  });

  it('registers Control+Alt+H by default and toggles quick capture when triggered', () => {
    const onPressed = vi.fn();

    const registered = registerQuickCaptureGlobalShortcut(onPressed, undefined, mocks.globalShortcut);

    expect(registered).toBe(true);
    expect(mocks.globalShortcut.register).toHaveBeenCalledWith('Control+Alt+H', expect.any(Function));

    const callback = mocks.globalShortcut.register.mock.calls[0]?.[1];
    callback?.();

    expect(onPressed).toHaveBeenCalledOnce();
    expect(getQuickCaptureShortcutStatus({ platform: 'darwin' })).toEqual({ shortcut: 'control+alt+h', registered: true, wayland: false });
  });

  it('logs a warning when registration fails without throwing', () => {
    const onPressed = vi.fn();
    mocks.globalShortcut.register.mockReturnValueOnce(false);

    const registered = registerQuickCaptureGlobalShortcut(onPressed, 'control+alt+h', mocks.globalShortcut);

    expect(registered).toBe(false);
    expect(mocks.writeLog).toHaveBeenCalledWith(
      'main',
      'failed to register Quick Hack global shortcut',
      { accelerator: 'Control+Alt+H' },
      'warn',
    );
    expect(getQuickCaptureShortcutStatus({ platform: 'darwin' })).toEqual({ shortcut: 'control+alt+h', registered: false, wayland: false });

    // The next settings save retries, in case the other app let the keys go.
    expect(registerQuickCaptureGlobalShortcut(onPressed, 'control+alt+h', mocks.globalShortcut)).toBe(true);
    expect(getQuickCaptureShortcutStatus({ platform: 'darwin' })).toEqual({ shortcut: 'control+alt+h', registered: true, wayland: false });
  });

  it('survives an accelerator the system rejects', () => {
    mocks.globalShortcut.register.mockImplementationOnce(() => {
      throw new Error('Invalid accelerator');
    });

    expect(registerQuickCaptureGlobalShortcut(vi.fn(), 'mod+alt+q', mocks.globalShortcut)).toBe(false);
    expect(getQuickCaptureShortcutStatus({ platform: 'darwin' })).toEqual({ shortcut: 'mod+alt+q', registered: false, wayland: false });
  });

  it('moves to a hotkey chosen in Settings and lets the old keys go', () => {
    const onPressed = vi.fn();
    registerQuickCaptureGlobalShortcut(onPressed, 'control+alt+h', mocks.globalShortcut);

    expect(registerQuickCaptureGlobalShortcut(onPressed, 'control+shift+space', mocks.globalShortcut)).toBe(true);
    expect(mocks.globalShortcut.unregister).toHaveBeenCalledWith('Control+Alt+H');
    expect(mocks.globalShortcut.register).toHaveBeenLastCalledWith('Control+Shift+Space', expect.any(Function));
    expect(getQuickCaptureShortcutStatus({ platform: 'darwin' })).toEqual({ shortcut: 'control+shift+space', registered: true, wayland: false });

    // Applied again unchanged (any settings save), it stays registered without re-registering.
    registerQuickCaptureGlobalShortcut(onPressed, 'control+shift+space', mocks.globalShortcut);
    expect(mocks.globalShortcut.register).toHaveBeenCalledTimes(2);

    // Turned off, the keys go back to other apps.
    expect(registerQuickCaptureGlobalShortcut(onPressed, 'none', mocks.globalShortcut)).toBe(false);
    expect(mocks.globalShortcut.unregister).toHaveBeenLastCalledWith('Control+Shift+Space');
    expect(mocks.globalShortcut.register).toHaveBeenCalledTimes(2);
    expect(getQuickCaptureShortcutStatus({ platform: 'darwin' })).toEqual({ shortcut: 'none', registered: false, wayland: false });
  });

  it('unregisters the quick capture shortcut', () => {
    registerQuickCaptureGlobalShortcut(vi.fn(), 'control+alt+h', mocks.globalShortcut);

    unregisterQuickCaptureGlobalShortcut(mocks.globalShortcut);

    expect(mocks.globalShortcut.unregister).toHaveBeenCalledWith('Control+Alt+H');
    expect(getQuickCaptureShortcutStatus({ platform: 'darwin' })).toEqual({ shortcut: 'control+alt+h', registered: false, wayland: false });
  });

  it('reports a Wayland session, where the desktop portal holds the hotkey', () => {
    const wayland = { WAYLAND_DISPLAY: 'wayland-0' };
    const status = (deps: Parameters<typeof getQuickCaptureShortcutStatus>[0]) => getQuickCaptureShortcutStatus(deps).wayland;

    expect(status({ platform: 'linux', env: wayland, ozonePlatform: () => '' })).toBe(true);
    // Forced onto XWayland, Electron grabs the keys from the X server itself.
    expect(status({ platform: 'linux', env: wayland, ozonePlatform: () => 'x11' })).toBe(false);
    expect(status({ platform: 'linux', env: {}, ozonePlatform: () => '' })).toBe(false);
    expect(status({ platform: 'darwin', env: wayland, ozonePlatform: () => '' })).toBe(false);
  });
});
