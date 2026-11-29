import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, lstat, mkdir, readFile, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join, normalize, resolve } from 'node:path';

import type { HackDeskCommandInfo } from '../../../../src/lib/agent-bridge';

/** The line build/bin/hackdesk starts its description with, which marks a file as HackDesk's command. */
const COMMAND_MARKER = '# The hackdesk command:';
/** The line Install fills in when it copies the script instead of linking it. */
const APP_PLACEHOLDER = "HACKDESK_APP_DEFAULT=''";

export type CommandInstallOptions = {
  home: string;
  platform: NodeJS.Platform;
  /** The folder this HackDesk keeps the command in: resources/bin, or build/bin in development. */
  bundledFolder: string;
  /**
   * The AppImage this HackDesk runs from. Its files are mounted only while it runs, so the command
   * is copied with the AppImage's path in it instead of linked.
   */
  appImage?: string;
  /** PATH as HackDesk sees it, for Windows, where the user adds the folder themselves. */
  envPath?: string;
};

const commandPath = (home: string) => join(home, '.local', 'bin', 'hackdesk');
const bundledScript = (options: CommandInstallOptions) => join(options.bundledFolder, 'hackdesk');

const quoteForShell = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

async function readText(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/** The script with the AppImage's path in it, as Install writes it on Linux. */
async function appImageScript(options: CommandInstallOptions & { appImage: string }) {
  const script = await readFile(bundledScript(options), 'utf8');
  if (!script.includes(APP_PLACEHOLDER)) throw new Error('This HackDesk’s hackdesk command cannot be installed.');
  // A function, so `$&` and the like in the path are not read as replacement patterns.
  return script.replace(APP_PLACEHOLDER, () => `HACKDESK_APP_DEFAULT=${quoteForShell(options.appImage)}`);
}

async function sameFile(a: string, b: string) {
  const [first, second] = await Promise.all([realpath(a).catch(() => null), realpath(b).catch(() => null)]);
  return first !== null && first === second;
}

type CommandState = 'missing' | 'installed' | 'outdated' | 'conflict';

async function inspect(options: CommandInstallOptions): Promise<CommandState> {
  const target = commandPath(options.home);
  const info = await lstat(target).catch(() => null);
  if (!info) return 'missing';
  const text = await readText(target);
  if (options.appImage) {
    if (info.isFile() && text === await appImageScript({ ...options, appImage: options.appImage })) return 'installed';
  } else if (info.isSymbolicLink() && await sameFile(target, bundledScript(options))) {
    return 'installed';
  }
  if (text?.includes(COMMAND_MARKER)) return 'outdated';
  // A link to a HackDesk that is gone: the app was moved or removed.
  if (text === null && info.isSymbolicLink() && /[/\\]bin[/\\]hackdesk$/.test(await readlink(target))) return 'outdated';
  return 'conflict';
}

function isInPath(folder: string, envPath: string | undefined, platform: NodeJS.Platform) {
  const wanted = normalize(folder).replace(/[\\/]+$/, '');
  const fold = (value: string) => (platform === 'win32' ? value.toLowerCase() : value);
  return (envPath ?? '').split(platform === 'win32' ? ';' : delimiter)
    .some(entry => entry.trim() !== '' && fold(normalize(entry.trim().replace(/^"|"$/g, '')).replace(/[\\/]+$/, '')) === fold(wanted));
}

const MOVE_TO_APPLICATIONS = 'Move HackDesk to your Applications folder and open it from there, then install the command.';

/**
 * On macOS, why a link to this HackDesk would break: macOS runs an app opened straight from a
 * download from a temporary read-only copy (App Translocation) that is gone once it quits, and an
 * app opened from its disk image is gone once the image is ejected. Null when the place lasts.
 */
async function macAppLocationProblem(bundledFolder: string) {
  if (bundledFolder.includes('/AppTranslocation/')) {
    return `HackDesk is running from a temporary copy macOS made. ${MOVE_TO_APPLICATIONS}`;
  }
  // A disk image mounts read-only under /Volumes; an app kept on an external drive stays writable.
  if (bundledFolder.startsWith('/Volumes/') && await access(bundledFolder, constants.W_OK).then(() => false, () => true)) {
    return `HackDesk is running from its disk image. ${MOVE_TO_APPLICATIONS}`;
  }
  return null;
}

/** Where the hackdesk command is and whether it is this HackDesk's; null when this build has none. */
export async function getCommandInfo(options: CommandInstallOptions): Promise<HackDeskCommandInfo | null> {
  if (options.platform === 'win32') {
    const available = await access(join(options.bundledFolder, 'hackdesk.cmd')).then(() => true, () => false);
    if (!available) return null;
    const installed = isInPath(options.bundledFolder, options.envPath, options.platform);
    return { method: 'path', location: options.bundledFolder, installed, outdated: false, conflict: false, blocked: null };
  }
  const available = await access(bundledScript(options)).then(() => true, () => false);
  if (!available) return null;
  const state = await inspect(options);
  return {
    method: 'link',
    location: commandPath(options.home),
    installed: state === 'installed',
    outdated: state === 'outdated',
    conflict: state === 'conflict',
    blocked: options.platform === 'darwin' ? await macAppLocationProblem(options.bundledFolder) : null,
  };
}

/**
 * Puts the hackdesk command at ~/.local/bin/hackdesk, which needs no administrator: a link to the
 * script inside HackDesk, or on Linux a copy that names the AppImage. Replaces HackDesk's own
 * command from another copy of HackDesk, never another program's file.
 */
export async function installCommand(options: CommandInstallOptions) {
  if (options.platform === 'win32') throw new Error('On Windows, add HackDesk’s command folder to PATH yourself.');
  const blocked = options.platform === 'darwin' ? await macAppLocationProblem(options.bundledFolder) : null;
  if (blocked) throw new Error(blocked);
  const state = await inspect(options);
  if (state === 'conflict') throw new Error(`Another program’s file is at ${commandPath(options.home)}. HackDesk left it alone.`);
  const target = commandPath(options.home);
  await mkdir(dirname(target), { recursive: true });
  if (options.appImage) {
    // Written beside it and renamed over it, so a terminal never runs half a script.
    const temporary = `${target}.tmp-${randomUUID()}`;
    try {
      await writeFile(temporary, await appImageScript({ ...options, appImage: options.appImage }), { mode: 0o755 });
      await chmod(temporary, 0o755);
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  } else {
    if (state !== 'missing') await rm(target, { force: true });
    await symlink(resolve(bundledScript(options)), target);
  }
  return getCommandInfo(options);
}

/** Removes the command HackDesk installed, and nothing else. */
export async function removeCommand(options: CommandInstallOptions) {
  if (options.platform !== 'win32') {
    const state = await inspect(options);
    if (state === 'installed' || state === 'outdated') await rm(commandPath(options.home), { force: true });
  }
  return getCommandInfo(options);
}
