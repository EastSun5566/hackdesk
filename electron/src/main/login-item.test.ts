import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildAutostartEntry, getLoginItem, LOGIN_FLAG, refreshLinuxAutostart, setLoginItem, wasOpenedAtLogin } from './login-item';

const homes: string[] = [];

async function tempHome() {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-login-item-'));
  homes.push(home);
  return home;
}

function fakeApp(settings: Partial<Electron.LoginItemSettings> = {}) {
  return {
    getLoginItemSettings: vi.fn(() => ({
      openAtLogin: false,
      wasOpenedAtLogin: false,
      status: 'not-registered',
      executableWillLaunchAtLogin: false,
      launchItems: [],
      ...settings,
    } as Electron.LoginItemSettings)),
    setLoginItemSettings: vi.fn(),
    getAppPath: vi.fn(() => '/src/hackdesk'),
  };
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })));
});

describe('opening at login on Linux', () => {
  async function linux(env: Record<string, string> = {}) {
    const home = await tempHome();
    const deps = { app: fakeApp(), platform: 'linux' as const, execPath: '/opt/HackDesk/hackdesk', defaultApp: false, env, homedir: home };
    return { home, deps, entryPath: join(home, '.config', 'autostart', 'hackdesk.desktop') };
  }

  it('writes an autostart entry that starts HackDesk with the login flag, and removes it', async () => {
    const { deps, entryPath } = await linux();
    expect(await getLoginItem(deps)).toEqual({ supported: true, openAtLogin: false, requiresApproval: false, managedElsewhere: false });

    expect(await setLoginItem(true, deps)).toMatchObject({ openAtLogin: true });
    const entry = await readFile(entryPath, 'utf8');
    expect(entry).toContain(`Exec="/opt/HackDesk/hackdesk" "${LOGIN_FLAG}"\n`);
    expect(entry).toContain('TryExec=/opt/HackDesk/hackdesk\n');
    expect(entry).toContain('X-HackDesk-Autostart=/opt/HackDesk/hackdesk\n');

    expect(await setLoginItem(false, deps)).toMatchObject({ openAtLogin: false });
    await expect(readFile(entryPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('starts the AppImage file rather than its temporary mount, and follows XDG_CONFIG_HOME', async () => {
    const home = await tempHome();
    const deps = {
      app: fakeApp(),
      platform: 'linux' as const,
      execPath: '/tmp/.mount_HackDe/hackdesk',
      defaultApp: false,
      env: { APPDIR: '/tmp/.mount_HackDe', APPIMAGE: '/home/me/Apps/HackDesk "beta".AppImage', XDG_CONFIG_HOME: join(home, 'cfg') },
      homedir: home,
    };
    await setLoginItem(true, deps);

    expect(await readFile(join(home, 'cfg', 'autostart', 'hackdesk.desktop'), 'utf8'))
      .toContain(`Exec="/home/me/Apps/HackDesk \\\\"beta\\\\".AppImage" "${LOGIN_FLAG}"\n`);
  });

  // GLib, which gnome-session and MATE read entries with, takes only a lowercase `true` or `1` as true.
  it.each([
    'Hidden=true',
    'Hidden=1',
    'X-GNOME-Autostart-enabled=false',
    'X-GNOME-Autostart-enabled=0',
    'X-GNOME-Autostart-enabled=True',
    'X-MATE-Autostart-enabled=false',
  ])('shows an entry the desktop turned off with %s as off', async (line) => {
    const { deps, entryPath } = await linux();
    await setLoginItem(true, deps);
    const entry = await readFile(entryPath, 'utf8');
    await writeFile(entryPath, entry.replace('X-GNOME-Autostart-enabled=true\n', `${line}\n`));

    expect(await getLoginItem(deps)).toMatchObject({ openAtLogin: false });
    expect(await refreshLinuxAutostart(deps)).toBe(false);
  });

  it.each(['Hidden=false', 'Hidden=True', 'X-GNOME-Autostart-enabled=1'])('shows an entry with %s, which the desktop starts, as on', async (line) => {
    const { deps, entryPath } = await linux();
    await setLoginItem(true, deps);
    const entry = await readFile(entryPath, 'utf8');
    await writeFile(entryPath, entry.replace('X-GNOME-Autostart-enabled=true\n', `${line}\n`));

    expect(await getLoginItem(deps)).toMatchObject({ openAtLogin: true });
  });

  it('leaves an autostart entry the user wrote alone', async () => {
    const { deps, entryPath } = await linux();
    await mkdir(join(entryPath, '..'), { recursive: true });
    await writeFile(entryPath, '[Desktop Entry]\nType=Application\nExec=hackdesk --some-flag\n');

    expect(await setLoginItem(false, deps)).toEqual({ supported: true, openAtLogin: true, requiresApproval: false, managedElsewhere: true });
    expect(await readFile(entryPath, 'utf8')).toContain('--some-flag');
    expect(await refreshLinuxAutostart(deps)).toBe(false);
  });

  it('points its entry at the AppImage after it moved', async () => {
    const home = await tempHome();
    const at = (appImage: string) => ({
      app: fakeApp(), platform: 'linux' as const, execPath: '/tmp/.mount/hackdesk', defaultApp: false, homedir: home,
      env: { APPDIR: '/tmp/.mount', APPIMAGE: appImage },
    });
    await setLoginItem(true, at('/home/me/Downloads/HackDesk.AppImage'));

    expect(await refreshLinuxAutostart(at('/home/me/Downloads/HackDesk.AppImage'))).toBe(false);
    expect(await refreshLinuxAutostart(at('/home/me/Apps/HackDesk.AppImage'))).toBe(true);
    expect(await readFile(join(home, '.config', 'autostart', 'hackdesk.desktop'), 'utf8'))
      .toBe(buildAutostartEntry('/home/me/Apps/HackDesk.AppImage', [LOGIN_FLAG]));
  });

  it('starts an unpackaged run with its app folder', async () => {
    const { deps, entryPath } = await linux();
    await setLoginItem(true, { ...deps, execPath: '/repo/node_modules/electron/dist/electron', defaultApp: true });

    expect(await readFile(entryPath, 'utf8'))
      .toContain(`Exec="/repo/node_modules/electron/dist/electron" "/src/hackdesk" "${LOGIN_FLAG}"\n`);
  });

  it('cannot start a program whose path has a percent sign', async () => {
    const { deps } = await linux();

    expect(await getLoginItem({ ...deps, execPath: '/opt/100%/hackdesk' })).toMatchObject({ supported: false });
  });
});

describe('opening at login on Windows', () => {
  const exe = 'C:\\HackDesk\\HackDesk.exe';
  const launchItem = (name: string, enabled: boolean) => ({ name, path: exe, args: [LOGIN_FLAG], scope: 'user' as const, enabled });

  it('adds a Run entry with the login flag and reads it back', async () => {
    const app = fakeApp({ launchItems: [launchItem('me.eastsun.hackdesk', true)] });
    const deps = { app, platform: 'win32' as const, execPath: exe, defaultApp: false };

    expect(await setLoginItem(true, deps)).toMatchObject({ supported: true, openAtLogin: true });
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true, path: exe, args: [LOGIN_FLAG], enabled: true, name: 'me.eastsun.hackdesk',
    });
    expect(app.getLoginItemSettings).toHaveBeenCalledWith({ path: exe, args: [LOGIN_FLAG] });
  });

  it('shows an entry Task Manager turned off as off', async () => {
    const app = fakeApp({ launchItems: [launchItem('me.eastsun.hackdesk', false)] });

    expect(await getLoginItem({ app, platform: 'win32', execPath: exe, defaultApp: false }))
      .toMatchObject({ openAtLogin: false });
  });

  it('keeps an unpackaged run apart from the installed HackDesk', async () => {
    const app = fakeApp({ launchItems: [launchItem('me.eastsun.hackdesk', true)] });
    const deps = { app, platform: 'win32' as const, execPath: exe, defaultApp: true };

    expect(await getLoginItem(deps)).toMatchObject({ openAtLogin: false });
    await setLoginItem(true, deps);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith(expect.objectContaining({
      name: 'me.eastsun.hackdesk.dev', args: ['/src/hackdesk', LOGIN_FLAG],
    }));
  });
});

describe('opening at login on macOS', () => {
  it('registers the app and says when System Settings must allow it', async () => {
    const app = fakeApp({ status: 'requires-approval' });

    expect(await setLoginItem(true, { app, platform: 'darwin', defaultApp: false }))
      .toEqual({ supported: true, openAtLogin: true, requiresApproval: true, managedElsewhere: false });
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true });
  });

  it('does not register Electron itself from an unpackaged run', async () => {
    const app = fakeApp();

    expect(await setLoginItem(true, { app, platform: 'darwin', defaultApp: true })).toMatchObject({ supported: false });
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });
});

describe('telling a login from the user opening HackDesk', () => {
  it('reads the login flag on Windows and Linux, and asks macOS', () => {
    expect(wasOpenedAtLogin(['hackdesk', LOGIN_FLAG], { app: fakeApp(), platform: 'linux' })).toBe(true);
    expect(wasOpenedAtLogin(['hackdesk'], { app: fakeApp({ wasOpenedAtLogin: true }), platform: 'win32' })).toBe(false);
    expect(wasOpenedAtLogin(['HackDesk'], { app: fakeApp({ wasOpenedAtLogin: true }), platform: 'darwin' })).toBe(true);
    expect(wasOpenedAtLogin(['HackDesk'], { app: fakeApp(), platform: 'darwin' })).toBe(false);
  });
});
