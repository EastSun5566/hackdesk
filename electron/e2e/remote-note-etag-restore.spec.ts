import { expect, test } from './fixtures/hackdesk';

test('checks HackMD with the ETag before each save', async ({ hackdesk }) => {
  const { page, hackmdRequests } = await hackdesk({ settings: { hackmdApiToken: 'fake-hackmd-token' }, fakeHackmd: true });
  const editor = page.locator('.cm-content');
  await page.getByRole('treeitem', { name: 'Alpha', exact: true }).dblclick();
  await expect(editor).toContainText('Alpha body');
  const requests = async () => (await hackmdRequests()).filter(({ path }) => path === '/v1/notes/note-alpha');
  const writes = async () => (await requests()).filter(({ method }) => method === 'PATCH').length;

  await editor.fill('First edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(writes).toBe(1);
  await expect(page.getByRole('tab', { name: /^Alpha\b/ }).locator('[data-sync-state="saved"]')).toBeVisible();
  await editor.fill('Second edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(writes).toBe(2);

  // The second save sends the ETag the note got with the first one.
  const all = await requests();
  const checks = all.flatMap(({ method }, index) => (method === 'PATCH' ? [all[index - 1]] : []));
  expect(checks.map(({ method, ifNoneMatch }) => [method, ifNoneMatch])).toEqual([
    ['GET', 'W/"note-alpha-1"'], ['GET', 'W/"note-alpha-2"'],
  ]);
});

test('restores a deleted personal note from the toast', async ({ hackdesk }) => {
  const { page, hackmdRequests } = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'remote-note', title: 'Remote', content: 'Saved remote body' }],
  });
  const noteRow = page.getByRole('treeitem', { name: 'Remote', exact: true });
  await noteRow.dblclick();
  await expect(page.locator('.cm-content')).toContainText('Saved remote body');

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Delete/ }).click();
  const deleteDialog = page.getByRole('alertdialog', { name: 'Delete Note' });
  await expect(deleteDialog).toContainText('Moves the note to HackMD trash. You can undo this right after deleting.');
  await deleteDialog.getByRole('button', { name: 'Delete' }).click();
  await expect(noteRow).toHaveCount(0);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Restored “Remote”.')).toBeVisible();
  await expect(noteRow).toBeVisible();
  expect((await hackmdRequests()).filter(({ path }) => /^\/v1\/trash\/.+restore$/.test(path))).toHaveLength(1);
});
