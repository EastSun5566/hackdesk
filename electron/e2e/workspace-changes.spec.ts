import type { ElectronApplication, Page } from '@playwright/test';

import { expect, runCommand, test, type HackDesk } from './fixtures/hackdesk';

const hackmd = {
  settings: { hackmdApiToken: 'fake-hackmd-token' },
  fakeHackmd: true,
  hackmdFolders: [{ id: 'work', name: 'Work', parentId: null }, { id: 'home', name: 'Home', parentId: null }],
  hackmdNotes: [
    { id: 'note-alpha', title: 'Alpha', content: '# Alpha\n\nAlpha body', folderId: 'work' },
    { id: 'note-beta', title: 'Beta', content: '# Beta\n\nBeta body' },
  ],
};

const mainWindows = (app: ElectronApplication) => app.windows().filter((page) => page.url().includes('#/electron'));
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

/** Drags a folder onto another one, which puts it inside and saves its place there. */
async function dragInto(page: Page, name: string, folder: string) {
  const [from, to] = [await row(page, name).boundingBox(), await row(page, folder).boundingBox()];
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 12 });
  await expect(page.locator('[data-drop-placement=inside]')).toHaveCount(1);
  await page.mouse.up();
}

async function remove(page: Page, name: string) {
  await choose(page, name, 'Delete');
  await page.getByRole('alertdialog').getByRole('button', { name: /^Delete/ }).click();
}

/** Asks HackMD itself, as another app would. */
const folderOrder = (app: ElectronApplication, method: string, body?: object) => app.evaluate(async (_electron, init) => {
  const response = await fetch('https://api.hackmd.io/v1/folders/folder-order', init);
  return response.status === 200 ? response.json() : null;
}, { method, body: JSON.stringify(body), headers: { Authorization: `Bearer ${hackmd.settings.hackmdApiToken}` } });

async function start(hackdesk: (options: typeof hackmd) => Promise<HackDesk>, hackmdFolders = hackmd.hackmdFolders) {
  const desk = await hackdesk({ ...hackmd, hackmdFolders });
  await expect(row(desk.page, 'Beta')).toBeVisible();
  await expect(row(desk.page, 'Work')).toBeVisible();
  return desk;
}

test('a window reads each list once, and shows folders in the order they have on HackMD', async ({ hackdesk }) => {
  const music = { id: 'music', name: 'Music', parentId: null };
  const desk = await start(hackdesk, [...hackmd.hackmdFolders, music]);
  await expect.poll(() => tree(desk.page)).toEqual(['2 Home', '2 Music', '2 Work', '3 Alpha', '2 Untagged group', '3 Beta']);
  await folderOrder(desk.app, 'PUT', { order: { root: ['work', 'music'] } });
  const before = (await desk.hackmdRequests()).length;
  const { page } = await desk.restart();
  await expect.poll(() => tree(page)).toEqual(['2 Work', '3 Alpha', '2 Music', '2 Home', '2 Untagged group', '3 Beta']);
  // Nothing tells that no more requests are coming.
  await new Promise((resolve) => setTimeout(resolve, 500));
  const read = (await desk.hackmdRequests()).slice(before).map(({ method, path }) => `${method} ${path.replace('/v1', '')}`);
  expect(read.filter((request) => /notes$|folders/.test(request)).sort()).toEqual(['GET /folders', 'GET /folders/folder-order', 'GET /notes']);
});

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

  await check(() => moveInto(page, 'Beta', 'Home'), ['GET /notes/note-beta', 'PATCH /notes/note-beta'], ['2 Home', '3 Beta', '2 Work', '3 Alpha']);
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
  // The picker says nothing of where among the others.
  await check(() => moveInto(page, 'Inner', 'House'), [...folders, 'PATCH /folders/folder-1'], ['2 House', '3 Inner', '3 Beta', '2 Work', '3 Alpha']);
  await check(() => dragInto(page, 'Inner', 'Work'), [...folders, 'PATCH /folders/folder-1', 'PUT /folders/folder-order'],
    ['2 House', '3 Beta', '2 Work', '3 Inner', '3 Alpha']);
  await check(() => remove(page, 'Inner'), ['DELETE /folders/folder-1', ...folders, notes], ['2 House', '3 Beta', '2 Work', '3 Alpha']);
});

