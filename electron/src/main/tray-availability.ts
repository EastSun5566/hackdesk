import { execFile } from 'node:child_process';

/**
 * Linux panels show app tray icons through a StatusNotifierWatcher on the session bus: KDE
 * Plasma, the GNOME AppIndicator extension (on by default on Ubuntu) and most other panels run
 * one. Stock GNOME, as Debian and Fedora ship it, does not, and there HackDesk's tray icon never
 * appears. An app hidden to the tray there would keep running with nothing to open or quit it from.
 *
 * Owning the watcher's name is the only signal there is, and it can be wrong: on sway or Hyprland
 * with a KDE app installed, kded6 may take the name without showing icons. Opening HackDesk again
 * brings its window back there too.
 */
const WATCHER = 'org.kde.StatusNotifierWatcher';

type Run = (command: string, args: string[]) => Promise<string>;

const run: Run = (command, args) => new Promise((resolve, reject) => {
  execFile(command, args, { timeout: 2_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

const QUERIES: { command: string; args: string[]; answer: (stdout: string) => boolean }[] = [
  {
    command: 'gdbus',
    args: ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus',
      '--method', 'org.freedesktop.DBus.NameHasOwner', WATCHER],
    answer: stdout => stdout.includes('true'),
  },
  {
    command: 'dbus-send',
    args: ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus',
      'org.freedesktop.DBus.NameHasOwner', `string:${WATCHER}`],
    answer: stdout => /boolean true/.test(stdout),
  },
];

/**
 * Whether the desktop shows tray icons. Windows and macOS always do. On Linux the session bus is
 * asked through gdbus, which comes with GLib on nearly every desktop, or else dbus-send. When the
 * question cannot be asked (no session bus address, or the bus does not answer), HackDesk assumes
 * no tray and quits as usual, the safe side. Without either tool the answer is unknown, and
 * HackDesk assumes a tray: opening it again from the applications menu still brings its window back.
 */
export async function isTrayAvailable(platform: NodeJS.Platform = process.platform, runCommand: Run = run) {
  if (platform !== 'linux') return true;
  for (const query of QUERIES) {
    try {
      return query.answer(await runCommand(query.command, query.args));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return false;
    }
  }
  return true;
}
