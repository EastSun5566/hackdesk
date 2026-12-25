import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter as posixDelimiter, isAbsolute, join, win32 } from 'node:path';

const PATH_MARKER = '__HACKDESK_LOGIN_PATH__';
const LOGIN_SHELL_TIMEOUT_MS = 5_000;

let cachedLoginShellPath: Promise<string | null> | null = null;

/** Windows spells it `Path`. */
export function pathKey(env: NodeJS.ProcessEnv) {
  return Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH';
}

export function pathDelimiter(platform: NodeJS.Platform) {
  return platform === 'win32' ? win32.delimiter : posixDelimiter;
}

/**
 * Finder and the Dock start apps with a bare PATH, so Homebrew and npm CLIs are invisible.
 * The login shell knows the PATH the user sees in Terminal; `printenv` reads it in any shell.
 */
export function readLoginShellPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, timeout = LOGIN_SHELL_TIMEOUT_MS) {
  if (platform === 'win32') return Promise.resolve(null);
  cachedLoginShellPath ??= new Promise<string | null>((resolve) => {
    const fallbackShell = platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
    const shell = env.SHELL && isAbsolute(env.SHELL) ? env.SHELL : fallbackShell;
    execFile(
      shell,
      ['-ilc', `echo ${PATH_MARKER}; printenv PATH; echo ${PATH_MARKER}`],
      // An interactive shell ignores SIGTERM, so one that waits for something would never end.
      { env, timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 },
      // A noisy or failing rc file still prints the markers, so the output is read either way.
      (_error, stdout) => resolve(parseLoginShellPath(String(stdout ?? ''))),
    );
  });
  return cachedLoginShellPath;
}

export function parseLoginShellPath(output: string) {
  const parts = output.split(PATH_MARKER);
  if (parts.length < 3) return null;
  const path = parts[1]?.trim() ?? '';
  return path || null;
}

function wellKnownDirectories(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv) {
  if (platform === 'win32') {
    return [
      win32.join(home, '.local', 'bin'),
      ...(env.APPDATA ? [win32.join(env.APPDATA, 'npm')] : []),
    ];
  }
  return [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.opencode', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.volta', 'bin'),
    join(home, '.cargo', 'bin'),
    '/usr/bin',
    '/bin',
  ];
}

export function buildSearchPath(
  loginPath: string | null,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string,
) {
  const separator = pathDelimiter(platform);
  const entries = [
    ...(loginPath ?? '').split(separator),
    ...(env[pathKey(env)] ?? '').split(separator),
    ...wellKnownDirectories(platform, home, env),
  ].map(entry => entry.trim()).filter(Boolean);
  return [...new Set(entries)];
}

/**
 * The PATH the user has in a terminal, for a plugin that runs other programs. Null on Windows, where an app has
 * that one already.
 */
export async function readTerminalPath({
  env = process.env,
  platform = process.platform,
  home = homedir(),
  loginShellPath = () => readLoginShellPath(env, platform),
}: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  loginShellPath?: () => Promise<string | null>;
} = {}) {
  if (platform === 'win32') return null;
  return buildSearchPath(await loginShellPath(), env, platform, home).join(pathDelimiter(platform));
}
