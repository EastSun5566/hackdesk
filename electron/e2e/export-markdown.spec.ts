import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, test } from './fixtures/hackdesk';

test('exports the open note with its unsaved text, a note that is not open, and one whose file is gone', async ({ hackdesk }) => {
  const { app, page, home, vault } = await hackdesk({ vault: { 'Alpha.md': '# Alpha\n', 'Beta.md': '# Beta\n\nBeta body\n' } });
  // Saves where the dialog suggests, but in the test's own home, as someone pressing Enter would.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      const { defaultPath } = args.at(-1) as { defaultPath: string };
      return { canceled: false, filePath: `${folder}/exported ${defaultPath.split(/[/\\]/).at(-1)}` };
    }) as unknown as typeof dialog.showSaveDialog;
  }, home);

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
