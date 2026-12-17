import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Adds the HackDesk AppImage to the Linux applications menu: a `hackdesk.desktop` entry under
 * `$XDG_DATA_HOME/applications` and its icon. An AppImage brings none of its own.
 *
 * The file name matches the app's desktopName, so the desktop pairs its windows with the entry.
 * On Wayland that is also the identity the global-shortcuts portal checks: a launcher starts the
 * app in a scope named after the entry (`app-gnome-hackdesk-1234.scope`), and the portal reads the
 * app ID from it. Started some other way, the portal sees no app and binds no shortcut.
 */

export type DesktopEntryStatus =
  /** Not an AppImage: a package or a build from source brings its own entry, or none. */
  | 'unavailable'
  | 'missing'
  /** HackDesk wrote it, for this AppImage. */
  | 'installed'
  /** Someone else wrote a `hackdesk.desktop`; HackDesk leaves it alone. */
  | 'external';

const ENTRY_NAME = 'hackdesk.desktop';
/** Names the AppImage the entry was written for, and marks it as HackDesk's own. */
const MARKER_KEY = 'X-HackDesk-AppImage';

type Env = { APPIMAGE?: string; APPDIR?: string; XDG_DATA_HOME?: string };

type Deps = {
  env?: Env;
  platform?: NodeJS.Platform;
  homedir?: string;
};

function context({ env = process.env, platform = process.platform, homedir = os.homedir() }: Deps = {}) {
  const dataHome = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME)
    ? env.XDG_DATA_HOME
    : path.join(homedir, '.local', 'share');
  return {
    appImage: platform === 'linux' && env.APPDIR && env.APPIMAGE && canLaunch(env.APPIMAGE) ? env.APPIMAGE : undefined,
    appDir: env.APPDIR,
    entryPath: path.join(dataHome, 'applications', ENTRY_NAME),
    iconPath: path.join(dataHome, 'icons', 'hicolor', '512x512', 'apps', 'hackdesk.png'),
  };
}

/**
 * Whether an Exec line can start this path. GLib looks for the program before it turns `%%` back
 * into `%`, so GNOME drops an entry for a path with `%` in it; a line break cannot be quoted.
 */
function canLaunch(appImage: string) {
  return ![...appImage].some((char) => char === '%' || char.charCodeAt(0) < 0x20);
}

/** A desktop-entry string value: backslashes and line breaks escaped. */
function escapeString(value: string) {
  return value.replace(/\\/g, '\\\\');
}

/**
 * One argument of an Exec line, quoted so a path with spaces, quotes, `$` or `\` reaches the app
 * as is: the desktop-entry spec escapes it inside double quotes, then escapes the result as a
 * string value.
 */
export function quoteExecArgument(arg: string) {
  return escapeString(`"${arg.replace(/(["`$\\])/g, '\\$1')}"`);
}

function readKey(entry: string, key: string) {
  const match = entry.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match?.[1];
}

function unescapeString(value: string) {
  return value.replace(/\\(.)/g, (_, char: string) => ({ s: ' ', n: '\n', t: '\t', r: '\r' })[char] ?? char);
}

/**
 * The entry for an AppImage, from the one inside it (name, comment, categories, version). Its
 * `Exec=AppRun` only works inside the AppImage, so Exec points at the AppImage itself, and
 * TryExec hides the entry once the file is gone.
 */
export function buildDesktopEntry(template: string, appImage: string, iconPath: string) {
  const lines: string[] = [];
  let group = '';
  for (const line of template.split(/\r?\n/)) {
    const header = line.match(/^\[(.+)\]\s*$/);
    if (header) group = header[1];
    if (group === 'Desktop Entry' && /^(Exec|TryExec|Icon|X-HackDesk-[^=]*)=/.test(line)) continue;
    lines.push(line);
    if (header && group === 'Desktop Entry') {
      lines.push(
        `Exec=${quoteExecArgument(appImage)} %U`,
        `TryExec=${escapeString(appImage)}`,
        `Icon=${escapeString(iconPath)}`,
        `${MARKER_KEY}=${escapeString(appImage)}`,
      );
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

const FALLBACK_TEMPLATE = [
  '[Desktop Entry]',
  'Name=HackDesk',
  'Terminal=false',
  'Type=Application',
  'StartupWMClass=hackdesk',
  'Categories=Office;',
].join('\n');

async function readEntry(entryPath: string) {
  try {
    return await fs.readFile(entryPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function getDesktopEntryStatus(deps?: Deps): Promise<DesktopEntryStatus> {
  const { appImage, entryPath } = context(deps);
  if (!appImage) return 'unavailable';
  const entry = await readEntry(entryPath);
  if (entry === null) return 'missing';
  return readKey(entry, MARKER_KEY) === undefined ? 'external' : 'installed';
}

async function writeFileAtomic(file: string, data: string | Buffer) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, data);
  await fs.rename(temp, file);
}

async function writeEntry(appImage: string, appDir: string, entryPath: string, iconPath: string) {
  const template = await readEntry(path.join(appDir, ENTRY_NAME)) ?? FALLBACK_TEMPLATE;
  // The icon inside the AppImage is gone once it quits, so the entry gets a copy.
  await writeFileAtomic(iconPath, await fs.readFile(path.join(appDir, 'hackdesk.png')));
  await writeFileAtomic(entryPath, buildDesktopEntry(template, appImage, iconPath));
}

/** Adds or removes HackDesk's own entry; an external one is left as it is. */
export async function setDesktopEntryInstalled(installed: boolean, deps?: Deps): Promise<DesktopEntryStatus> {
  const { appImage, appDir, entryPath, iconPath } = context(deps);
  const status = await getDesktopEntryStatus(deps);
  if (!appImage || !appDir || status === 'external') return status;
  if (installed) {
    await writeEntry(appImage, appDir, entryPath, iconPath);
    return 'installed';
  }
  if (status === 'installed') {
    await fs.rm(entryPath, { force: true });
    await fs.rm(iconPath, { force: true });
  }
  return 'missing';
}

/**
 * Keeps HackDesk's entry pointing at this AppImage after it moved or was updated: an update to a
 * versioned file name replaces the file under a new name, and the version in the entry changes.
 */
export async function refreshDesktopEntry(deps?: Deps) {
  const { appImage, appDir, entryPath, iconPath } = context(deps);
  if (!appImage || !appDir) return false;
  const entry = await readEntry(entryPath);
  const writtenFor = entry === null ? undefined : readKey(entry, MARKER_KEY);
  if (writtenFor === undefined) return false;
  const template = await readEntry(path.join(appDir, ENTRY_NAME)) ?? FALLBACK_TEMPLATE;
  if (unescapeString(writtenFor) === appImage
    && readKey(entry!, 'X-AppImage-Version') === readKey(template, 'X-AppImage-Version')) {
    return false;
  }
  await writeEntry(appImage, appDir, entryPath, iconPath);
  return true;
}
