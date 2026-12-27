import type { ElectronApplication, Page } from '@playwright/test';
import { readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './fixtures/hackdesk';

const row = (page: Page, name: string) => page.getByRole('tree').getByRole('treeitem', { name, exact: true });
const selected = (page: Page) => page.getByRole('tree').getByRole('treeitem', { selected: true })
  .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')));

/** The names of the files that Finder, File Explorer and other apps would paste. */
async function readCopiedFiles(app: ElectronApplication, root: string) {
  const list = await app.evaluate(async ({ clipboard }) => {
    const [item] = await clipboard.read();
    return item?.types.includes('text/uri-list') ? await (await item.getType('text/uri-list') as Blob).text() : '';
  });
  const paths = await Promise.all(list.split(/\r?\n/).filter(Boolean).map((url) => realpath(fileURLToPath(url))));
  return paths.map((path) => path.slice(root.length + 1)).sort();
}

/** Drags from one row onto another, and stops before letting go. */
async function dragOnto(page: Page, name: string, target: string) {
  const from = (await row(page, name).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 48, from.y + from.height / 2, { steps: 2 });
  await expect(page.getByTestId('drag-count')).toBeVisible();
  const to = (await row(page, target).boundingBox())!;
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 8 });
}

test('several notes and folders of a Local Vault are copied, moved and deleted together', async ({ hackdesk }) => {
  const { app, page, vault } = await hackdesk({
    vault: { 'Archive/Old.md': '# Old\n', 'Trip/Plan.md': '# Plan\n', 'Alpha.md': '# Alpha\n', 'Beta.md': '# Beta\n', 'Gamma.md': '# Gamma\n' },
  });
  const root = await realpath(vault);
  const list = async (folder: string) => (await readdir(join(vault, folder))).filter((name) => !name.startsWith('.')).sort();
  const tabs = page.getByRole('tab', { name: /^(Alpha|Beta|Gamma)/ });
  await expect(row(page, 'Gamma')).toBeVisible();
  // Notes are listed by when they changed, which is the same moment for these.
  const [first, middle, last] = (await page.getByRole('tree').getByRole('treeitem', { name: /^(Alpha|Beta|Gamma)$/ })
    .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')!)));
  const files = [`${first}.md`, `${middle}.md`];
  await row(page, first).click();
  await expect(page.getByRole('tab', { name: first, selected: true })).toBeVisible();
  const openTabs = await tabs.allTextContents();

  // Shift takes the rows between, and Cmd or Ctrl one more. None of them opens, and no text is selected.
  await row(page, last).click({ modifiers: ['Shift'] });
  await row(page, 'Trip').click({ modifiers: ['ControlOrMeta'] });
  await row(page, last).click({ modifiers: ['ControlOrMeta'] });
  await expect.poll(() => selected(page)).toEqual(['Trip', first, middle]);
  await expect(tabs).toHaveText(openTabs);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');

  // The keys are for what is selected, wherever the focus is.
  await expect(row(page, last)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => readCopiedFiles(app, root)).toEqual([...files, 'Trip'].sort());

  // Any of them drags all of them, but not into one of themselves.
  await dragOnto(page, middle, 'Trip');
  await expect(page.getByTestId('drag-count')).toHaveText('3');
  await expect(page.getByTestId('note-drop-folder-highlight')).toHaveCount(0);
  await page.mouse.up();
  await dragOnto(page, 'Trip', 'Archive');
  await expect(page.getByTestId('note-drop-folder-highlight')).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => list('Archive')).toEqual([...files, 'Old.md', 'Trip'].sort());
  expect(await list('.')).toEqual(['Archive', `${last}.md`].sort());

  // Once in the closed folder, they are not selected any more; it opens to show the open note. The menu moves them back.
  await expect.poll(() => selected(page)).toEqual([first]);
  await row(page, 'Trip').click({ modifiers: ['ControlOrMeta'] });
  await row(page, middle).click({ modifiers: ['ControlOrMeta'] });
  await row(page, first).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move 3 Items to…' }).click();
  await page.getByRole('option', { name: /Root/ }).click();
  await expect.poll(() => list('.')).toEqual(['Alpha.md', 'Archive', 'Beta.md', 'Gamma.md', 'Trip']);

  // One question deletes them.
  await expect.poll(() => selected(page)).toEqual([first]);
  await row(page, 'Trip').click({ modifiers: ['ControlOrMeta'] });
  await row(page, middle).click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('ControlOrMeta+Backspace');
  const question = page.getByRole('alertdialog', { name: 'Move 2 notes and 1 folder to Trash?' });
  await question.getByRole('button', { name: 'Move to Trash' }).click();
  await expect.poll(() => list('.')).toEqual(['Archive', `${last}.md`].sort());
  await expect(page.getByText('2 notes and 1 folder deleted.')).toBeVisible();
  for (const name of [first, middle]) await expect(page.getByRole('tab', { name })).toHaveCount(0);
});

test('a note selected with its folder is dragged as part of it', async ({ hackdesk }) => {
  const { page, vault } = await hackdesk({ vault: { 'Archive/list.txt': '', 'Trip/Plan.md': '# Plan\n', 'Trip/Map.md': '# Map\n' } });
  await row(page, 'Plan').click();
  await expect(page.getByRole('tab', { name: 'Plan', selected: true })).toBeVisible();
  await row(page, 'Trip').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'Plan').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Move 1 Item to…' })).toBeVisible();
  await page.keyboard.press('Escape');
  await dragOnto(page, 'Plan', 'Archive');
  await page.mouse.up();
  await expect.poll(async () => (await readdir(join(vault, 'Archive', 'Trip')).catch(() => [])).sort()).toEqual(['Map.md', 'Plan.md']);
});

test('HackMD notes selected with the keyboard are moved and deleted together, and come back', async ({ hackdesk }) => {
  const { page, hackmdRequests } = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: ['One', 'Two', 'Three'].map((title) => ({ id: title.toLowerCase(), title, content: `# ${title}\n`, tags: [] })),
    hackmdFolders: [{ id: 'projects', name: 'Projects', parentId: null }],
  });
  const changes = async () => (await hackmdRequests()).filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`).sort();
  await row(page, 'One').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await expect.poll(async () => (await selected(page)).sort()).toEqual(['One', 'Projects', 'Three', 'Two']);
  await row(page, 'Projects').click({ modifiers: ['ControlOrMeta'] });

  await dragOnto(page, 'Two', 'Projects');
  await page.mouse.up();
  for (const name of ['One', 'Two', 'Three']) await expect(row(page, name)).toHaveAttribute('aria-level', '3');
  await expect.poll(changes).toEqual(['PATCH /v1/notes/one', 'PATCH /v1/notes/three', 'PATCH /v1/notes/two']);

  await expect.poll(() => selected(page)).toEqual(['One']);
  for (const name of ['Two', 'Three']) await row(page, name).click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('ControlOrMeta+Backspace');
  await page.getByRole('alertdialog', { name: 'Delete 3 notes?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(row(page, 'Two')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Restored 3 notes.')).toBeVisible();
  for (const name of ['One', 'Two', 'Three']) await expect(row(page, name)).toBeVisible();
});
