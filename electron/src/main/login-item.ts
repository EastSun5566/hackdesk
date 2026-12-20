import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { LoginItemState } from '../../../src/lib/electron-api';
import { APP_ID } from './app-id';
import { quoteExecArgument } from './linux-desktop-entry';

/**
 * Opening HackDesk at login. macOS and Windows keep a login item for the app (SMAppService, the
 * Run key); Linux desktops start what `$XDG_CONFIG_HOME/autostart` lists. That is the only record
 * of the choice, so the user can also change it in System Settings, Task Manager or the desktop's
 * startup settings, and Settings shows what the system will do.
 *
 * Windows and Linux start HackDesk with LOGIN_FLAG, so it can tell a login from the user opening
 * it. A macOS login item takes no arguments; there the system says whether it opened at login.
 */
export const LOGIN_FLAG = '--hackdesk-login';

const AUTOSTART_NAME = 'hackdesk.desktop';
/** Marks an autostart entry as HackDesk's own, and names the program it starts. */
const MARKER_KEY = 'X-HackDesk-Autostart';

type LoginItemApp = Pick<Electron.App, 'getLoginItemSettings' | 'setLoginItemSettings' | 'getAppPath'>;

type Deps = {
  app: LoginItemApp;
  platform?: NodeJS.Platform;
  execPath?: string;
  /** An unpackaged run (`electron .`), which starts Electron with the app's folder. */
  defaultApp?: boolean;
  env?: { APPIMAGE?: string; APPDIR?: string; XDG_CONFIG_HOME?: string };
  homedir?: string;
};

function resolve({
  app,
  platform = process.platform,
  execPath = process.execPath,
  defaultApp = Boolean(process.defaultApp),
  env = process.env,
  homedir = os.homedir(),
}: Deps) {
  // An AppImage runs from a temporary mount: the login item starts the AppImage file itself.
  const program = platform === 'linux' && env.APPDIR && env.APPIMAGE ? env.APPIMAGE : execPath;
  const args = defaultApp ? [app.getAppPath(), LOGIN_FLAG] : [LOGIN_FLAG];
  const configHome = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(homedir, '.config');
  return { app, platform, defaultApp, program, args, autostartPath: path.join(configHome, 'autostart', AUTOSTART_NAME) };
}

/**
 * GLib checks that an Exec program exists before it turns `%%` into `%`, so a path with `%`
 * never starts; a line break cannot be quoted at all.
 */
function canLaunch(program: string) {
  return ![...program].some((char) => char === '%' || char.charCodeAt(0) < 0x20);
}

function escapeString(value: string) {
  return value.replace(/\\/g, '\\\\');
}

function readKey(entry: string, key: string) {
  return entry.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim();
}

export function buildAutostartEntry(program: string, args: string[]) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=HackDesk',
    'Comment=Opens HackDesk when you log in',
    `Exec=${[program, ...args].map(quoteExecArgument).join(' ')}`,
    `TryExec=${escapeString(program)}`,
    'Icon=hackdesk',
    'Terminal=false',
    'StartupWMClass=hackdesk',
    'X-GNOME-Autostart-enabled=true',
    `${MARKER_KEY}=${escapeString(program)}`,
    '',
  ].join('\n');
}

async function readFileOrNull(file: string) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Whether the desktop starts an autostart entry: GNOME and others turn one off without removing it. */
/** A desktop entry boolean as GLib reads it, which accepts any case and 1 or 0. */
function readBoolean(entry: string, key: string) {
  const value = readKey(entry, key)?.trim().toLowerCase();
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

/** Whether the desktop starts the entry: GNOME, MATE and the spec's Hidden each turn it off. */
function autostartEnabled(entry: string) {
  return readBoolean(entry, 'Hidden') !== true
    && readBoolean(entry, 'X-GNOME-Autostart-enabled') !== false
    && readBoolean(entry, 'X-MATE-Autostart-enabled') !== false;
}

async function writeFileAtomic(file: string, data: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, data);
  await fs.rename(temp, file);
}

