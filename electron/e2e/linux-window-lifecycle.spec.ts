import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { execFile, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { definedEnvironment } from './fixtures/environment';
import { killProcessTree } from './fixtures/process';

import { defaultSettings } from '../../src/lib/settings';

const repoRoot = resolve(import.meta.dirname, '../..');

// Linux and Windows have no background mode unless Keep running in the tray is on: HackDesk runs
// while one of its windows is on screen.
test.skip(process.platform === 'darwin', 'macOS keeps HackDesk running in the background instead');

const children = new WeakMap<ElectronApplication, ChildProcess>();

type Launched = { app: ElectronApplication; home: string; args: string[]; env: Record<string, string> };

async function launch({ keepRunningInTray = false } = {}): Promise<Launched> {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-linux-lifecycle-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    quickCapture: { ...defaultSettings.quickCapture, keepRunningInTray },
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home };
  // A Linux desktop without a tray: no session bus to find a StatusNotifierWatcher on.
  if (keepRunningInTray && process.platform === 'linux') env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${join(home, 'no-session-bus')}`;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const args = [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`];
  // --quick-capture opens Quick Hack at startup, as the desktop entry's action and the hotkey do.
  const app = await electron.launch({ args: [...args, '--quick-capture'], cwd: repoRoot, env });
  children.set(app, app.process());
  return { app, home, args, env };
}

/** Shows or closes Quick Hack; closing it hides it, as its close button and Escape do. */
async function quickHackWindow(app: ElectronApplication, action: 'show' | 'close') {
  await app.evaluate(({ BrowserWindow }, act) => {
    BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('#/quick-capture'))?.[act]();
  }, action);
}

async function mainPage(app: ElectronApplication) {
  await expect.poll(() => app.windows().some(page => page.url().includes('#/electron'))).toBe(true);
  return app.windows().find(page => page.url().includes('#/electron'))!;
}

async function quickHackPage(app: ElectronApplication) {
  await expect.poll(() => app.windows().some(page => page.url().includes('#/quick-capture'))).toBe(true);
  return app.windows().find(page => page.url().includes('#/quick-capture'))!;
}

/** Closes every main window with its close button, the way a user does. */
async function closeMainWindows(app: ElectronApplication) {
  // Deferred, so the call returns before the app can quit.
  await app.evaluate(({ BrowserWindow }) => {
    setImmediate(() => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.webContents.getURL().includes('#/electron')) window.close();
      }
    });
  });
}

function exitOf(app: ElectronApplication) {
  const child = children.get(app)!;
  return new Promise<number | null>(done => {
    if (child.exitCode !== null) done(child.exitCode);
    else child.once('exit', code => done(code));
  });
}

async function stillRunning(app: ElectronApplication, forMs: number) {
  const outcome = await Promise.race([exitOf(app).then(() => 'exited'), new Promise(done => setTimeout(() => done('running'), forMs))]);
  return outcome === 'running';
}

async function kill(app: ElectronApplication) {
  // After the app exits, Playwright no longer hands out its process: use the one kept at launch.
  await killProcessTree(children.get(app)!);
}

test('closing the window quits even after Quick Hack was used', async () => {
  const { app } = await launch();
  try {
    const main = await mainPage(app);
    await quickHackPage(app);
    await expect(main.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    await quickHackWindow(app, 'close');

    const exited = exitOf(app);
    await closeMainWindows(app);

    expect(await exited).toBe(0);
  } finally { await kill(app); }
});

test('Quick Hack keeps HackDesk running with the window closed, and a capture opens the draft', async () => {
  const { app } = await launch();
  try {
    const main = await mainPage(app);
    await expect(main.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    const popup = await quickHackPage(app);
    await quickHackWindow(app, 'show');

    await closeMainWindows(app);
    await expect.poll(() => app.windows().some(page => page.url().includes('#/electron'))).toBe(false);
    expect(await stillRunning(app, 1000)).toBe(true);

    await popup.getByLabel('Quick Hack note').fill('Captured with the window closed');
    await popup.getByRole('button', { name: 'Capture', exact: true }).click();

    const reopened = await mainPage(app);
    await expect(reopened.locator('.cm-content')).toContainText('Captured with the window closed');
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find(window => window.webContents.getURL().includes('#/electron'))?.isVisible())).toBe(true);
  } finally { await kill(app); }
});

test('launching HackDesk again while only Quick Hack is open brings a window back', async () => {
  const { app, args, env } = await launch();
  try {
    const main = await mainPage(app);
    await expect(main.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    await quickHackPage(app);
    await quickHackWindow(app, 'show');
    await closeMainWindows(app);
    await expect.poll(() => app.windows().some(page => page.url().includes('#/electron'))).toBe(false);
    expect(await stillRunning(app, 1000)).toBe(true);

    // A second launch, from the app menu or a terminal, hands over to the running app and exits.
    const electronBinary = createRequire(import.meta.url)('electron') as unknown as string;
    // Like Playwright's launcher: CI's Electron has no setuid sandbox helper, and this test is
    // about the hand-over, not the sandbox (packaged-startup.spec.ts covers that).
    await promisify(execFile)(electronBinary, [...args, '--no-sandbox'], { cwd: repoRoot, env, timeout: 30_000 });

    const reopened = await mainPage(app);
    await expect(reopened.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
  } finally { await kill(app); }
});

test('launching HackDesk again with --quick-capture opens Quick Hack, as a desktop keyboard shortcut does', async () => {
  const { app, args, env } = await launch();
  try {
    const main = await mainPage(app);
    await expect(main.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    await quickHackPage(app);
    await quickHackWindow(app, 'close');
    const quickHackVisible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find(window => window.webContents.getURL().includes('#/quick-capture'))?.isVisible() ?? false);
    await expect.poll(quickHackVisible).toBe(false);

    const electronBinary = createRequire(import.meta.url)('electron') as unknown as string;
    await promisify(execFile)(electronBinary, [...args, '--no-sandbox', '--quick-capture'], { cwd: repoRoot, env, timeout: 30_000 });

    await expect.poll(quickHackVisible).toBe(true);
  } finally { await kill(app); }
});

test('with Keep running in the tray on, closing the window stays in the tray on Windows and quits on a Linux desktop without one', async () => {
  const { app, home, args, env } = await launch({ keepRunningInTray: true });
  try {
    const main = await mainPage(app);
    await quickHackPage(app);
    await expect(main.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    await quickHackWindow(app, 'close');

    const exited = exitOf(app);
    await closeMainWindows(app);

    if (process.platform === 'linux') {
      // Nothing would bring it back, so it quits as it does with the setting off.
      expect(await exited).toBe(0);
      return;
    }
    await expect.poll(() => app.windows().some(page => page.url().includes('#/electron'))).toBe(false);
    expect(await stillRunning(app, 1000)).toBe(true);
    await expect.poll(async () => JSON.parse(await readFile(join(home, '.hackdesk', 'settings.json'), 'utf8')).quickCapture)
      .toMatchObject({ keepRunningInTray: true, trayHintShown: true });

    // Opening HackDesk again, from the Start menu, brings the window back.
    const electronBinary = createRequire(import.meta.url)('electron') as unknown as string;
    await promisify(execFile)(electronBinary, [...args, '--no-sandbox'], { cwd: repoRoot, env, timeout: 30_000 });
    const reopened = await mainPage(app);
    await expect(reopened.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
  } finally { await kill(app); }
});