test('every window shows what one of them changed', async ({ hackdesk }) => {
  const { app, page } = await start(hackdesk);
  await runCommand(page, 'New Window');
  await expect.poll(() => mainWindows(app).length).toBe(2);
  const second = mainWindows(app).find((candidate) => candidate !== page)!;
  await second.emulateMedia({ reducedMotion: 'reduce' });
  const both = async (rows: string[]) => {
    for (const window of [page, second]) {
      await expect(async () => {
        // Each window opens and closes folders for itself.
        const closed = window.getByRole('treeitem', { expanded: false });
        if (await closed.count() > 0) await closed.first().click();
        expect(await tree(window)).toEqual(rows);
      }).toPass({ timeout: 5000 });
    }
  };
  await both(['2 Home', '2 Work', '3 Alpha', '2 Untagged group', '3 Beta']);

  await moveInto(second, 'Beta', 'Home');
  await both(['2 Home', '3 Beta', '2 Work', '3 Alpha']);
  await choose(page, 'Beta', 'Rename');
  await page.getByRole('textbox', { name: 'Rename note' }).fill('Bravo');
  await page.keyboard.press('Enter');
  await both(['2 Home', '3 Bravo', '2 Work', '3 Alpha']);
  await choose(second, 'Bravo', 'Duplicate');
  await both(['2 Home', '3 Bravo', '3 Copy of Bravo', '2 Work', '3 Alpha']);
  await remove(page, 'Copy of Bravo');
  await both(['2 Home', '3 Bravo', '2 Work', '3 Alpha']);
  // HackMD keeps the notes of a deleted folder.
  await remove(second, 'Work');
  await both(['2 Home', '3 Bravo', '2 Untagged group', '3 Alpha']);
});

test('a folder that HackMD moved shows where it is, even if its place was not saved', async ({ hackdesk }) => {
  const desk = await start(hackdesk);
  await desk.setHackmdFaults({ failFolderOrder: true });
  await dragInto(desk.page, 'Home', 'Work');
  await expect.poll(async () => (await desk.hackmdResponses()).some(({ method, status }) => method === 'PUT' && status === 500)).toBe(true);
  await expect.poll(() => tree(desk.page)).toEqual(['2 Work', '3 Home', '3 Alpha', '2 Untagged group', '3 Beta']);
});

test('a moved folder leaves the others in the order they have on HackMD by then', async ({ hackdesk }) => {
  const music = { id: 'music', name: 'Music', parentId: null };
  const { app, page } = await start(hackdesk, [...hackmd.hackmdFolders, music]);
  await expect.poll(() => tree(page)).toEqual(['2 Home', '2 Music', '2 Work', '3 Alpha', '2 Untagged group', '3 Beta']);
  // As from hackmd.io: this window doesn't hear of it.
  await folderOrder(app, 'PUT', { order: { root: ['music', 'work', 'home'] } });
  await dragInto(page, 'Home', 'Work');
  await expect.poll(() => folderOrder(app, 'GET')).toEqual({ root: ['music', 'work'], work: ['home'] });
  await expect.poll(() => tree(page)).toEqual(['2 Music', '2 Work', '3 Home', '3 Alpha', '2 Untagged group', '3 Beta']);
});

test('folders moved one after the other stay where they were put', async ({ hackdesk }) => {
  const desk = await start(hackdesk, [...hackmd.hackmdFolders, { id: 'music', name: 'Music', parentId: null }]);
  const { page } = desk;
  await page.getByRole('tree', { name: 'Folders and notes' }).evaluate((element) => {
    const seen: string[] = (window as unknown as { seen: string[] }).seen = [];
    new MutationObserver(() => {
      const rows = [...element.querySelectorAll('[role=treeitem]')].slice(1).map((item) => `${item.getAttribute('aria-level')} ${item.getAttribute('aria-label')}`).join(', ');
      if (rows !== seen.at(-1)) seen.push(rows);
    }).observe(element, { childList: true, subtree: true, attributes: true });
  });
  // The second move starts before the first one is done, and takes longer.
  await desk.setHackmdFaults({ delayPatchMs: { home: 700, music: 1500 } });
  await dragInto(page, 'Home', 'Work');
  await moveInto(page, 'Music', 'Work');
  // The lists are read again after both.
  const read = async () => (await desk.hackmdResponses()).slice(-2).every(({ method }) => method === 'GET')
    && (await desk.hackmdResponses()).filter(({ method }) => method === 'PATCH').length === 2;
  await expect.poll(read).toBe(true);
  await expect.poll(() => tree(page)).toEqual(['2 Work', '3 Home', '3 Music', '3 Alpha', '2 Untagged group', '3 Beta']);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  for (const name of ['Home', 'Music']) {
    const inside = seen.map((rows) => rows.includes(`3 ${name}`));
    expect(inside.slice(inside.indexOf(true)), seen.join('\n')).not.toContain(false);
  }
});
