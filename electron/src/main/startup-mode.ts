type BackgroundStart = {
  openedAtLogin: boolean;
  startInBackground: boolean;
  keepRunningInTray: boolean;
  platform?: NodeJS.Platform;
  /** Resolves once a tray is there to come back from, or false if none shows up in time. */
  waitForTray: () => Promise<boolean>;
};

/**
 * Whether HackDesk opens without a window: only when the system opened it at login and the user
 * chose to start in the background. macOS waits in the menu bar. Windows and Linux need a tray to
 * come back from and Keep running in the tray, so closing the first window later does not quit;
 * without either, the window opens as usual.
 */
export async function shouldStartInBackground({
  openedAtLogin,
  startInBackground,
  keepRunningInTray,
  platform = process.platform,
  waitForTray,
}: BackgroundStart) {
  if (!openedAtLogin || !startInBackground) return false;
  if (platform === 'darwin') return true;
  if (!keepRunningInTray) return false;
  return waitForTray();
}

/**
 * At login the panel may start after HackDesk, and take the tray a few seconds later still, so
 * this asks again for a while before it gives up. It gives up at once when `stop` says so, for
 * example when the user opens HackDesk while it waits.
 */
export async function waitForTray(
  isTrayAvailable: () => Promise<boolean>,
  {
    timeoutMs = 15_000,
    intervalMs = 500,
    stop = () => false,
    sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms)),
  }: { timeoutMs?: number; intervalMs?: number; stop?: () => boolean; sleep?: (ms: number) => Promise<void> } = {},
) {
  for (let waited = 0; ; waited += intervalMs) {
    if (stop()) return false;
    if (await isTrayAvailable().catch(() => false)) return true;
    if (waited >= timeoutMs) return false;
    await sleep(intervalMs);
  }
}
