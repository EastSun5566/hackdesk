import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { BaseWindow, MessageBoxOptions } from 'electron';

import { defaultSettings } from '../../src/lib/settings';
import { killApp } from './fixtures/process';
import { readUnsavedTexts } from './fixtures/unsaved-notes';

const repoRoot = resolve(import.meta.dirname, '../..');

async function launchApp(home: string, userData: string, openQuickCapture = false) {
  return electron.launch({
    args: [
      repoRoot,
      `--user-data-dir=${userData}`,
      `--hackdesk-home=${home}`,
      ...(openQuickCapture ? ['--quick-capture'] : []),
    ],
    cwd: repoRoot,
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
    },
  });
}

async function readUnsentText(home: string) {
  // Until Quick Hack keeps something, there is no file.
  const file = await readFile(join(home, '.hackdesk/plugin-data/hackdesk.quick-hack.json'), 'utf8').catch(() => null);
  return file === null ? undefined : (JSON.parse(file) as { storage: { text?: string } }).storage.text;
}

async function stopAfterCrash(app: ElectronApplication) {
  await killApp(app);
}

test('recovers an accepted Quick Hack after restart and clears recovery after save', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-smoke-'));
  const userData = join(home, 'user-data');
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault, { recursive: true });
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
  }));

  const capturedText = `Recovered capture ${Date.now()}`;
  const firstApp = await launchApp(home, userData, true);
  let firstAppCrashed = false;
  try {
    await expect.poll(() => firstApp.windows().map((page) => page.url())).toEqual(expect.arrayContaining([
      expect.stringContaining('#/electron'),
      expect.stringContaining('#/popup/'),
    ]));
    const firstMain = firstApp.windows().find((page) => page.url().includes('#/electron'))!;
    const quickCapture = firstApp.windows().find((page) => page.url().includes('#/popup/'))!;

    await expect(firstMain.getByRole('button', { name: 'Switch workspace, current: vault', exact: true })).toBeVisible();
    await quickCapture.getByLabel('Quick Hack note').fill(capturedText);
    await quickCapture.getByRole('button', { name: 'Capture' }).click();
    await expect(firstMain.locator('.cm-content')).toContainText(capturedText);
    // The window says that it took the text only once that is on disk.
    expect(await readUnsavedTexts(home)).toEqual([capturedText]);
    await stopAfterCrash(firstApp);
    firstAppCrashed = true;
  } finally {
    if (!firstAppCrashed) {
      await killApp(firstApp);
    }
  }

  const restartedApp = await launchApp(home, userData);
  try {
    const restartedMain = await restartedApp.firstWindow();
    await expect(restartedMain.locator('.cm-content')).toContainText(capturedText);
    await restartedMain.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => readUnsavedTexts(home)).toEqual([]);
  } finally {
    await killApp(restartedApp);
  }
});

test('a pinned Quick Hack stays open across captures with Markdown kept as typed', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-smoke-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault, { recursive: true });
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    quickCapture: { keepOpen: true, pinShortcut: 'mod+alt+k' },
  }));

  const app = await launchApp(home, join(home, 'user-data'), true);
  try {
    await expect.poll(() => app.windows().map((page) => page.url())).toEqual(expect.arrayContaining([
      expect.stringContaining('#/electron'),
      expect.stringContaining('#/popup/'),
    ]));
    const main = app.windows().find((page) => page.url().includes('#/electron'))!;
    const popup = app.windows().find((page) => page.url().includes('#/popup/'))!;
    const popupVisible = () => app.evaluate(({ BrowserWindow }) => (
      BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#/popup/'))?.isVisible() ?? false
    ));
    await expect(main.getByRole('button', { name: 'Switch workspace, current: vault', exact: true })).toBeVisible();
    const pin = popup.getByRole('button', { name: 'Pin Quick Hack' });
    await expect(pin).toHaveAttribute('aria-pressed', 'true');

    const note = popup.getByLabel('Quick Hack note');
    await note.fill('# First pinned idea');
    await expect(note.locator('.cm-line').first()).toHaveText('# First pinned idea');
    await popup.getByRole('button', { name: 'Capture', exact: true }).click();
    await expect(main.locator('.cm-content')).toContainText('First pinned idea');
    await expect(popup.getByRole('status')).toHaveText('Captured');
    await expect(note.locator('.cm-placeholder')).toBeVisible();
    expect(await popupVisible()).toBe(true);

    // The pin shortcut chosen in Settings unpins it; unpinned, the next capture closes the popup.
    await note.press('ControlOrMeta+Alt+k');
    await expect(pin).toHaveAttribute('aria-pressed', 'false');
    await note.fill('Second idea');
    await popup.getByRole('button', { name: 'Capture', exact: true }).click();
    await expect(main.locator('.cm-content')).toContainText('Second idea');
    await expect.poll(popupVisible).toBe(false);
    // The next opening starts pinned again, from the setting.
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await killApp(app);
  }
});

