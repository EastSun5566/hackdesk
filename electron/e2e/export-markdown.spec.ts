import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { ElectronApplication } from '@playwright/test';

import { expect, primary, test } from './fixtures/hackdesk';

/** Saves where the dialog suggests, but in the test's own home, as someone pressing Enter would. */
async function saveWhereSuggested(app: ElectronApplication, home: string) {
  await app.evaluate(({ dialog }, folder) => {
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      const { defaultPath } = args.at(-1) as { defaultPath: string };
      return { canceled: false, filePath: `${folder}/exported ${defaultPath.split(/[/\\]/).at(-1)}` };
    }) as unknown as typeof dialog.showSaveDialog;
  }, home);
}

test('exports the open note with its unsaved text, a note that is not open, and one whose file is gone', async ({ hackdesk }) => {
  const { app, page, home, vault } = await hackdesk({ vault: { 'Alpha.md': '# Alpha\n', 'Beta.md': '# Beta\n\nBeta body\n' } });
  await saveWhereSuggested(app, home);

  await page.getByRole('treeitem', { name: /^Alpha\b/ }).click();
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('Alpha');
  await editor.fill('# Alpha\n\nNot saved yet');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Export Markdown' }).click();
  await expect(page.getByText('Note exported.')).toBeVisible();
  expect(await readFile(join(home, 'exported Alpha.md'), 'utf8')).toBe('# Alpha\n\nNot saved yet');

  // The first menu fades out; until then its item is there too.
  await expect(page.getByRole('menuitem', { name: 'Export Markdown' })).toHaveCount(0);

  await page.getByRole('treeitem', { name: /^Beta\b/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Export Markdown' }).click();
  await expect.poll(() => readFile(join(home, 'exported Beta.md'), 'utf8').catch(() => null)).toBe('# Beta\n\nBeta body\n');

  // The text is still there to save once the file is gone, even with the note no longer in the sidebar.
  await editor.fill('# Alpha\n\nFile deleted');
  await rm(join(vault, 'Alpha.md'));
  await expect(page.getByRole('treeitem', { name: /^Alpha\b/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Export Markdown' }).click();
  await expect.poll(() => readFile(join(home, 'exported Alpha.md'), 'utf8')).toBe('# Alpha\n\nFile deleted');
});

test('exports from the File menu, the leader menu, the palette and a shortcut saved by an earlier version', async ({ hackdesk }) => {
  const { app, page, home } = await hackdesk({
    settings: { shortcuts: { 'export-note-markdown': 'mod+alt+e' } },
    vault: { 'Alpha.md': '# Alpha\n' },
  });
  await saveWhereSuggested(app, home);
  const exported = join(home, 'exported Alpha.md');
  const expectExported = async () => {
    await expect.poll(() => readFile(exported, 'utf8').catch(() => null)).toBe('# Alpha\n');
    await rm(exported);
  };
  const menuItem = () => app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()!.items.find((entry) => entry.label === 'File')!.submenu!.items
      .find((entry) => entry.label === 'Export Note as Markdown')!;
    return { accelerator: String(item.accelerator), click: item.click(undefined, BrowserWindow.getAllWindows()[0], undefined) };
  });

  const row = page.getByRole('treeitem', { name: /^Alpha\b/ });
  await row.click();
  await expect(page.locator('.cm-content')).toContainText('Alpha');

  expect((await menuItem()).accelerator).toMatch(/Alt\+/);
  await expectExported();

  await page.keyboard.press(`${primary}+Alt+e`);
  await expectExported();

  await row.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('n');
  await page.keyboard.press('e');
  await expectExported();

  await page.keyboard.press(`${primary}+Shift+p`);
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox').fill('markdown export');
  await palette.getByRole('option', { name: /Export Note as Markdown/ }).click();
  await expectExported();
});
