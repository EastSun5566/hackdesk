import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  buildDesktopEntry,
  getDesktopEntryStatus,
  quoteExecArgument,
  refreshDesktopEntry,
  setDesktopEntryInstalled,
} from './linux-desktop-entry';

const TEMPLATE = `[Desktop Entry]
Name=HackDesk
Exec=AppRun %U
Terminal=false
Type=Application
Icon=hackdesk
StartupWMClass=hackdesk
X-AppImage-Version=2.0.0
Comment=A hackable HackMD desktop application
Categories=Office;
`;

describe('quoteExecArgument', () => {
  it('quotes a path so spaces, quotes, $ and backslashes reach the app as they are', () => {
    expect(quoteExecArgument('/home/me/Apps/HackDesk.AppImage')).toBe('"/home/me/Apps/HackDesk.AppImage"');
    expect(quoteExecArgument('/home/me/My Apps/HackDesk.AppImage')).toBe('"/home/me/My Apps/HackDesk.AppImage"');
    // Quoting escapes ", `, $ and \ with a backslash; the string value then doubles each backslash.
    expect(quoteExecArgument('/a "b"/$c`d`/e\\f.AppImage'))
      .toBe('"/a \\\\"b\\\\"/\\\\$c\\\\`d\\\\`/e\\\\\\\\f.AppImage"');
  });
});

describe('buildDesktopEntry', () => {
  it('points Exec at the AppImage and keeps what the AppImage says about itself', () => {
    const entry = buildDesktopEntry(TEMPLATE, '/home/me/My Apps/HackDesk.AppImage', '/home/me/.local/share/icons/hackdesk.png');

    expect(entry).toBe(`[Desktop Entry]
Exec="/home/me/My Apps/HackDesk.AppImage" %U
TryExec=/home/me/My Apps/HackDesk.AppImage
Icon=/home/me/.local/share/icons/hackdesk.png
X-HackDesk-AppImage=/home/me/My Apps/HackDesk.AppImage
Name=HackDesk
Terminal=false
Type=Application
StartupWMClass=hackdesk
X-AppImage-Version=2.0.0
Comment=A hackable HackMD desktop application
Categories=Office;
`);
  });

  it('points the actions at the AppImage and leaves their other keys alone', () => {
    const entry = buildDesktopEntry(
      `${TEMPLATE}\n[Desktop Action quick-hack]\nName=Quick Hack\nIcon=quick\nExec=AppRun --quick-capture\n`,
      '/opt/My Apps/HackDesk.AppImage',
      '/i.png',
    );

    expect(entry).toContain(
      '[Desktop Action quick-hack]\nName=Quick Hack\nIcon=quick\nExec="/opt/My Apps/HackDesk.AppImage" --quick-capture\n',
    );
    expect(entry.match(/^Exec=/gm)).toHaveLength(2);
  });

  it('leaves an action that runs another program alone', () => {
    const entry = buildDesktopEntry(`${TEMPLATE}\n[Desktop Action web]\nExec=AppRunner --x\n`, '/a.AppImage', '/i.png');

    expect(entry).toContain('[Desktop Action web]\nExec=AppRunner --x\n');
  });
});

