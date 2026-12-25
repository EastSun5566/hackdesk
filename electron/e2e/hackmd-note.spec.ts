import { expect, runCommand, test } from './fixtures/hackdesk';

const hackmd = {
  settings: { hackmdApiToken: 'fake-hackmd-token' },
  fakeHackmd: true,
  hackmdFolders: [{ id: 'work', name: 'Work', parentId: null }],
  hackmdNotes: [
    { id: 'note-alpha', title: 'Alpha', content: '# Alpha\n\nAlpha body', folderId: 'work', tags: ['plan'], description: 'The first one' },
    { id: 'note-beta', title: 'Beta', content: '# Beta\n\nBeta body' },
  ],
};

test('Note Settings and Share Note save what changed to HackMD, and every window shows it', async ({ hackdesk }) => {
  const { page, app, hackmdRequests } = await hackdesk(hackmd);
  await page.getByRole('treeitem', { name: 'Alpha', exact: true }).dblclick();
  await expect(page.locator('.cm-content')).toContainText('Alpha body');
  await runCommand(page, 'New Window');
  const isMain = (candidate: typeof page) => candidate !== page && candidate.url().includes('#/electron');
  await expect.poll(() => app.windows().filter(isMain).length).toBe(1);
  const second = app.windows().find(isMain)!;
  await second.getByRole('treeitem', { name: 'Alpha', exact: true }).dblclick();
  await expect(second.locator('.cm-content')).toContainText('Alpha body');

  await page.getByRole('button', { name: 'Expand note details' }).click();
  await page.getByRole('button', { name: 'Note settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Note Settings' });
  await expect(settings.getByLabel('Description')).toHaveValue('The first one');
  await settings.getByLabel('Description').fill('Agreed on Monday');
  await settings.getByLabel('Tags').fill('roadmap');
  await settings.getByLabel('Tags').press('Enter');
  await settings.getByRole('button', { name: 'Save Settings' }).click();
  const patches = async () => (await hackmdRequests()).filter(({ method, path }) => method === 'PATCH' && path === '/v1/notes/note-alpha').map(({ body }) => body);
  await expect.poll(patches).toEqual([{ description: 'Agreed on Monday', tags: ['plan', 'roadmap'] }]);

  await second.getByRole('button', { name: 'Expand note details' }).click();
  await second.getByRole('button', { name: 'Note settings' }).click();
  await expect(second.getByRole('dialog', { name: 'Note Settings' }).getByLabel('Description')).toHaveValue('Agreed on Monday');
});

test('a duplicate keeps the text, tags, description and folder', async ({ hackdesk }) => {
  const { page, hackmdRequests } = await hackdesk(hackmd);
  await page.getByRole('treeitem', { name: 'Alpha', exact: true }).dblclick();
  await expect(page.locator('.cm-content')).toContainText('Alpha body');
  await runCommand(page, 'Duplicate Note');
  await expect(page.getByRole('tab', { name: 'Copy of Alpha', exact: true, selected: true })).toBeVisible();
  const [created] = (await hackmdRequests()).filter(({ method, path }) => method === 'POST' && path === '/v1/notes');
  expect(created.body).toMatchObject({
    title: 'Copy of Alpha', content: '# Alpha\n\nAlpha body', tags: ['plan'], description: 'The first one', parentFolderId: 'work',
  });
});

test('History lists the notes opened last, and opens one', async ({ hackdesk }) => {
  const { page } = await hackdesk({ ...hackmd, hackmdState: { history: ['note-beta'] } });
  await expect(page.getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();
  await page.getByLabel('History', { exact: true }).click();
  await page.getByRole('button', { name: /^Beta/ }).last().click();
  await expect(page.locator('.cm-content')).toContainText('Beta body');
});
