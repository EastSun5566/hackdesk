import type { Page } from '@playwright/test';
import { readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, test } from './fixtures/hackdesk';

const row = (page: Page, name: string) => page.getByRole('tree').getByRole('treeitem', { name, exact: true });

async function drag(page: Page, name: string, target: string) {
  const from = (await row(page, name).boundingBox())!;
  const to = (await row(page, target).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 48, from.y + from.height / 2, { steps: 2 });
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}

test('undo in the note tree takes moves back, and makes them again', async ({ hackdesk }) => {
  const { page, vault } = await hackdesk({
    vault: { 'Archive/Plan.md': '# Old plan\n', 'Trip/Map.md': '# Map\n', 'Plan.md': '# New plan\n', 'Beta.md': '# Beta\n' },
  });
  const root = await realpath(vault);
  const list = async (folder = '') => (await readdir(join(root, folder))).filter((name) => !name.startsWith('.')).sort();
  const top = ['Archive', 'Beta.md', 'Plan.md', 'Trip'];
  await expect(row(page, 'Beta')).toBeVisible();

  // One note, right after it is dropped.
  await drag(page, 'Beta', 'Archive');
  await expect.poll(() => list('Archive')).toEqual(['Beta.md', 'Plan.md']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => list()).toEqual(top);

  // Several, with a folder and a note whose name is taken there.
  await row(page, 'Plan').last().click();
  await expect(page.getByRole('tab', { name: 'Plan', selected: true })).toBeVisible();
  await row(page, 'Trip').click({ modifiers: ['ControlOrMeta'] });
  await drag(page, 'Trip', 'Archive');
  await expect.poll(() => list('Archive')).toEqual(['Plan 2.md', 'Plan.md', 'Trip']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => list()).toEqual(top);
  expect(await list('Archive')).toEqual(['Plan.md']);
  expect(await list('Trip')).toEqual(['Map.md']);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => list('Archive')).toEqual(['Plan 2.md', 'Plan.md', 'Trip']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => list()).toEqual(top);

  // In the editor the keys are for the text.
  await drag(page, 'Beta', 'Archive');
  await expect.poll(() => list('Archive')).toEqual(['Beta.md', 'Plan.md']);
  const editor = page.locator('.cm-content').first();
  await editor.click();
  await page.keyboard.type('Typed ');
  await expect(editor).toContainText('Typed');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('Typed');
  expect(await list('Archive')).toEqual(['Beta.md', 'Plan.md']);
});