test('unsent Quick Hack text is there after a restart, also what an older HackDesk kept', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-smoke-'));
  const userData = join(home, 'user-data');
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
  }));
  const open = async () => {
    const app = await launchApp(home, userData, true);
    await expect.poll(() => app.windows().map((page) => page.url())).toEqual(expect.arrayContaining([
      expect.stringContaining('#/electron'),
      expect.stringContaining('#/popup/'),
    ]));
    // Quitting asks the main window first, which can't answer while it loads.
    const main = app.windows().find((page) => page.url().includes('#/electron'))!;
    await expect(main.getByRole('button', { name: 'Switch workspace, current: vault', exact: true })).toBeVisible();
    const popup = app.windows().find((page) => page.url().includes('#/popup/'))!;
    return { app, popup, note: popup.getByLabel('Quick Hack note') };
  };

  const older = await open();
  try {
    await expect(older.note).toBeVisible();
    await older.popup.evaluate(() => localStorage.setItem('hackdesk_quick_capture_buffer', JSON.stringify({ version: 1, content: 'Kept before' })));
  } finally {
    await older.app.close();
  }

  const updated = await open();
  try {
    await expect(updated.note).toHaveText('Kept before');
    await expect.poll(() => updated.popup.evaluate(() => localStorage.getItem('hackdesk_quick_capture_buffer'))).toBeNull();
    await updated.note.fill('Typed just before quitting');
  } finally {
    await updated.app.close();
  }

  const restarted = await open();
  try {
    await expect(restarted.note).toHaveText('Typed just before quitting');
  } finally {
    await killApp(restarted.app);
  }
});

test('renderer recovery targets the failing window and keeps Quick Hack text on its route', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-window-recovery-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings, localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' }, onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const app = await launchApp(home, join(home, 'user-data'), true);
  try {
    await expect.poll(() => app.windows().map(page => page.url())).toEqual(expect.arrayContaining([
      expect.stringContaining('#/electron'), expect.stringContaining('#/popup/'),
    ]));
    const main = app.windows().find(page => page.url().includes('#/electron'))!;
    const capture = app.windows().find(page => page.url().includes('#/popup/'))!;
    await expect(main.getByRole('button', { name: 'Switch workspace, current: vault', exact: true })).toBeVisible();
    await capture.getByLabel('Quick Hack note').fill('Recover this Quick Hack');
    await expect.poll(() => readUnsentText(home)).toBe('Recover this Quick Hack');

    const ids = await app.evaluate(({ BrowserWindow, dialog }) => {
      const calls: { windowId: number; message: string }[] = [];
      Object.assign(globalThis, { recoveryCalls: calls });
      // Answer real recovery dialogs automatically, recording their native parent.
      Object.assign(dialog, { showMessageBox: async (window: BaseWindow, options: MessageBoxOptions) => {
        calls.push({ windowId: window.id, message: options.message });
        return { response: options.buttons!.indexOf('Reload'), checkboxChecked: false };
      } });
      return BrowserWindow.getAllWindows().map(window => ({ id: window.id, url: window.webContents.getURL() }));
    });
    const mainId = ids.find(window => window.url.includes('#/electron'))!.id;
    const captureId = ids.find(window => window.url.includes('#/popup/'))!.id;
    const recoveryCalls = () => app.evaluate(() => (globalThis as typeof globalThis & {
      recoveryCalls: { windowId: number; message: string }[];
    }).recoveryCalls);
    // Playwright's Page remains marked crashed; inspect the recovered renderer through Electron.
    const rendererState = (id: number) => app.evaluate(({ BrowserWindow }, id) => (
      BrowserWindow.fromId(id)!.webContents.executeJavaScript('({ url: location.href, text: document.body.textContent, input: document.querySelector("[aria-label=\'Quick Hack note\']")?.textContent ?? null, workspace: document.querySelector("[aria-label^=\'Switch workspace, current: \']")?.getAttribute("aria-label") ?? null })')
    ), id);

    // Crashes one renderer while the other window has focus. The polls that follow wait for the
    // recovery itself, so a slow reload on a busy runner is not mistaken for a hang.
    const crash = (id: number, focusId: number) => app.evaluate(({ BrowserWindow }, { id, focusId }) => {
      BrowserWindow.fromId(focusId)!.focus();
      BrowserWindow.fromId(id)!.webContents.forcefullyCrashRenderer();
    }, { id, focusId });
    const recovery = { timeout: 20_000 };

    await crash(mainId, captureId);
    await expect.poll(recoveryCalls, recovery).toEqual([{ windowId: mainId, message: 'HackDesk renderer stopped' }]);
    // The recovered window is back on the folder it showed.
    await expect.poll(async () => (await rendererState(mainId)).workspace, recovery).toBe('Switch workspace, current: vault');
    await expect(capture).toHaveURL(/#\/popup\/hackdesk.quick-hack.popup$/);
    await expect(capture.getByLabel('Quick Hack note')).toHaveText('Recover this Quick Hack');

    await crash(captureId, mainId);
    await expect.poll(recoveryCalls, recovery).toEqual([
      { windowId: mainId, message: 'HackDesk renderer stopped' },
      { windowId: captureId, message: 'Quick Hack renderer stopped' },
    ]);
    await expect.poll(() => rendererState(captureId), recovery).toMatchObject({
      url: expect.stringMatching(/#\/popup\/hackdesk.quick-hack.popup$/), input: 'Recover this Quick Hack',
    });
    expect((await rendererState(mainId)).url).toMatch(/#\/electron$/);
  } finally {
    await stopAfterCrash(app);
  }
});
