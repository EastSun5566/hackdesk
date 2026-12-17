import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type CommandLine = Pick<Electron.CommandLine, 'hasSwitch' | 'appendSwitch'>;
type E2ECommandLine = Pick<Electron.CommandLine, 'getSwitchValue' | 'removeSwitch'>;

// Desktops Chromium maps to a keyring backend (libsecret or KWallet) on its own. On any other
// desktop, such as Hyprland, Sway or niri, it picks the plain-text `basic_text` store, which
// token-storage.ts refuses, so HackMD tokens could not be saved even with a running keyring.
const KEYRING_DESKTOPS = ['gnome', 'kde', 'plasma', 'unity', 'x-cinnamon', 'cinnamon', 'pantheon', 'xfce', 'ukui', 'deepin'];

function desktopNames(env: NodeJS.ProcessEnv) {
  return [...(env.XDG_CURRENT_DESKTOP ?? '').split(':'), env.DESKTOP_SESSION ?? '']
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
}

function hasKeyringDesktop(env: NodeJS.ProcessEnv) {
  if (env.KDE_FULL_SESSION || env.GNOME_DESKTOP_SESSION_ID) return true;
  return desktopNames(env).some((name) => KEYRING_DESKTOPS.some((desktop) => name.startsWith(desktop)));
}

function isKdeDesktop(env: NodeJS.ProcessEnv) {
  return !!env.KDE_FULL_SESSION || desktopNames(env).some((name) => name.startsWith('kde') || name.startsWith('plasma'));
}

function readKwalletConfig(env: NodeJS.ProcessEnv): string | null {
  const configHome = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config');
  try {
    return readFileSync(join(configHome, 'kwalletrc'), 'utf8');
  } catch {
    return null;
  }
}

/** Whether kwalletrc turns KWallet off, as System Settings does when its wallet is disabled. */
export function isKwalletDisabled(config: string | null) {
  if (!config) return false;
  let section = '';
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[(.*)\]$/.exec(line);
    if (header) {
      section = header[1];
    } else if (section === 'Wallet') {
      const entry = /^Enabled\s*=\s*(.*)$/.exec(line);
      if (entry) return ['false', 'off', 'no', '0'].includes(entry[1].trim().toLowerCase());
    }
  }
  return false;
}

/**
 * Use the Secret Service (gnome-keyring, KeePassXC, KWallet 6 and others) where Chromium would not:
 * on Linux desktops it does not recognise, and on KDE with KWallet turned off. There Chromium still
 * picks KWallet, waits for it until D-Bus gives up (25 seconds, on the main thread) and ends with no
 * secure storage, so tokens could not be saved even with another keyring running. Must run before
 * the app is ready. Without a Secret Service the backend reports encryption as unavailable, the
 * same outcome as `basic_text`.
 */
export function preferSecretService(
  commandLine: CommandLine,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  kwalletConfig: () => string | null = () => readKwalletConfig(env),
) {
  if (platform !== 'linux' || commandLine.hasSwitch('password-store')) return false;
  if (hasKeyringDesktop(env) && !(isKdeDesktop(env) && isKwalletDisabled(kwalletConfig()))) return false;
  commandLine.appendSwitch('password-store', 'gnome-libsecret');
  return true;
}

/**
 * Playwright's Electron launcher appends `--password-store=basic` to every app it starts, which
 * hides the system keyring from safeStorage. An E2E run that provides a keyring sets
 * HACKDESK_E2E_SYSTEM_KEYRING=1 so the app chooses its credential store the way an installed app
 * does. Must run before the app is ready, and before preferSecretService.
 * Packaged builds ignore the variable.
 */
export function allowSystemKeyringInE2E(
  commandLine: E2ECommandLine,
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
) {
  if (isPackaged || env.HACKDESK_E2E_SYSTEM_KEYRING !== '1' || commandLine.getSwitchValue('password-store') !== 'basic') {
    return false;
  }
  commandLine.removeSwitch('password-store');
  return true;
}
