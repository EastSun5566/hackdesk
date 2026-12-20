import { describe, expect, it, vi } from 'vitest';

import { isTrayAvailable } from './tray-availability';

const missing = () => Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });

describe('isTrayAvailable', () => {
  it('trusts the tray on Windows and macOS without asking', async () => {
    const run = vi.fn();
    await expect(isTrayAvailable('win32', run)).resolves.toBe(true);
    await expect(isTrayAvailable('darwin', run)).resolves.toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('asks the session bus through gdbus whether a panel tray is listening', async () => {
    const run = vi.fn(async () => '(true,)\n');
    await expect(isTrayAvailable('linux', run)).resolves.toBe(true);
    expect(run).toHaveBeenCalledWith('gdbus', expect.arrayContaining(['org.freedesktop.DBus.NameHasOwner', 'org.kde.StatusNotifierWatcher']));

    run.mockResolvedValueOnce('(false,)\n');
    await expect(isTrayAvailable('linux', run)).resolves.toBe(false);
  });

  it('falls back to dbus-send when gdbus is not installed', async () => {
    const run = vi.fn(async (command: string) => {
      if (command === 'gdbus') throw missing();
      return 'method return time=1 sender=org.freedesktop.DBus\n   boolean false\n';
    });
    await expect(isTrayAvailable('linux', run)).resolves.toBe(false);
    expect(run).toHaveBeenLastCalledWith('dbus-send', expect.arrayContaining(['string:org.kde.StatusNotifierWatcher']));
  });

  it('finds no tray when the session bus cannot be reached', async () => {
    const run = vi.fn(async () => { throw Object.assign(new Error('Cannot autolaunch D-Bus without X11 $DISPLAY'), { code: 1 }); });
    await expect(isTrayAvailable('linux', run)).resolves.toBe(false);
  });

  it('assumes a tray when it has no way to ask', async () => {
    const run = vi.fn(async () => { throw missing(); });
    await expect(isTrayAvailable('linux', run)).resolves.toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
