import type { Page } from '@playwright/test';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, test } from './fixtures/hackdesk';

const COPY = 1;

/** Holds files from the disk over a row, as the system does for a drag from another app. `drop` lets go of them there. */
async function dragFiles(page: Page, files: string[], rowId: string) {
  const session = await page.context().newCDPSession(page);
  const box = (await page.locator(`[data-folder-tree-row-id="${rowId}"]`).boundingBox())!;
  const send = (type: 'dragEnter' | 'dragOver' | 'drop') => session.send('Input.dispatchDragEvent', {
    type, x: box.x + 60, y: box.y + box.height / 2, data: { items: [], files, dragOperationsMask: COPY },
  });
  await send('dragEnter');
  await send('dragOver');
  return { drop: () => send('drop') };
}

const getRowId = async (page: Page, name: string) => (await page.locator('[data-folder-tree-row-id]')
  .filter({ has: page.getByRole('treeitem', { name, exact: true }) }).last().getAttribute('data-folder-tree-row-id'))!;

test('files and folders from another app are copied into the folder they are dropped on', async ({ hackdesk }) => {
  const { page, vault, home } = await hackdesk({
    vault: { 'Top.md': '# Top\n', 'Projects/One.md': '# One\n' },
  });
  const outside = join(home, 'Outside');
  await mkdir(join(outside, 'Trip'), { recursive: true });
  await writeFile(join(outside, 'Agenda.md'), '# Another heading\n');
  await writeFile(join(outside, 'photo.pdf'), 'pdf');
  await writeFile(join(outside, 'Trip', 'Plan.md'), '![map](map.png)\n');
  await writeFile(join(outside, 'Trip', 'map.png'), 'png');
  const list = async (folder: string) => (await readdir(join(vault, folder))).filter((name) => !name.startsWith('.')).sort();

  // Held over a closed folder, the folder lights up as where the file goes, and opens.
  await page.getByRole('button', { name: 'Collapse Projects', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: 'One', exact: true })).toHaveCount(0);
  const agenda = await dragFiles(page, [join(outside, 'Agenda.md')], await getRowId(page, 'Projects'));
  await expect(page.getByTestId('file-drop-highlight')).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'One', exact: true })).toBeVisible();
  await agenda.drop();
  await expect(page.getByTestId('file-drop-highlight')).toHaveCount(0);
  // The copy keeps the file's name, and opens. The original stays.
  await expect(page.getByRole('tab', { name: /Agenda/ })).toBeVisible();
  expect(await list('Projects')).toEqual(['Agenda.md', 'One.md']);
  expect(await readFile(join(outside, 'Agenda.md'), 'utf8')).toBe('# Another heading\n');

  // A note's row stands for its folder. A folder comes with its images.
  await (await dragFiles(page, [join(outside, 'Trip'), join(outside, 'photo.pdf')], await getRowId(page, 'One'))).drop();
  await expect.poll(() => list('Projects')).toEqual(['Agenda.md', 'One.md', 'Trip']);
  await expect(page.getByText('Only folders and Markdown files can be added.')).toBeVisible();
  await expect.poll(() => list('Projects/Trip')).toEqual(['Plan.md', 'map.png']);

  // At the top level a folder can also be opened where it is.
  await (await dragFiles(page, [join(outside, 'Trip')], 'workspace:root')).drop();
  const question = page.getByRole('alertdialog', { name: 'Copy “Trip” into this vault?' });
  await question.getByRole('button', { name: 'Copy Folder', exact: true }).click();
  await expect.poll(() => list('.')).toEqual(['Projects', 'Top.md', 'Trip']);

  await (await dragFiles(page, [join(outside, 'Trip')], 'workspace:root')).drop();
  await question.getByRole('button', { name: 'Open Folder', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Use “Trip” as a vault folder?' }).getByRole('button', { name: 'Use Folder' }).click();
  await expect(page.getByRole('button', { name: /^Switch workspace, current: Trip/ })).toBeVisible();
  expect(await list('.')).toEqual(['Projects', 'Top.md', 'Trip']);
});

test('Markdown files dropped on a HackMD workspace become notes, and folders are refused', async ({ hackdesk }) => {
  const { page, home, hackmdRequests } = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'one', title: 'One', content: '# One\n', folderId: 'projects' }],
    hackmdFolders: [{ id: 'projects', name: 'Projects', parentId: null }],
  });
  const outside = join(home, 'Outside');
  await mkdir(join(outside, 'Trip'), { recursive: true });
  await writeFile(join(outside, 'agenda.md'), '# Agenda\n');
  await expect(page.locator('[data-folder-tree-row-id="folder:projects"]')).toBeVisible();
  const created = async () => (await hackmdRequests()).filter(({ method }) => method === 'POST').map(({ path, body }) => ({ path, body }));

  await (await dragFiles(page, [join(outside, 'Trip')], 'folder:projects')).drop();
  await expect(page.getByText('Folders can’t be added to HackMD. Drop Markdown files instead.')).toBeVisible();
  expect(await created()).toEqual([]);

  await (await dragFiles(page, [join(outside, 'agenda.md')], 'folder:projects')).drop();
  await expect(page.getByRole('tab', { name: /Agenda/ })).toBeVisible();
  expect(await created()).toEqual([{
    path: expect.stringMatching(/\/notes$/),
    body: expect.objectContaining({ title: 'Agenda', content: '# Agenda\n', parentFolderId: 'projects' }),
  }]);
});
