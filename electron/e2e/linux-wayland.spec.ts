import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { definedEnvironment } from './fixtures/environment';

import { defaultSettings } from '../../src/lib/settings';

const repoRoot = resolve(import.meta.dirname, '../..');

// Runs only inside a Wayland session, which scripts/e2e-linux-wayland.sh starts. Ubuntu, Fedora and
// most other desktops log in to Wayland by default, and Electron runs natively there.
test.skip(
  process.platform !== 'linux' || !process.env.WAYLAND_DISPLAY,
  'needs a Wayland session: run scripts/e2e-linux-wayland.sh',
);

async function launch() {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-wayland-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  // Without an X server the app cannot fall back to X11, so a window on screen is a Wayland window.
  delete env.DISPLAY;
  const args = [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`];
  return electron.launch({ args: [...args, '--quick-capture'], cwd: repoRoot, env });
}

/** Which of the app's windows are on screen, by route. Playwright can drive a page that is not. */
function visibleWindows(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .filter(window => window.isVisible())
    .map(window => new URL(window.webContents.getURL()).hash.replace(/\?.*$/, ''))
    .sort());
}

test('the main window and Quick Hack come on screen in a Wayland session', async () => {
  const app = await launch();
  try {
    expect(await app.evaluate(() => process.env.XDG_SESSION_TYPE)).toBe('wayland');
    await expect.poll(() => visibleWindows(app), { timeout: 20_000 }).toEqual(['#/electron', '#/popup/hackdesk.quick-hack.popup']);

    // A window opened later, as File → New Window does, comes on screen too.
    const main = app.windows().find(page => page.url().includes('#/electron'))!;
    await main.evaluate(() => window.hackdeskAPI?.app.newWindow?.());
    await expect.poll(() => visibleWindows(app), { timeout: 20_000 })
      .toEqual(['#/electron', '#/electron', '#/popup/hackdesk.quick-hack.popup']);

    // Settings says the desktop's portal, not HackDesk, decides whether the global shortcut works.
    expect(await main.evaluate(() => window.hackdeskAPI?.app.getGlobalShortcutStatus?.()))
      .toMatchObject({ wayland: true });

    // The session has a mouse, as a desktop does, so hover styles apply: headless mutter has none
    // until the script adds one, and Chromium then reports (hover: none).
    expect(await main.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)).toBe(true);
  } finally {
    // As the shared fixture does: this spec covers showing windows, not quitting.
    if (app.process().exitCode === null) app.process().kill('SIGKILL');
  }
});
