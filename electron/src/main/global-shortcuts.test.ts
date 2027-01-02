import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ writeLog: vi.fn() }));

vi.mock('electron', () => ({ globalShortcut: {} }));
vi.mock('./logging', () => ({ writeLog: mocks.writeLog }));

import { getGlobalShortcutStatus, setGlobalShortcuts } from './global-shortcuts';

const api = { register: vi.fn<(accelerator: string, onPressed: () => void) => boolean>(), unregister: vi.fn() };
const POPUP = 'hackdesk.quick-hack.popup';
const quickHack = (shortcut: string, onPressed = vi.fn()) => ({ commandId: POPUP, shortcut, onPressed });
const getShortcuts = () => getGlobalShortcutStatus({ platform: 'darwin' }).shortcuts;

describe('setGlobalShortcuts', () => {
  beforeEach(() => {
    setGlobalShortcuts([], api);
    vi.clearAllMocks();
    api.register.mockReturnValue(true);
  });

  it('registers a shortcut and runs its command when it is pressed', () => {
    const onPressed = vi.fn();
    setGlobalShortcuts([quickHack('control+alt+h', onPressed)], api);

    expect(api.register).toHaveBeenCalledExactlyOnceWith('Control+Alt+H', expect.any(Function));
    api.register.mock.calls[0]?.[1]();
    expect(onPressed).toHaveBeenCalledOnce();
    expect(getShortcuts()).toEqual({ [POPUP]: { shortcut: 'control+alt+h', registered: true } });
  });

  it('logs one that fails, and tries it again the next time', () => {
    api.register.mockReturnValueOnce(false);
    setGlobalShortcuts([quickHack('control+alt+h')], api);
    expect(mocks.writeLog).toHaveBeenCalledWith('main', 'failed to register a global shortcut', { commandId: POPUP, accelerator: 'Control+Alt+H' }, 'warn');
    expect(getShortcuts()).toEqual({ [POPUP]: { shortcut: 'control+alt+h', registered: false } });

    // The next settings save retries, in case the other app let the keys go.
    setGlobalShortcuts([quickHack('control+alt+h')], api);
    expect(getShortcuts()).toEqual({ [POPUP]: { shortcut: 'control+alt+h', registered: true } });
  });

  it('survives an accelerator the system rejects', () => {
    api.register.mockImplementationOnce(() => {
      throw new Error('Invalid accelerator');
    });
    setGlobalShortcuts([quickHack('mod+alt+q')], api);
    expect(getShortcuts()).toEqual({ [POPUP]: { shortcut: 'mod+alt+q', registered: false } });
  });

  it('moves to new keys and lets the old ones go', () => {
    setGlobalShortcuts([quickHack('control+alt+h')], api);
    setGlobalShortcuts([quickHack('control+shift+space')], api);
    expect(api.unregister).toHaveBeenCalledExactlyOnceWith('Control+Alt+H');
    expect(api.register).toHaveBeenLastCalledWith('Control+Shift+Space', expect.any(Function));

    // Applied again unchanged (any settings save), it stays registered without re-registering.
    setGlobalShortcuts([quickHack('control+shift+space')], api);
    expect(api.register).toHaveBeenCalledTimes(2);

    // Turned off, the keys go back to other apps.
    setGlobalShortcuts([quickHack('none')], api);
    expect(api.unregister).toHaveBeenLastCalledWith('Control+Shift+Space');
    expect(api.register).toHaveBeenCalledTimes(2);
    expect(getShortcuts()).toEqual({ [POPUP]: { shortcut: 'none', registered: false } });
  });

  it('gives back the keys of a command that is gone', () => {
    setGlobalShortcuts([quickHack('control+alt+h')], api);
    setGlobalShortcuts([], api);
    expect(api.unregister).toHaveBeenCalledExactlyOnceWith('Control+Alt+H');
    expect(getShortcuts()).toEqual({});
  });

  it('lets two commands trade their keys', () => {
    const held = new Set<string>();
    const system = {
      register: vi.fn((accelerator: string) => !held.has(accelerator) && Boolean(held.add(accelerator))),
      unregister: vi.fn((accelerator: string) => { held.delete(accelerator); }),
    };
    const other = (shortcut: string) => ({ commandId: 'acme.timer.popup', shortcut, onPressed: vi.fn() });
    setGlobalShortcuts([quickHack('control+alt+h'), other('control+alt+t')], system);
    setGlobalShortcuts([quickHack('control+alt+t'), other('control+alt+h')], system);
    expect(Object.values(getShortcuts()).map(({ registered }) => registered)).toEqual([true, true]);
  });
});

describe('getGlobalShortcutStatus', () => {
  it('reports a Wayland session, where the desktop portal holds the keys', () => {
    const wayland = { WAYLAND_DISPLAY: 'wayland-0' };
    const status = (deps: Parameters<typeof getGlobalShortcutStatus>[0]) => getGlobalShortcutStatus(deps).wayland;

    expect(status({ platform: 'linux', env: wayland, ozonePlatform: () => '' })).toBe(true);
    // Forced onto XWayland, Electron grabs the keys from the X server itself.
    expect(status({ platform: 'linux', env: wayland, ozonePlatform: () => 'x11' })).toBe(false);
    expect(status({ platform: 'linux', env: {}, ozonePlatform: () => '' })).toBe(false);
    expect(status({ platform: 'darwin', env: wayland, ozonePlatform: () => '' })).toBe(false);
  });
});
