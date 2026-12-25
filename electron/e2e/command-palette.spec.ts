import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';
import { test as hackdeskTest } from './fixtures/hackdesk';

const repoRoot = resolve(import.meta.dirname, '../..');
const primary = process.platform === 'darwin' ? 'Meta' : 'Control';

async function openPalette(page: Page, search: string) {
  await page.keyboard.press(`${primary}+Shift+P`);
  await page.getByRole('combobox').fill(search);
}

test('the palette highlights matches, moves and renames notes, and opens a Settings page', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-palette-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(join(vault, 'Archive'), { recursive: true });
  await writeFile(join(vault, 'Plan.md'), '# Plan\n\nShip offline reading first.\n');
  await writeFile(join(vault, 'Archive', 'Old.md'), '# Old\n\nLast year.\n');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings, localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' }, onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('treeitem', { name: /^Plan/ }).first().click();
    await expect(page.locator('.cm-content')).toContainText('Ship offline reading first.');

    await openPalette(page, 'nn');
    const newNote = page.getByRole('option', { name: /^New Note(?! from)/ });
    await expect(newNote.locator('mark')).toHaveText(['N', 'N']);
    await page.keyboard.press('Escape');

    await openPalette(page, 'move note');
    await page.getByRole('option', { name: /^Move Note to Folder/ }).click();
    const picker = page.getByRole('dialog', { name: 'Move Note to Folder' });
    await picker.getByRole('option', { name: /^Archive/ }).click();
    await expect(picker).toHaveCount(0);
    await expect.poll(async () => (await readdir(join(vault, 'Archive'))).sort()).toEqual(['Old.md', 'Plan.md']);

    await openPalette(page, 'rename note');
    await page.getByRole('option', { name: /^Rename Note/ }).click();
    const rename = page.getByRole('dialog', { name: 'Rename Note' });
    await expect(rename.getByLabel('Title')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(rename).toHaveCount(0);

    await openPalette(page, 'settings ai');
    await page.getByRole('option', { name: /^Open Settings: AI/ }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('tab', { name: 'AI' })).toHaveAttribute('aria-selected', 'true');
  } finally {
    await app.close();
  }
});

hackdeskTest('the palette leads to Quick Open and back, and to themes, the Finder and Connect HackMD', async ({ hackdesk }) => {
  const { page } = await hackdesk({
    vault: { 'Plan.md': '# Plan\n\nShip it.\n', 'Archive/Old.md': '# Old\n\nLast year.\n' },
    // Shortcuts chosen in an earlier version still work.
    settings: { shortcuts: { 'open-command-palette': 'mod+j', 'open-quick-open': 'mod+alt+o' } },
  });
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  const quickOpen = page.getByRole('dialog', { name: 'Quick Open' });
  const editor = page.locator('.cm-content');
  await page.getByRole('treeitem', { name: /^Plan/ }).first().click();
  await expect(editor).toContainText('Ship it.');
  await editor.click();

  // Everything by keyboard: each picker takes what is typed as soon as it shows, even the first time.
  await page.keyboard.press(`${primary}+j`);
  await page.keyboard.type('new');
  await expect(palette.getByRole('combobox')).toHaveValue('new');
  await expect(editor).not.toContainText('new');
  await palette.getByRole('combobox').fill('');
  await expect(palette.getByRole('option').first()).toHaveAccessibleName(/^New Tab/);
  await page.keyboard.type('quick open');
  await page.keyboard.press('Enter');
  await expect(quickOpen.getByRole('combobox')).toBeFocused();
  await expect(quickOpen).toHaveAccessibleDescription('Press Esc for commands.');
  await page.keyboard.press('Escape');
  await expect(palette.getByRole('combobox')).toBeFocused();
  await expect(palette.getByRole('combobox')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(editor).toBeFocused();

  await page.keyboard.press(`${primary}+j`);
  await page.getByRole('combobox', { name: 'Search commands' }).fill('quick open');
  await page.keyboard.press('Enter');
  await quickOpen.getByRole('combobox').fill('Old');
  await page.keyboard.press('Enter');
  await expect(editor).toContainText('Last year.');
  await expect(quickOpen).toBeHidden();
  await expect(editor).toBeFocused();

  // So does one chosen for Quick Open. A folder is selected in the sidebar, which then has the focus.
  await page.keyboard.press(`${primary}+Alt+o`);
  await quickOpen.getByRole('combobox').fill('Archive');
  await quickOpen.getByRole('group', { name: 'Folders' }).getByRole('option', { name: /^Archive/ }).click();
  await expect(quickOpen).toBeHidden();
  await expect(page.getByRole('treeitem', { name: /^Archive/ })).toBeFocused();

  await page.keyboard.press(`${primary}+j`);
  await palette.getByRole('combobox').fill('dark theme');
  await palette.getByRole('option', { name: /^Use Dark Theme/ }).click();
  await expect(palette).toBeHidden();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.keyboard.press(`${primary}+j`);
  await palette.getByRole('combobox').fill('dark');
  await expect(palette.getByRole('option', { name: /Use Dark Theme.*Current appearance/ })).toHaveAttribute('aria-disabled', 'true');

  await palette.getByRole('combobox').fill('Plan');
  await palette.getByRole('option', { name: 'Show Finder Results for “Plan”' }).click();
  await expect(palette).toBeHidden();
  await expect(page.getByPlaceholder('Search notes', { exact: true })).toHaveValue('Plan');

  await page.keyboard.press(`${primary}+j`);
  await palette.getByRole('combobox').fill('connect hackmd');
  await palette.getByRole('option', { name: /^Connect HackMD/ }).click();
  await expect(palette).toBeHidden();
  await expect(page.getByRole('dialog', { name: /HackMD/ })).toBeVisible();
});