/**
 * The Run value Windows keeps the login item under. An unpackaged run (development, the E2E suite)
 * gets its own, so it never replaces the installed HackDesk's.
 */
function windowsLoginItemName(defaultApp: boolean) {
  return defaultApp ? `${APP_ID}.dev` : APP_ID;
}

export async function getLoginItem(deps: Deps): Promise<LoginItemState> {
  const { app, platform, defaultApp, program, args, autostartPath } = resolve(deps);
  if (platform === 'darwin') {
    // An unpackaged run would register Electron itself.
    if (defaultApp) return { supported: false, openAtLogin: false, requiresApproval: false, managedElsewhere: false };
    const settings = app.getLoginItemSettings();
    return {
      supported: true,
      openAtLogin: settings.status === 'enabled' || settings.status === 'requires-approval',
      requiresApproval: settings.status === 'requires-approval',
      managedElsewhere: false,
    };
  }
  if (platform === 'win32') {
    const name = windowsLoginItemName(defaultApp);
    const settings = app.getLoginItemSettings({ path: program, args });
    // Task Manager and Windows Settings can turn the item off without removing it.
    const item = settings.launchItems.find(candidate => candidate.name.toLowerCase() === name.toLowerCase());
    return {
      supported: true,
      openAtLogin: Boolean(item?.enabled),
      requiresApproval: false,
      managedElsewhere: false,
    };
  }
  if (platform !== 'linux' || !canLaunch(program)) {
    return { supported: false, openAtLogin: false, requiresApproval: false, managedElsewhere: false };
  }
  const entry = await readFileOrNull(autostartPath);
  return {
    supported: true,
    openAtLogin: entry !== null && autostartEnabled(entry),
    requiresApproval: false,
    // An entry the user wrote themselves is theirs to change.
    managedElsewhere: entry !== null && readKey(entry, MARKER_KEY) === undefined,
  };
}

export async function setLoginItem(openAtLogin: boolean, deps: Deps): Promise<LoginItemState> {
  const { app, platform, defaultApp, program, args, autostartPath } = resolve(deps);
  const current = await getLoginItem(deps);
  if (!current.supported || current.managedElsewhere) return current;
  if (platform === 'darwin') {
    app.setLoginItemSettings({ openAtLogin });
  } else if (platform === 'win32') {
    // Electron quotes the program and the app folder in the Run value itself.
    app.setLoginItemSettings({ openAtLogin, path: program, args, enabled: openAtLogin, name: windowsLoginItemName(defaultApp) });
  } else if (openAtLogin) {
    await writeFileAtomic(autostartPath, buildAutostartEntry(program, args));
  } else {
    await fs.rm(autostartPath, { force: true });
  }
  return getLoginItem(deps);
}

/**
 * Keeps HackDesk's autostart entry pointing at this AppImage after it moved. An entry the desktop
 * turned off stays as it is.
 */
export async function refreshLinuxAutostart(deps: Deps) {
  const { platform, program, args, autostartPath } = resolve(deps);
  if (platform !== 'linux' || !canLaunch(program)) return false;
  const entry = await readFileOrNull(autostartPath);
  if (entry === null || !autostartEnabled(entry)) return false;
  const writtenFor = readKey(entry, MARKER_KEY);
  const expected = buildAutostartEntry(program, args);
  if (writtenFor === undefined || entry === expected) return false;
  await writeFileAtomic(autostartPath, expected);
  return true;
}

/** Whether this launch is the system opening HackDesk at login. */
export function wasOpenedAtLogin(
  argv: readonly string[],
  { app, platform = process.platform }: { app: Pick<Electron.App, 'getLoginItemSettings'>; platform?: NodeJS.Platform },
) {
  if (argv.includes(LOGIN_FLAG)) return true;
  return platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin;
}
