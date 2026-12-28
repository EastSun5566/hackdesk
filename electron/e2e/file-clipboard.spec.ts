import type { ElectronApplication, Page } from '@playwright/test';
import { mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test } from './fixtures/hackdesk';

const row = (page: Page, name: string) => page.getByRole('tree').getByRole('treeitem', { name, exact: true });

/** The files that Finder, File Explorer and other apps would paste. */
async function readCopiedFiles(app: ElectronApplication) {
  const list = await app.evaluate(async ({ clipboard }) => {
    const [item] = await clipboard.read();
    return item?.types.includes('text/uri-list') ? await (await item.getType('text/uri-list') as Blob).text() : '';
  });
  return Promise.all(list.split(/\r?\n/).filter(Boolean).map((url) => realpath(fileURLToPath(url))));
}

/** Copies files as another app does. */
const copyElsewhere = (app: ElectronApplication, paths: string[]) => app.evaluate(({ clipboard, ClipboardItem }, urls) => (
  clipboard.write([new ClipboardItem({ 'text/uri-list': urls.join('\r\n') })])
), paths.map((path) => pathToFileURL(path).href));

test('notes and folders of a Local Vault are copied and pasted as files', async ({ hackdesk }) => {
  const { app, page, vault, home } = await hackdesk({ vault: { 'Top.md': '# Top\n', 'Projects/One.md': '# One\n', 'Trip/Plan.md': '# Plan\n' } });
  const list = async (folder: string) => (await readdir(join(vault, folder))).filter((name) => !name.startsWith('.')).sort();
  const root = await realpath(vault);
  const content = page.locator('.cm-content');
  await row(page, 'Top').click();
  await expect(content).toContainText('Top');

  // The focused row is what is copied and pasted on, even while text is selected in the editor.
  await content.click();
  await page.keyboard.press('ControlOrMeta+a');
  await row(page, 'Top').focus();
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => readCopiedFiles(app)).toEqual([join(root, 'Top.md')]);
  await row(page, 'Projects').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => list('Projects')).toEqual(['One.md', 'Top.md']);
  await expect(page.getByRole('tab', { name: /Top/ })).toHaveCount(2);

  // Pasting a folder right after copying it makes a copy beside it.
  await row(page, 'Trip').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy Folder' }).click();
  await expect.poll(() => readCopiedFiles(app)).toEqual([join(root, 'Trip')]);
  await expect(row(page, 'Trip')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => list('.')).toEqual(['Projects', 'Top.md', 'Trip', 'Trip 2']);
  await expect.poll(() => list('Trip 2')).toEqual(['Plan.md']);

  // Files from another app go to the top level after a click below the rows.
  await mkdir(join(home, 'Outside', 'Album'), { recursive: true });
  await writeFile(join(home, 'Outside', 'Agenda.md'), '# Agenda\n');
  await copyElsewhere(app, [join(home, 'Outside', 'Agenda.md'), join(home, 'Outside', 'Album')]);
  await page.getByTestId('tree-top-level').click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => list('.')).toEqual(['Agenda.md', 'Album', 'Projects', 'Top.md', 'Trip', 'Trip 2']);

  // Copied text still goes where the text cursor is, and nowhere from a row.
  await app.evaluate(({ clipboard }) => clipboard.writeText('pasted text'));
  await row(page, 'Projects').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(content).not.toContainText('pasted text');
  await content.click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(content).toContainText('pasted text');
});

test('a Markdown file copied in another app is pasted into a HackMD folder', async ({ hackdesk }) => {
  const { app, page, home, hackmdRequests } = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'one', title: 'One', content: '# One\n', folderId: 'projects' }],
    hackmdFolders: [{ id: 'projects', name: 'Projects', parentId: null }],
  });
  await writeFile(join(home, 'agenda.md'), '# Agenda\n');
  await copyElsewhere(app, [join(home, 'agenda.md')]);
  await row(page, 'Projects').focus();
  // A HackMD note or folder is no file: there is nothing to copy, so what was copied before stays.
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByRole('tab', { name: /Agenda/ })).toBeVisible();
  expect((await hackmdRequests()).filter(({ method }) => method === 'POST').map(({ body }) => body)).toEqual([
    expect.objectContaining({ title: 'Agenda', content: '# Agenda\n', parentFolderId: 'projects' }),
  ]);
});
