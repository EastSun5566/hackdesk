import type { Page } from '@playwright/test';

import { expect, test, type HackDesk } from './fixtures/hackdesk';

const hackmd = {
  settings: { hackmdApiToken: 'fake-hackmd-token' },
  fakeHackmd: true,
  hackmdFolders: [{ id: 'work', name: 'Work', parentId: null }, { id: 'home', name: 'Home', parentId: null }],
  hackmdNotes: [
    { id: 'note-alpha', title: 'Alpha', content: '# Alpha\n\nAlpha body', folderId: 'work' },
    { id: 'note-beta', title: 'Beta', content: '# Beta\n\nBeta body' },
  ],
};

const row = (page: Page, name: string) => page.getByRole('treeitem', { name: new RegExp(`^${name}\\b`) });

/** Each row below `My Notes`, as its level and name. */
const tree = (page: Page) => page.getByRole('tree', { name: 'Folders and notes' }).getByRole('treeitem').evaluateAll((rows) => rows.slice(1)
  .map((item) => `${item.getAttribute('aria-level')} ${item.getAttribute('aria-label')}`));

async function choose(page: Page, name: string, item: string) {
  await row(page, name).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: item }).click();
}

async function moveInto(page: Page, name: string, folder: string) {
  await choose(page, name, 'Move to…');
  await page.getByRole('combobox', { name: 'Search folders' }).fill(folder);
  await page.getByRole('option', { name: new RegExp(`^${folder}\\b`) }).first().click();
}

async function remove(page: Page, name: string) {
  await choose(page, name, 'Delete');
  await page.getByRole('alertdialog').getByRole('button', { name: /^Delete/ }).click();
}

async function start(hackdesk: (options: typeof hackmd) => Promise<HackDesk>) {
  const desk = await hackdesk(hackmd);
  await expect(row(desk.page, 'Beta')).toBeVisible();
  await expect(row(desk.page, 'Work')).toBeVisible();
  return desk;
}

test('a change shows at once, and asks HackMD only for what it changed', async ({ hackdesk }) => {
  const desk = await start(hackdesk);
  const { page } = desk;
  /** `act` leaves the sidebar as `rows`, with these requests and no others. */
  const check = async (act: () => Promise<void>, requests: string[], rows: string[]) => {
    const before = (await desk.hackmdRequests()).length;
    await act();
    await expect.poll(() => tree(page)).toEqual(rows);
    // Nothing tells that no more requests are coming.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const sent = (await desk.hackmdRequests()).slice(before).map(({ method, path }) => `${method} ${path.replace('/v1', '')}`).sort();
    // One read can be asked for twice, as when a note opens while it is read.
    expect([...new Set(sent)]).toEqual(requests);
  };
  const [notes, ...folders] = ['GET /notes', 'GET /folders', 'GET /folders/folder-order'];

  await check(() => moveInto(page, 'Beta', 'Home'), [notes, 'GET /notes/note-beta', 'PATCH /notes/note-beta'], ['2 Home', '3 Beta', '2 Work', '3 Alpha']);
  await check(async () => {
    await choose(page, 'Home', 'Rename');
    await page.getByRole('textbox', { name: 'Rename folder' }).fill('House');
    await page.keyboard.press('Enter');
  }, [...folders, 'PATCH /folders/home'], ['2 House', '3 Beta', '2 Work', '3 Alpha']);
  await check(() => remove(page, 'Beta'), ['DELETE /notes/note-beta', notes, 'GET /notes/note-beta'], ['2 House', '2 Work', '3 Alpha']);
  await check(() => page.getByRole('button', { name: 'Undo' }).click(), [notes, 'PUT /trash/note-beta/restore'], ['2 House', '3 Beta', '2 Work', '3 Alpha']);
  await check(async () => {
    await choose(page, 'Work', 'New Folder Inside');
    await page.getByRole('dialog').getByRole('textbox', { name: /name/i }).first().fill('Inner');
    await page.keyboard.press('Enter');
  }, [...folders, 'POST /folders'], ['2 House', '3 Beta', '2 Work', '3 Inner', '3 Alpha']);
  await check(() => remove(page, 'Inner'), ['DELETE /folders/folder-1', ...folders], ['2 House', '3 Beta', '2 Work', '3 Alpha']);
});
