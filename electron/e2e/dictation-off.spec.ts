import { resolve } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';

import { expect, openPluginsPage, primary, runCommand, test } from './fixtures/hackdesk';

test.skip(process.platform === 'darwin', 'On macOS the system recognizes speech; see dictation.spec.ts.');

const pill = (page: Page) => page.locator('.cm-dictation-pill');
const dictationSwitch = async (page: Page) => (await openPluginsPage({ page })).getByRole('switch', { name: 'Dictation', exact: true });

async function openNote(page: Page) {
  await page.getByRole('treeitem', { name: /^Note\b/ }).click();
  await page.locator('.cm-line', { hasText: 'Words' }).click();
  await page.keyboard.press('End');
}

async function closeSettings(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
}

const isInMenus = (app: ElectronApplication) => app.evaluate(({ Menu }) => (
  Menu.getApplicationMenu()!.items.some(({ submenu }) => submenu?.items.some(({ label }) => label.startsWith('Start Dictation')))
));

/** Whether the window offers dictation: its page in Settings, and the palette. */
async function expectOffered(page: Page, offered: boolean) {
  await page.keyboard.press(`${primary}+Shift+p`);
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox').fill('dictation');
  await expect(palette.getByRole('option', { name: /^Start Dictation/ })).toHaveCount(offered ? 1 : 0);
  await expect(palette.getByRole('option', { name: /^Open Settings: Dictation/ })).toHaveCount(offered ? 1 : 0);
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);

  const settings = await openPluginsPage({ page });
  await expect(settings.getByRole('tab', { name: /^Dictation/ })).toHaveCount(offered ? 1 : 0);
  await closeSettings(page);
}

test('dictation can be turned off, also while it records and after a restart, and comes back as it was', async ({ hackdesk }) => {
  let desk = await hackdesk({
    vault: { 'Note.md': '# Note\n\nWords\n' },
    settings: { dictation: { enabled: true, locale: 'en' }, shortcuts: { dictate: 'mod+alt+9' } },
    env: { HACKDESK_DICTATION_ENGINE: resolve(import.meta.dirname, 'fixtures/dictation-engine.cjs'), HACKDESK_DICTATION_MODEL: 'stand-in.gguf' },
    args: ['--use-fake-device-for-media-stream'],
  });
  await openNote(desk.page);
  await expectOffered(desk.page, true);
  expect(await isInMenus(desk.app)).toBe(true);

  // Another window turns it off while this one records.
  const opened = desk.app.waitForEvent('window');
  await runCommand(desk.page, 'New Window');
  const other = await opened;
  // It opened last, so it is the one with the microphone, once it is ready.
  await expect(other.getByRole('treeitem', { name: /^Note\b/ })).toBeVisible();
  await openNote(desk.page);
  await desk.page.keyboard.press(`${primary}+Alt+9`);
  await expect(desk.page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
  await (await dictationSwitch(other)).click();
  await expect(await dictationSwitch(other)).not.toBeChecked();
  await expect(pill(desk.page)).toHaveCount(0);
  await expect(desk.page.locator('.cm-line', { hasText: 'Words' })).toHaveText('Words');
  await expectOffered(desk.page, false);
  await expect.poll(() => isInMenus(desk.app)).toBe(false);
  await openNote(desk.page);
  await desk.page.keyboard.press(`${primary}+Alt+9`);
  await desk.page.keyboard.type('!');
  await expect(desk.page.locator('.cm-line', { hasText: 'Words' })).toHaveText('Words!');
  await expect(pill(desk.page)).toHaveCount(0);
  await other.close();

  desk = await desk.restart(['--use-fake-device-for-media-stream']);
  await openNote(desk.page);
  await expectOffered(desk.page, false);

  await (await dictationSwitch(desk.page)).click();
  await expect(await dictationSwitch(desk.page)).toBeChecked();
  await desk.page.getByRole('tab', { name: /^Dictation/ }).click();
  await expect(desk.page.getByRole('switch', { name: 'Dictate into notes' })).toBeChecked();
  await closeSettings(desk.page);
  await expectOffered(desk.page, true);
  await openNote(desk.page);
  await desk.page.keyboard.press(`${primary}+Alt+9`);
  await expect(desk.page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
  await expect(pill(desk.page)).toContainText('Ctrl+Alt+9 or Enter to insert');
});
