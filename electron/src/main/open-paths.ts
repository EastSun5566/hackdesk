import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { HackDeskOpenTarget } from '../../../src/lib/electron-api';
import type { LocalVaultEntry } from '../../../src/lib/settings';

/**
 * The folders and files a command line asks HackDesk to open, made absolute against `cwd`: the
 * hackdesk command on Windows and Linux starts HackDesk with one, and a running HackDesk receives
 * a second launch's command line. Switches are skipped, and so is the app folder that a
 * development run (`electron <app folder> …`) names first.
 */
function getCommandLinePaths(argv: readonly string[], { cwd, defaultApp }: { cwd: string; defaultApp: boolean }) {
  const positional = argv.slice(1).filter(arg => arg !== '' && !arg.startsWith('-'));
  return (defaultApp ? positional.slice(1) : positional).map(arg => commandLinePath(arg, cwd));
}

/**
 * A command-line argument as a path. On Linux a file manager opens a file through the desktop
 * entry's `%U`, and the desktop-entry spec lets it hand over a file URL
 * (file:///home/me/My%20Notes/a.md) instead of a path. GNOME passes paths; others may not.
 */
function commandLinePath(arg: string, cwd: string) {
  if (/^file:\/\//i.test(arg)) {
    try {
      return fileURLToPath(arg);
    } catch {
      // A URL on another host has no local path; it is refused as a file HackDesk can't find.
    }
  }
  return resolve(cwd, arg);
}

type OpenPathResolution = { kind: 'open'; target: HackDeskOpenTarget } | { kind: 'refused'; message: string };

type ResolveOpenPathDependencies = {
  vaults: readonly LocalVaultEntry[];
  /** The note at `relativePath` (with `/`) in a configured vault, by its id in Settings, or null when the vault does not show it. */
  findNote: (vault: string, relativePath: string) => Promise<{ vaultId: string; noteId: string } | null>;
  /** The id a configured vault's folder keeps in its manifest, or null when it has none yet. */
  readFolderId: (vault: string) => Promise<string | null>;
};

const isInside = (root: string, path: string) => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/**
 * What HackDesk does with a path it was asked to open: open a configured vault (and the note, for
 * a file), offer to add a folder that is no vault yet, or refuse. Nothing is written here.
 */
async function resolveOpenPath(path: string, { vaults, findNote, readFolderId }: ResolveOpenPathDependencies): Promise<OpenPathResolution> {
  let real: string;
  let isFile: boolean;
  try {
    real = await realpath(path);
    const info = await stat(real);
    if (!info.isDirectory() && !info.isFile()) return { kind: 'refused', message: 'HackDesk opens folders and Markdown (.md) files.' };
    isFile = info.isFile();
  } catch {
    return { kind: 'refused', message: `HackDesk can’t find “${path}”.` };
  }
  if (isFile && extname(real).toLowerCase() !== '.md') {
    return { kind: 'refused', message: 'HackDesk opens folders and Markdown (.md) files.' };
  }
  const folder = isFile ? dirname(real) : real;

  // The innermost configured vault holding the path, should vaults be nested.
  let match: { vault: LocalVaultEntry; root: string } | null = null;
  for (const vault of vaults) {
    const root = await realpath(vault.path).catch(() => null);
    if (root && isInside(root, folder) && (!match || root.length > match.root.length)) match = { vault, root };
  }
  if (!match) {
    return { kind: 'open', target: isFile ? { kind: 'new-folder', path: folder, notePath: basename(real) } : { kind: 'new-folder', path: folder } };
  }
  if (!isFile) {
    const folderId = await readFolderId(match.vault.id);
    return { kind: 'open', target: folderId ? { kind: 'vault', vaultId: match.vault.id, folderId } : { kind: 'vault', vaultId: match.vault.id } };
  }
  const note = await findNote(match.vault.id, relative(match.root, real).split(sep).join('/'));
  if (!note) {
    return { kind: 'refused', message: `HackDesk doesn’t show “${basename(real)}” in that vault: it may be in a hidden folder or reached through a link.` };
  }
  return { kind: 'open', target: { kind: 'vault', vaultId: match.vault.id, folderId: note.vaultId, note } };
}

type PathOpenerDependencies = Omit<ResolveOpenPathDependencies, 'vaults'> & {
  readVaults: () => Promise<readonly LocalVaultEntry[]>;
  /** Whether this is a development run, whose command line names the app folder first. */
  defaultApp: boolean;
  /** Hands the target to the window in front. */
  open: (target: HackDeskOpenTarget) => void;
  /** Tells the user why a path did not open. */
  refuse: (message: string) => Promise<unknown>;
  log: (message: string, error?: unknown) => void;
};

/**
 * Opens the folders and files asked for from outside: open-file events (macOS), the first launch's
 * command line and a second launch's. Paths that arrive before the first window opened wait for it.
 */
export function createPathOpener({ readVaults, findNote, readFolderId, defaultApp, open, refuse, log }: PathOpenerDependencies) {
  let ready = false;
  const pending: string[] = [];

  async function openPath(path: string) {
    const resolution = await resolveOpenPath(path, { vaults: await readVaults(), findNote, readFolderId });
    if (resolution.kind === 'refused') await refuse(resolution.message);
    else open(resolution.target);
  }

  function run(paths: readonly string[]) {
    for (const path of paths) {
      log('opening a path from outside the app');
      void openPath(path).catch(error => log('failed to open a path', error));
    }
  }

  function openPaths(paths: readonly string[]) {
    if (ready) run(paths);
    else pending.push(...paths);
  }

  return {
    openPaths,
    /** A second launch's command line; false when it asked for no path, so the caller only focuses. */
    openCommandLine(argv: readonly string[], cwd: string) {
      const paths = getCommandLinePaths(argv, { cwd, defaultApp });
      openPaths(paths);
      return paths.length > 0;
    },
    /** The first window is open: opens what waited, then what this launch's command line asks for. */
    start(argv: readonly string[], cwd: string) {
      ready = true;
      run([...pending.splice(0), ...getCommandLinePaths(argv, { cwd, defaultApp })]);
    },
  };
}
