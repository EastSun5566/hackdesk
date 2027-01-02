import type { ElectronApplication, Page } from '@playwright/test';
import { join } from 'node:path';

import { expect, openPluginsPage, primary, runCommand, test } from './fixtures/hackdesk';

const popupOf = (app: ElectronApplication) => app.windows().find((window) => window.url().includes('#/popup/'));
const hasGlobalShortcut = (app: ElectronApplication) => app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Ctrl+Alt+J'));
/** What `hackdesk --quick-capture` tells the HackDesk that runs. */
const askForQuickHack = (app: ElectronApplication) => app.evaluate(({ app: electronApp }) => {
  electronApp.emit('second-instance', {}, ['--quick-capture'], electronApp.getAppPath());
});

const askAtStartup = join(import.meta.dirname, 'fixtures/ask-at-startup.cjs');
const countWindows = (app: ElectronApplication) => app.evaluate(() => (globalThis as { windowCount?: number }).windowCount);

async function toggleQuickHack(page: Page, on: boolean) {
  const plugins = await openPluginsPage({ page });
  const toggle = plugins.getByRole('switch', { name: 'Quick Hack', exact: true });
  await toggle.click();
  await expect(toggle).toBeChecked({ checked: on });
}

/** Whether the window offers Quick Hack: its keys and its setting in Settings, and the palette. Settings is open before. */
async function expectOffered(page: Page, offered: boolean) {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByRole('switch', { name: 'Keep open after capture' })).toHaveCount(offered ? 1 : 0);
  await settings.getByRole('tab', { name: 'Shortcuts', exact: true }).click();
  await expect(settings.getByRole('button', { name: 'Set shortcut for Save Note', exact: true })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Set shortcut for Quick Hack', exact: true })).toHaveCount(offered ? 1 : 0);
  await expect(settings.getByRole('button', { name: 'Set shortcut for Pin Quick Hack', exact: true })).toHaveCount(offered ? 1 : 0);
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  await page.keyboard.press(`${primary}+Shift+p`);
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox').fill('quick');
  await expect(palette.getByRole('option', { name: /^Quick Open/ })).toBeVisible();
  await expect(palette.getByRole('option', { name: /^Quick Hack/ })).toHaveCount(offered ? 1 : 0);
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
}

test('Quick Hack can be turned off, also while it is open and after a restart, and comes back as it was', async ({ hackdesk }) => {
  let desk = await hackdesk({
    vault: { 'Note.md': '# Note\n' },
    settings: { shortcuts: { 'hackdesk.quick-hack.popup': 'control+alt+j' } },
  });
  await expect.poll(() => hasGlobalShortcut(desk.app)).toBe(true);
  await runCommand(desk.page, 'Quick Hack');
  await expect.poll(() => popupOf(desk.app) !== undefined).toBe(true);
  await popupOf(desk.app)!.getByLabel('Quick Hack note').fill('Not sent yet');

  await toggleQuickHack(desk.page, false);
  await expect.poll(() => popupOf(desk.app)).toBeUndefined();
  expect(await hasGlobalShortcut(desk.app)).toBe(false);
  await expectOffered(desk.page, false);

  // A desktop shortcut that still asks for it brings HackDesk to the front instead.
  await desk.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].hide(); });
  await askForQuickHack(desk.app);
  await expect.poll(() => desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.isVisible()))).toEqual([true]);

  desk = await desk.restart(['--quick-capture']);
  await openPluginsPage(desk);
  await expectOffered(desk.page, false);
  expect(popupOf(desk.app)).toBeUndefined();
  expect(await hasGlobalShortcut(desk.app)).toBe(false);

  await toggleQuickHack(desk.page, true);
  await expectOffered(desk.page, true);
  expect(await hasGlobalShortcut(desk.app)).toBe(true);
  await askForQuickHack(desk.app);
  await expect.poll(() => popupOf(desk.app) !== undefined).toBe(true);
  await expect(popupOf(desk.app)!.getByLabel('Quick Hack note')).toHaveText('Not sent yet');
});

test('asked for Quick Hack while it starts, HackDesk opens it only if it is on', async ({ hackdesk }) => {
  let desk = await hackdesk({ vault: { 'Note.md': '# Note\n' }, entry: askAtStartup });
  await toggleQuickHack(desk.page, false);
  desk = await desk.restart(['--ask-at-startup']);
  await toggleQuickHack(desk.page, true);
  expect(await countWindows(desk.app)).toBe(1);

  desk = await desk.restart(['--ask-at-startup']);
  await expect.poll(() => popupOf(desk.app) !== undefined).toBe(true);
});
