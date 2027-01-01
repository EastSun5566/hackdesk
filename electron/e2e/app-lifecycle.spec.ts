import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { definedEnvironment } from './fixtures/environment';

import { defaultSettings } from '../../src/lib/settings';

const repoRoot = resolve(import.meta.dirname, '../..');

test.skip(process.platform !== 'darwin', 'macOS activation policy is required');
// These tests check real window focus and Dock state, so they run in the foreground and one at
// a time, even when the rest of a local run is parallel and kept in the background.
test.describe.configure({ mode: 'default' });
const FOREGROUND = { HACKDESK_E2E_BACKGROUND: '0' };

async function launchQuickHackFixture() {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-lifecycle-'));
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  // Capture the real registered callback before startup, without changing product APIs.
  // Calling it verifies app behavior, not delivery of a macOS global key event.
  const bootstrap = join(home, 'lifecycle.cjs');
  await writeFile(bootstrap, `
    const { app, globalShortcut } = require('electron');
    app.setAppPath(${JSON.stringify(repoRoot)});
    const register = globalShortcut.register.bind(globalShortcut);
    globalShortcut.register = (accelerator, callback) => {
      if (accelerator === 'Control+Alt+H') globalThis.openQuickHack = callback;
      return register(accelerator, callback);
    };
    require(${JSON.stringify(join(repoRoot, 'electron/dist/main.cjs'))});
  `);
  const env: Record<string, string> = { ...definedEnvironment(process.env), ...FOREGROUND, HOME: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  return electron.launch({
    args: [bootstrap, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`],
    cwd: repoRoot,
    env,
  });
}

async function openQuickHackFromMain(app: ElectronApplication) {
  const main = await app.firstWindow();
  await expect(main.getByRole('heading', { name: 'No note selected' })).toBeVisible();
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    electronApp.focus({ steal: true });
    BrowserWindow.getAllWindows()[0].focus();
  });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused())).toBe(true);
  const popupPromise = app.waitForEvent('window');
  await app.evaluate(() => {
    const open = (globalThis as typeof globalThis & { openQuickHack?: () => void }).openQuickHack;
    if (!open) throw new Error('Quick Hack callback was not registered');
    open();
  });
  const popup = await popupPromise;
  await expect(popup.getByLabel('Quick Hack note')).toBeVisible();
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => (
    BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('#/popup/'))?.isFocused()
  )), { message: 'Quick Hack has native focus before keyboard input' }).toBe(true);
  return { main, popup };
}

test('Close Window enters background mode, activation restores the app, and Quit exits', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-lifecycle-'));
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    onboarding: { hackmdTokenSetupDeferred: true },
  }));

  const app = await electron.launch({
    args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`],
    cwd: repoRoot,
    env: { ...process.env, ...FOREGROUND, HOME: home },
  });
  const appProcess = app.process();

  try {
    const main = await app.firstWindow();
    await expect(main.getByRole('heading', { name: 'No note selected' })).toBeVisible();
    expect(await app.evaluate(({ app: electronApp }) => electronApp.dock?.isVisible())).toBe(true);

    await app.evaluate(({ Menu }) => {
      const fileMenu = Menu.getApplicationMenu()?.items.find((item) => item.label === 'File');
      const closeWindow = fileMenu?.submenu?.items.find((item) => item.label === 'Close Window');
      if (!closeWindow?.click) {
        throw new Error('Close Window menu item is missing');
      }
      closeWindow.click(closeWindow, undefined, {} as Electron.KeyboardEvent);
    });
    await expect.poll(() => app.windows().length).toBe(0);
    await expect.poll(() => app.evaluate(({ app: electronApp }) => electronApp.dock?.isVisible())).toBe(false);
    expect(appProcess.exitCode).toBeNull();

    const reopenedPromise = app.waitForEvent('window');
    await app.evaluate(({ app: electronApp }) => electronApp.emit('activate'));
    const reopened = await reopenedPromise;
    await expect(reopened.getByRole('heading', { name: 'No note selected' })).toBeVisible();
    expect(await app.evaluate(({ app: electronApp }) => electronApp.dock?.isVisible())).toBe(true);

    await app.evaluate(({ app: electronApp }) => {
      setImmediate(() => electronApp.quit());
    });
    await expect.poll(() => appProcess.exitCode).toBe(0);
  } finally {
    if (appProcess.exitCode === null) {
      appProcess.kill('SIGKILL');
    }
  }
});

const readUnsentText = async (popup: Page) => {
  const data = await popup.evaluate(() => window.hackdeskPopupAPI!.readPluginData(['hackdesk.quick-hack']));
  return data['hackdesk.quick-hack']?.storage.text;
};

test('canceling Quick Hack returns focus to main and preserves the capture buffer', async () => {
  const app = await launchQuickHackFixture();
  try {
    const { main, popup } = await openQuickHackFromMain(app);
    await popup.getByLabel('Quick Hack note').fill('Keep this canceled capture');
    await expect.poll(() => readUnsentText(popup)).toBe('Keep this canceled capture');
    await popup.keyboard.press('Escape');
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows();
      return {
        mainFocused: windows.find(window => window.webContents.getURL().includes('#/electron'))?.isFocused(),
        popupVisible: windows.find(window => window.webContents.getURL().includes('#/popup/'))?.isVisible(),
      };
    })).toEqual({ mainFocused: true, popupVisible: false });
    await expect(main.getByRole('heading', { name: 'No note selected' })).toBeVisible();
    expect(await readUnsentText(popup)).toBe('Keep this canceled capture');
    expect(app.process().exitCode).toBeNull();
  } finally {
    if (app.process().exitCode === null) app.process().kill('SIGKILL');
  }
});

test('the Quick Hack hotkey dismisses the popup it opened and keeps its text', async () => {
  const app = await launchQuickHackFixture();
  try {
    const { popup } = await openQuickHackFromMain(app);
    await popup.getByLabel('Quick Hack note').fill('Toggle keeps this');
    await app.evaluate(() => (globalThis as typeof globalThis & { openQuickHack: () => void }).openQuickHack());
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows();
      return {
        mainFocused: windows.find(window => window.webContents.getURL().includes('#/electron'))?.isFocused(),
        popupVisible: windows.find(window => window.webContents.getURL().includes('#/popup/'))?.isVisible(),
      };
    })).toEqual({ mainFocused: true, popupVisible: false });

    await app.evaluate(() => (globalThis as typeof globalThis & { openQuickHack: () => void }).openQuickHack());
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => (
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('#/popup/'))?.isFocused()
    ))).toBe(true);
    await expect(popup.getByLabel('Quick Hack note')).toHaveText('Toggle keeps this');
  } finally {
    if (app.process().exitCode === null) app.process().kill('SIGKILL');
  }
});

test('Cmd+Q from Quick Hack exits the whole app', async () => {
  const app = await launchQuickHackFixture();
  const appProcess = app.process();
  try {
    await openQuickHackFromMain(app);
    // Exercise Electron's native before-input-event handler, not OS key delivery.
    await app.evaluate(({ BrowserWindow }) => {
      const popup = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('#/popup/'))!;
      popup.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Q', modifiers: ['meta'] });
    });
    await expect.poll(() => appProcess.exitCode).toBe(0);
  } finally {
    if (appProcess.exitCode === null) appProcess.kill('SIGKILL');
  }
});