describe('the applications menu entry', () => {
  let home: string;
  let appDir: string;
  let env: { APPIMAGE?: string; APPDIR?: string; XDG_DATA_HOME?: string };
  const deps = () => ({ env, platform: 'linux' as const, homedir: home });
  const entryPath = () => join(home, '.local/share/applications/hackdesk.desktop');
  const iconPath = () => join(home, '.local/share/icons/hicolor/512x512/apps/hackdesk.png');

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'hackdesk-desktop-entry-'));
    appDir = join(home, 'mount');
    await mkdir(join(appDir, 'usr/share/icons/hicolor/512x512/apps'), { recursive: true });
    await writeFile(join(appDir, 'usr/share/icons/hicolor/512x512/apps/hackdesk.png'), 'png');
    // Like the AppImage, whose top-level icon is a link into usr/share.
    await symlink('usr/share/icons/hicolor/512x512/apps/hackdesk.png', join(appDir, 'hackdesk.png'));
    await writeFile(join(appDir, 'hackdesk.desktop'), TEMPLATE);
    env = { APPIMAGE: join(home, 'Applications/HackDesk.AppImage'), APPDIR: appDir };
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('is unavailable outside an AppImage and off Linux', async () => {
    await expect(getDesktopEntryStatus({ ...deps(), env: {} })).resolves.toBe('unavailable');
    await expect(getDesktopEntryStatus({ ...deps(), platform: 'darwin' })).resolves.toBe('unavailable');
    await expect(setDesktopEntryInstalled(true, { ...deps(), env: {} })).resolves.toBe('unavailable');
  });

  it('is unavailable for a path with %, which GNOME cannot start from an entry', async () => {
    env.APPIMAGE = join(home, '100% Apps/HackDesk.AppImage');

    await expect(getDesktopEntryStatus(deps())).resolves.toBe('unavailable');
  });

  it('adds the entry and a copy of the icon, then removes both', async () => {
    await expect(getDesktopEntryStatus(deps())).resolves.toBe('missing');

    await expect(setDesktopEntryInstalled(true, deps())).resolves.toBe('installed');
    const entry = await readFile(entryPath(), 'utf8');
    expect(entry).toContain(`Exec="${env.APPIMAGE}" %U\n`);
    expect(entry).toContain(`Icon=${iconPath()}\n`);
    await expect(readFile(iconPath(), 'utf8')).resolves.toBe('png');
    await expect(getDesktopEntryStatus(deps())).resolves.toBe('installed');

    await expect(setDesktopEntryInstalled(false, deps())).resolves.toBe('missing');
    await expect(readFile(entryPath(), 'utf8')).rejects.toThrow(/ENOENT/);
    await expect(readFile(iconPath(), 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('falls back to the icon under usr/share, then to the icon name, when the top-level icon is missing', async () => {
    await rm(join(appDir, 'hackdesk.png'));

    await setDesktopEntryInstalled(true, deps());
    await expect(readFile(iconPath(), 'utf8')).resolves.toBe('png');
    expect(await readFile(entryPath(), 'utf8')).toContain(`Icon=${iconPath()}\n`);

    await setDesktopEntryInstalled(false, deps());
    await rm(join(appDir, 'usr'), { recursive: true });

    await expect(setDesktopEntryInstalled(true, deps())).resolves.toBe('installed');
    expect(await readFile(entryPath(), 'utf8')).toContain('Icon=hackdesk\n');
    await expect(readFile(iconPath(), 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('writes under XDG_DATA_HOME when it is set', async () => {
    env.XDG_DATA_HOME = join(home, 'data');

    await setDesktopEntryInstalled(true, deps());

    await expect(readFile(join(home, 'data/applications/hackdesk.desktop'), 'utf8')).resolves.toContain('Name=HackDesk');
  });

  it('never touches an entry that another installer wrote', async () => {
    await mkdir(join(home, '.local/share/applications'), { recursive: true });
    await writeFile(entryPath(), '[Desktop Entry]\nName=HackDesk\nExec=/usr/bin/hackdesk\n');

    await expect(getDesktopEntryStatus(deps())).resolves.toBe('external');
    await expect(setDesktopEntryInstalled(true, deps())).resolves.toBe('external');
    await expect(setDesktopEntryInstalled(false, deps())).resolves.toBe('external');
    await expect(refreshDesktopEntry(deps())).resolves.toBe(false);
    await expect(readFile(entryPath(), 'utf8')).resolves.toBe('[Desktop Entry]\nName=HackDesk\nExec=/usr/bin/hackdesk\n');
  });

  it('follows the AppImage when an update renames it or changes its version', async () => {
    env.APPIMAGE = join(home, 'Applications/HackDesk-2.0.0-x86_64.AppImage');
    await setDesktopEntryInstalled(true, deps());
    await expect(refreshDesktopEntry(deps())).resolves.toBe(false);

    env.APPIMAGE = join(home, 'Applications/HackDesk-2.0.1-x86_64.AppImage');
    await writeFile(join(appDir, 'hackdesk.desktop'), TEMPLATE.replace('2.0.0', '2.0.1'));
    await expect(refreshDesktopEntry(deps())).resolves.toBe(true);

    const entry = await readFile(entryPath(), 'utf8');
    expect(entry).toContain(`Exec="${env.APPIMAGE}" %U\n`);
    expect(entry).toContain('X-AppImage-Version=2.0.1\n');
  });

  it('updates an entry in place when the file name stays and the version changes', async () => {
    await setDesktopEntryInstalled(true, deps());
    await writeFile(join(appDir, 'hackdesk.desktop'), TEMPLATE.replace('2.0.0', '2.0.1'));

    await expect(refreshDesktopEntry(deps())).resolves.toBe(true);
    await expect(readFile(entryPath(), 'utf8')).resolves.toContain('X-AppImage-Version=2.0.1\n');
  });

  it('adds nothing on refresh when the user never added the entry', async () => {
    await expect(refreshDesktopEntry(deps())).resolves.toBe(false);
    await expect(readFile(entryPath(), 'utf8')).rejects.toThrow(/ENOENT/);
  });
});
