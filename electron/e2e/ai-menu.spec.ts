import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';

import { createFakeCli } from '../../plugins/hackdesk.ai/fake-cli-fixtures';
import { defaultAiSettings } from '../../plugins/hackdesk.ai/settings';
import { expect, primary, test } from './fixtures/hackdesk';

const menuOf = (page: Page) => page.getByRole('dialog', { name: 'Ask AI' });

/** `settings.json` as an earlier version left it, with a stand-in for Claude on. */
async function withClaude() {
  const { executable } = await createFakeCli('claude');
  return {
    ai: {
      ...defaultAiSettings,
      providers: { ...defaultAiSettings.providers, claude: { enabled: true, model: null, commandPath: executable } },
      defaultProvider: 'claude',
    },
    /** What Claude was asked last. */
    lastPrompt: async () => {
      const lines = (await readFile(join(dirname(executable), 'prompts.ndjson'), 'utf8').catch(() => '')).trim().split('\n');
      return lines.at(-1) || null;
    },
  };
}

test('the AI menu opens from every place that names it, on the whole note, and gives the keyboard back', async ({ hackdesk }) => {
  const { ai } = await withClaude();
  const { app, page } = await hackdesk({
    settings: { ai, shortcuts: { 'ai-assist': 'mod+alt+a' } },
    vault: { 'Alpha.md': '# Alpha\n\nFirst line\n' },
  });
  const row = page.getByRole('treeitem', { name: /^Alpha\b/ });
  await row.click();
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('First line');

  const expectMenu = async () => {
    const menu = menuOf(page);
    await expect(menu.getByText('Edit the whole note')).toBeVisible();
    // It takes the keyboard, and keeps it.
    await expect(menu.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('shorter');
    await expect(menu.getByRole('option')).toHaveCount(2);
    await expect(menu.getByRole('combobox')).toHaveValue('shorter');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(editor).toBeFocused();
  };

  // A shortcut an earlier version saved.
  await page.keyboard.press(`${primary}+Alt+a`);
  await expectMenu();

  await row.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('a');
  await page.keyboard.press('a');
  await expectMenu();

  await page.keyboard.press(`${primary}+Shift+p`);
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox').fill('ask ai');
  await palette.getByRole('option', { name: /^Ask AI…/ }).click();
  await expectMenu();

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /^Ask AI…/ }).click();
  await expectMenu();

  const accelerator = await app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()!.items.find((entry) => entry.label === 'Edit')!.submenu!.items
      .find((entry) => entry.label === 'Ask AI…')!;
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
    return String(item.accelerator);
  });
  expect(accelerator).toMatch(/Alt\+/);
  await expectMenu();
});

test('from a view of the note, the AI menu brings the editor back first', async ({ hackdesk }) => {
  const { ai } = await withClaude();
  const { page } = await hackdesk({ settings: { ai, shortcuts: { 'ai-assist': 'mod+alt+a' } }, vault: { 'Alpha.md': '# Alpha\n\nFirst line\n' } });
  await page.getByRole('treeitem', { name: /^Alpha\b/ }).click();
  const editor = page.locator('.cm-content');
  const showOutline = async () => {
    await page.getByRole('button', { name: 'Show Outline' }).click();
    await expect(page.getByRole('tree', { name: 'Outline' })).toBeVisible();
    await expect(editor).toHaveCount(0);
  };
  await expect(editor).toContainText('First line');

  await showOutline();
  await page.keyboard.press(`${primary}+Alt+a`);
  await expect(menuOf(page).getByRole('combobox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeFocused();

  await showOutline();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /^Ask AI…/ }).click();
  await expect(menuOf(page).getByRole('combobox')).toBeFocused();
});

test('beside another note, AI works on the note in the active pane and is told its title', async ({ hackdesk }) => {
  const { ai, lastPrompt } = await withClaude();
  const { page } = await hackdesk({
    settings: { ai, shortcuts: { 'ai-assist': 'mod+alt+a' } },
    vault: { 'Alpha.md': 'First note\n', 'Beta.md': 'Second note\n' },
  });
  const open = (name: string) => page.getByRole('treeitem', { name: new RegExp(`^${name}\\b`) }).click();
  await open('Alpha');
  await expect(page.locator('.cm-content')).toContainText('First note');
  await page.keyboard.press(`${primary}+\\`);
  await expect(page.locator('.cm-content')).toHaveCount(2);
  await open('Beta');
  const [alpha, beta] = ['First note', 'Second note'].map((text) => page.locator('.cm-editor', { hasText: text }));

  for (const [editor, title, text] of [[alpha!, 'Alpha', 'First note'], [beta!, 'Beta', 'Second note']] as const) {
    await editor.locator('.cm-content').click();
    await page.keyboard.press(`${primary}+Alt+a`);
    await expect(editor.getByRole('dialog', { name: 'Ask AI' })).toBeVisible();
    await page.getByText('Fix spelling & grammar').click();
    await expect(editor.getByRole('toolbar', { name: 'AI result' })).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'AI result' })).toHaveCount(1);
    expect(await lastPrompt()).toContain(`Note title: ${title}\\n`);
    expect(await lastPrompt()).toContain(text);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('toolbar', { name: 'AI result' })).toHaveCount(0);
  }
});

test('AI works on a draft that is not saved anywhere yet', async ({ hackdesk }) => {
  const { ai, lastPrompt } = await withClaude();
  const { page } = await hackdesk({ settings: { ai, shortcuts: { 'ai-assist': 'mod+alt+a' } } });
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.type('Helo wrold');
  await page.keyboard.press(`${primary}+Alt+a`);
  await menuOf(page).getByText('Fix spelling & grammar').click();
  await expect(page.getByRole('toolbar', { name: 'AI result' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(editor).toHaveText('Hello');
  expect(await lastPrompt()).toContain('<selection>\\nHelo wrold\\n</selection>');
});
