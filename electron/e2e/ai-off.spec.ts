import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';

import { createFakeCli } from '../../plugins/hackdesk.ai/fake-cli-fixtures';
import { defaultAiSettings } from '../../plugins/hackdesk.ai/settings';
import { expect, openPluginsPage, primary, runCommand, test } from './fixtures/hackdesk';

const editorOf = (page: Page) => page.locator('.cm-content');
const aiSwitch = async (page: Page) => (await openPluginsPage({ page })).getByRole('switch', { name: 'AI', exact: true });

async function closeSettings(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
}

const isInMenus = (app: ElectronApplication) => app.evaluate(({ Menu }) => (
  Menu.getApplicationMenu()!.items.some(({ submenu }) => submenu?.items.some(({ label }) => label === 'Ask AI…'))
));

/** Presses ⌘K with the note's text selected, which is for AI while it is on. */
async function pressAiKeys(page: Page) {
  await editorOf(page).click();
  await page.keyboard.press(`${primary}+a`);
  await page.keyboard.press(`${primary}+k`);
}

/** Whether the window offers AI: ⌘K on the note, the palette and the note's menu. */
async function expectAi(page: Page, on: boolean) {
  await pressAiKeys(page);
  await expect(page.getByRole('dialog', { name: on ? 'Ask AI' : 'Command Palette' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.keyboard.press(`${primary}+Shift+p`);
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox').fill('ask ai');
  await expect(palette.getByRole('option', { name: /^Ask AI…/ })).toHaveCount(on ? 1 : 0);
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);

  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: /^Rename/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Ask AI…/ })).toHaveCount(on ? 1 : 0);
  await page.keyboard.press('Escape');
}

test('AI can be turned off, in every window and after a restart, and comes back as it was', async ({ hackdesk }) => {
  const { executable } = await createFakeCli('claude');
  const ai = {
    ...defaultAiSettings,
    providers: { ...defaultAiSettings.providers, claude: { enabled: true, model: null, commandPath: executable } },
    defaultProvider: 'claude',
    translateLanguage: 'Japanese',
  };
  let desk = await hackdesk({ settings: { ai }, vault: { 'Note.md': '# Note\n\nSome words\n' } });
  const { home } = desk;
  const readNote = () => desk.page.getByRole('treeitem', { name: /^Note\b/ }).click();
  await readNote();
  await expectAi(desk.page, true);
  expect(await isInMenus(desk.app)).toBe(true);

  const opened = desk.app.waitForEvent('window');
  await runCommand(desk.page, 'New Window');
  const other = await opened;
  await other.getByRole('treeitem', { name: /^Note\b/ }).click();
  await expectAi(other, true);

  await (await aiSwitch(desk.page)).click();
  await expect(await aiSwitch(desk.page)).not.toBeChecked();
  const settings = desk.page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: /^AI/ }).click();
  await expect(settings.getByText('Agent access').first()).toBeVisible();
  await expect(settings.getByLabel('Translate into')).toHaveCount(0);
  await closeSettings(desk.page);
  await expectAi(desk.page, false);
  await expectAi(other, false);
  expect(await isInMenus(desk.app)).toBe(false);
  expect(JSON.parse(await readFile(join(home, '.hackdesk/plugins.json'), 'utf8'))).toMatchObject({ 'hackdesk.ai': { on: false } });

  desk = await desk.restart();
  await readNote();
  await expectAi(desk.page, false);
  await expect.poll(() => isInMenus(desk.app)).toBe(false);

  await (await aiSwitch(desk.page)).click();
  await expect(await aiSwitch(desk.page)).toBeChecked();
  await desk.page.getByRole('tab', { name: /^AI/ }).click();
  await expect(desk.page.getByLabel('Translate into')).toHaveValue('Japanese');
  await closeSettings(desk.page);
  await expectAi(desk.page, true);
  expect(await isInMenus(desk.app)).toBe(true);

  // It answers again.
  await pressAiKeys(desk.page);
  await desk.page.getByRole('dialog', { name: 'Ask AI' }).getByText('Fix spelling & grammar').click();
  await expect(desk.page.locator('.cm-ai-inserted')).toHaveText('Hello');
});
