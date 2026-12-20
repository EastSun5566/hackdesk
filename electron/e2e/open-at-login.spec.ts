import type { ElectronApplication, Page } from '@playwright/test';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { expect, primary, test } from './fixtures/hackdesk';
import { killProcessTree } from './fixtures/process';

const LOGIN_FLAG = '--hackdesk-login';
const repoRoot = resolve(import.meta.dirname, '../..');
const startsInBackground = {
  startup: { startInBackground: true },
  quickCapture: { ...defaultSettings.quickCapture, keepRunningInTray: true },
};

async function openSettings(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press(`${primary}+,`);
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await dialog.getByRole('tab', { name: 'General', exact: true }).click();
  return dialog;
}

/** What the main process logged in this home, every run included. */
async function mainLog(home: string) {
  const logs = join(home, 'user-data', 'logs');
  const runs = await readdir(logs).catch(() => []);
  const texts = await Promise.all(runs.map(run => readFile(join(logs, run, 'main.log'), 'utf8').catch(() => '')));
  return texts.join('\n');
}

function mainWindowVisible(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .some(window => window.webContents.getURL().includes('#/electron') && window.isVisible()));
}

/** Opens HackDesk again by hand, as its icon does, which reaches the running one. */
async function openAgain(app: ElectronApplication, home: string) {
  const electronPath = await app.evaluate(() => process.execPath);
  const child = spawn(electronPath, [repoRoot, `--hackdesk-home=${home}`, `--user-data-dir=${join(home, 'user-data')}`], {
    stdio: 'ignore',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
  });
  try {
    // The second instance hands over and quits at once.
    await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 15_000 }).not.toBeNull();
  } finally {
    await killProcessTree(child);
  }
}

test.describe('on Linux', () => {
  test.skip(process.platform !== 'linux', 'Linux opens apps at login from XDG autostart entries');
  let configHome: string;

  test.beforeEach(async () => {
    configHome = await mkdtemp(join(tmpdir(), 'hackdesk-e2e-config-'));
    process.env.XDG_CONFIG_HOME = configHome;
  });

  test.afterEach(() => {
    delete process.env.XDG_CONFIG_HOME;
  });

  test('Open at login adds an autostart entry that starts HackDesk with the login flag, and removes it', async ({ hackdesk }) => {
    const { app, page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    const entryPath = join(configHome, 'autostart', 'hackdesk.desktop');
    const electronPath = await app.evaluate(() => process.execPath);
    const settings = await openSettings(page);
    const openAtLogin = settings.getByRole('switch', { name: 'Open at login' });
    const startInBackground = settings.getByRole('switch', { name: 'Start in background' });
    await expect(openAtLogin).not.toBeChecked();
    await expect(startInBackground).toHaveAttribute('aria-disabled', 'true');

    await openAtLogin.click();

    await expect(openAtLogin).toBeChecked();
    const entry = await readFile(entryPath, 'utf8');
    expect(entry).toContain(`\nExec="${electronPath}" "${repoRoot}" "${LOGIN_FLAG}"\n`);
    expect(entry).toContain('\nX-GNOME-Autostart-enabled=true\n');
    // Starting in the background needs a tray, and this desktop has none.
    await expect(settings.getByText('Needs Keep running in the tray, so HackDesk has somewhere to wait.')).toBeVisible();
    await expect(startInBackground).toHaveAttribute('aria-disabled', 'true');

    await openAtLogin.click();

    await expect(openAtLogin).not.toBeChecked();
    await expect(stat(entryPath)).rejects.toThrow(/ENOENT/);
  });

  test('opened at login without a tray, HackDesk opens its window after all', async ({ hackdesk }) => {
    const { app, home } = await hackdesk({ vault: { 'Note.md': '# Note\n' }, args: [LOGIN_FLAG], settings: startsInBackground });

    await expect.poll(() => mainWindowVisible(app)).toBe(true);
    expect(await mainLog(home)).toContain('opened at login; opening a window');
  });
});

/** The command line Windows runs at login for this Run value, or null without one. */
function runCommand(name: string) {
  return new Promise<string | null>((done) => {
    execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', name], (error, stdout) => {
      done(error ? null : stdout.match(/REG_SZ\s+(.*\S)/)?.[1] ?? null);
    });
  });
}

test.describe('on Windows', () => {
  test.skip(process.platform !== 'win32', 'Windows opens apps at login from its Run key');

  test('Open at login adds a Run entry with the login flag, and removes it', async ({ hackdesk }) => {
    const { app, page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    // What the system will start: this unpackaged run keeps its own entry, apart from an installed HackDesk.
    const loginItem = () => app.evaluate(({ app: electronApp }, flag) => {
      const args = [electronApp.getAppPath(), flag];
      return electronApp.getLoginItemSettings({ path: process.execPath, args }).launchItems
        .find(item => item.name === 'me.eastsun.hackdesk.dev') ?? null;
    }, LOGIN_FLAG);
    const settings = await openSettings(page);
    const openAtLogin = settings.getByRole('switch', { name: 'Open at login' });
    await expect(openAtLogin).not.toBeChecked();

    try {
      await openAtLogin.click();

      await expect(openAtLogin).toBeChecked();
      expect(await loginItem()).toMatchObject({ enabled: true, scope: 'user' });
      // Electron's own reading of the entry drops switches, so check what Windows will run.
      const electronPath = await app.evaluate(() => process.execPath);
      const command = await runCommand('me.eastsun.hackdesk.dev');
      expect([`"${electronPath}" ${repoRoot} ${LOGIN_FLAG}`, `${electronPath} ${repoRoot} ${LOGIN_FLAG}`]).toContain(command);

      await openAtLogin.click();

      await expect(openAtLogin).not.toBeChecked();
      expect(await loginItem()).toBeNull();
      expect(await runCommand('me.eastsun.hackdesk.dev')).toBeNull();
    } finally {
      await app.evaluate(({ app: electronApp }, flag) => {
        electronApp.setLoginItemSettings({
          openAtLogin: false, path: process.execPath, args: [electronApp.getAppPath(), flag], name: 'me.eastsun.hackdesk.dev',
        });
      }, LOGIN_FLAG).catch(() => undefined);
    }
  });

  test('opened at login, HackDesk waits in the tray, and opening it shows the window', async ({ hackdesk }) => {
    const { app, home } = await hackdesk.inBackground({
      vault: { 'Note.md': '# Note\n' }, args: [LOGIN_FLAG], settings: startsInBackground,
    });

    await expect.poll(() => mainLog(home), { timeout: 30_000 }).toContain('opened at login; started in the background');
    expect(await mainWindowVisible(app)).toBe(false);

    await openAgain(app, home);

    await expect.poll(() => mainWindowVisible(app)).toBe(true);
  });
});

test('a development run on macOS cannot open at login, so Settings says so', async ({ hackdesk }) => {
  test.skip(process.platform !== 'darwin', 'macOS registers only a packaged app as a login item');
  const { page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
  const settings = await openSettings(page);

  await expect(settings.getByText('This copy of HackDesk cannot open at login.')).toBeVisible();
  await expect(settings.getByRole('switch', { name: 'Open at login' })).toHaveAttribute('aria-disabled', 'true');
});
