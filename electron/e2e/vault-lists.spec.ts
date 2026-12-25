import type { ElectronApplication, Page } from '@playwright/test';
import { readdir, readFile, rename, utimes, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { fileManagerName } from '../../src/lib/file-manager';
import { expect, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';

const mainWindows = (app: ElectronApplication) => app.windows().filter((page) => page.url().includes('#/electron'));
const row = (page: Page, title: string) => page.getByRole('treeitem', { name: title, exact: true });

/** Starts with folders A and B, and A open. */
async function openFolders(hackdesk: (options: object) => Promise<HackDesk>, set = false) {
  const first = await hackdesk({ vault: { 'A/Alpha.md': '# Alpha\n\nIn A', 'A/Plans/Plan.md': '# Plan\n', 'B/Beta.md': '# Beta\n\nIn B' } });
  await expect(row(first.page, 'Alpha')).toHaveCount(0);
  // The newest note opens at start: always Alpha.
  await utimes(join(first.vault, 'A', 'Plans', 'Plan.md'), new Date(2020, 0), new Date(2020, 0));
  await writeFile(first.settingsPath, JSON.stringify({
    ...await first.readSettings(),
    localVault: {
      vaults: ['A', 'B'].map((name) => ({ id: name, path: join(first.vault, name) })),
      activeVaultId: 'A',
      workspaces: set ? [{ id: 'work', name: 'Work', vaultIds: ['A', 'B'] }] : [],
      activeWorkspaceId: set ? 'work' : null,
    },
  }));
  const desk = await first.crash();
  await expect(row(desk.page, 'Alpha')).toBeVisible();
  return desk;
}

/** What HackDesk asked the system to show, by the file or folder's name. */
async function recordReveals(app: ElectronApplication) {
  await app.evaluate(({ shell }) => {
    const shown: string[] = [];
    (globalThis as unknown as { revealed: string[] }).revealed = shown;
    shell.showItemInFolder = (path) => { shown.push(path); };
    shell.openPath = async (path) => { shown.push(path); return ''; };
  });
  return async () => (await app.evaluate(() => (globalThis as unknown as { revealed: string[] }).revealed)).map((path) => basename(path));
}

test('two windows each keep to their own folder', async ({ hackdesk }) => {
  const { app, page, vault } = await openFolders(hackdesk);
  const revealed = await recordReveals(app);
  await runCommand(page, 'New Window');
  await expect.poll(() => mainWindows(app).length).toBe(2);
  const other = mainWindows(app).find((candidate) => candidate !== page)!;
  await other.emulateMedia({ reducedMotion: 'reduce' });
  await other.getByRole('button', { name: /^Switch workspace, current: / }).click();
  await other.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: 'B', exact: true }).click();
  await expect(row(other, 'Beta')).toBeVisible();
  await expect(row(other, 'Alpha')).toHaveCount(0);

  // B is the folder opened last. The first window goes on in A.
  await runCommand(page, 'Refresh Notes');
  await runCommand(page, `Reveal Local Vault in ${fileManagerName(process.platform)}`);
  await expect.poll(revealed).toEqual(['A']);
  await row(page, 'Alpha').click();
  await expect(page.locator('.cm-content')).toContainText('In A');
  await runCommand(page, `Reveal Note in ${fileManagerName(process.platform)}`);
  await expect.poll(revealed).toEqual(['A', 'Alpha.md']);

  // Other programs' changes.
  await writeFile(join(vault, 'A', 'Added to A.md'), 'New');
  await writeFile(join(vault, 'B', 'Added to B.md'), 'New');
  await expect(row(page, 'Added to A')).toBeVisible();
  await expect(row(other, 'Added to B')).toBeVisible();

  // HackDesk's own.
  await page.getByRole('button', { name: 'Expand Plans', exact: true }).click();
  await page.getByRole('button', { name: 'New note in Plans', exact: true }).click();
  const newNote = page.getByRole('dialog', { name: 'New Note' });
  await newNote.getByRole('textbox', { name: 'Title' }).fill('Next steps');
  await newNote.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(row(page, 'Next steps')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Next steps', exact: true, selected: true })).toBeVisible();
  await row(other, 'Beta').click();
  await other.locator('.cm-content').click();
  await other.keyboard.type('Typed. ');
  await other.keyboard.press(`${primary}+s`);
  await expect.poll(() => readFile(join(vault, 'B', 'Beta.md'), 'utf8')).toContain('Typed.');

  await expect(page.getByRole('treeitem', { name: /to B$|^Beta$/ })).toHaveCount(0);
  await expect(other.getByRole('treeitem', { name: /to A$|^Alpha$|^Next steps$/ })).toHaveCount(0);
  expect((await readdir(join(vault, 'A', 'Plans'))).sort()).toEqual(['Next steps.md', 'Plan.md']);
  expect((await readdir(join(vault, 'B'))).sort()).toEqual(['.hackdesk', 'Added to B.md', 'Beta.md']);
});

test('every folder of a set shows what changed on disk, and an open note follows its file', async ({ hackdesk }) => {
  const { page, vault } = await openFolders(hackdesk, true);
  // A row in a folder that is not open.
  const closedRow = (title: string) => page.getByRole('button', { name: title, exact: true });
  await expect(closedRow('Beta')).toBeVisible();
  await row(page, 'Alpha').click();
  await expect(page.locator('.cm-content')).toContainText('In A');

  await writeFile(join(vault, 'B', 'Later.md'), 'New');
  await expect(closedRow('Later')).toBeVisible();

  // In the background now, and still followed.
  await page.getByRole('button', { name: 'Open B', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
  await rename(join(vault, 'A', 'Alpha.md'), join(vault, 'A', 'Renamed.md'));
  await expect(closedRow('Renamed')).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Renamed/ })).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('In A');
});
