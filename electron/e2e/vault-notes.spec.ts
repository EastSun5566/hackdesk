import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { LOCAL_IMAGE_PNG } from './fixtures/local-image';

/** Opens a set of two folders, with a note of the second one in front while the first one is open. */
async function openOther(hackdesk: (options: object) => Promise<HackDesk>) {
  const first = await hackdesk({ vault: { 'A/Alpha.md': '# Alpha\n', 'B/Plans/Plan.md': '# Plan\n\nIn B' } });
  await writeFile(first.settingsPath, JSON.stringify({
    ...await first.readSettings(),
    localVault: {
      vaults: ['A', 'B'].map((name) => ({ id: name, path: join(first.vault, name) })),
      activeVaultId: 'B',
      workspaces: [{ id: 'work', name: 'Work', vaultIds: ['A', 'B'] }],
      activeWorkspaceId: 'work',
    },
  }));
  const desk = await first.crash();
  const { page } = desk;
  // The folders that were open are shown again once the folder is read, which can undo a click before it.
  const plan = page.getByRole('treeitem', { name: 'Plan', exact: true });
  await expect(async () => {
    if (!await plan.isVisible()) await page.getByRole('button', { name: 'Expand Plans', exact: true }).click({ timeout: 1000 });
    await plan.click({ timeout: 1000 });
  }).toPass();
  await expect(page.locator('.cm-content')).toContainText('In B');
  await page.getByRole('button', { name: 'Open A', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Hide A notes', exact: true })).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('In B');
  return desk;
}

test('a note of another folder in the set takes an image, a new title and a copy', async ({ hackdesk }) => {
  const { app, page, vault } = await openOther(hackdesk);
  const plans = join(vault, 'B', 'Plans');
  const editor = page.locator('.cm-content');

  await editor.click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.press('Enter');
  await editor.evaluate((element, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'shot.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...LOCAL_IMAGE_PNG]);
  await expect(editor).toContainText('![shot.png](');
  await page.keyboard.press(`${primary}+Home`);
  await expect(page.locator('.cm-hackmd-image-preview img')).toHaveJSProperty('naturalWidth', 1);
  await page.keyboard.press(`${primary}+s`);
  await expect.poll(() => readFile(join(plans, 'Plan.md'), 'utf8')).toMatch(/!\[shot\.png\]\(.+\.png\)/);

  await runCommand(page, 'Rename Note');
  const rename = page.getByRole('dialog', { name: 'Rename Note' });
  await rename.getByLabel('Title').fill('Roadmap');
  await rename.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Roadmap', exact: true, selected: true })).toBeVisible();

  await runCommand(page, 'Copy Note Content');
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toContain('In B');

  await runCommand(page, 'Duplicate Note');
  await expect(page.getByRole('tab', { name: 'Copy of Roadmap', exact: true, selected: true })).toBeVisible();
  await expect(editor).toContainText('In B');
  expect((await readdir(plans)).sort()).toEqual(['Copy of Roadmap.md', 'Roadmap.md', 'attachments']);
  expect((await readdir(join(vault, 'A'))).sort()).toEqual(['.hackdesk', 'Alpha.md']);
});
