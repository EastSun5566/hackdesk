import { changeOnHackmd, expect, test } from './fixtures/hackdesk';

test('does not save over a note changed on HackMD and keeps the draft recoverable', async ({ hackdesk }) => {
  const desk = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'remote-note', title: 'Remote', content: 'Saved remote body' }],
  });
  const { page } = desk;
  const editor = page.locator('.cm-content');
  await page.getByRole('treeitem', { name: 'Remote', exact: true }).dblclick();
  await expect(editor).toContainText('Saved remote body');
  await editor.fill('My local edit');
  await changeOnHackmd(desk, 'remote-note', 'Changed on HackMD');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByText('This note changed on HackMD. Your draft is still open.')).toBeVisible();
  await expect(editor).toContainText('My local edit');

  await changeOnHackmd(desk, 'remote-note', 'Changed again before comparison');
  await page.getByRole('button', { name: 'Compare with HackMD' }).click();
  const comparison = page.getByRole('dialog', { name: 'Compare with HackMD' })
    .getByRole('region', { name: /On (?:disk|HackMD) compared with Your draft/ });
  await expect(comparison).toContainText('My local edit');
  await expect(comparison).toContainText('Changed again before comparison');
  await page.keyboard.press('Escape');

  // The draft can be kept as a new note, leaving the original untouched.
  await page.getByRole('button', { name: 'Open as new draft' }).click();
  await expect(editor).toContainText('My local edit');
  await expect(page.getByText('This note changed on HackMD. Your draft is still open.')).toHaveCount(0);
  // Both tabs are titled Remote; return to the original one.
  await page.getByRole('tab', { name: /^Remote(?:, .+)?$/, selected: false }).click();

  await page.getByRole('button', { name: 'Reload from HackMD' }).click();
  await expect(editor).toContainText('Changed again before comparison');
  await expect(page.getByText('This note changed on HackMD. Your draft is still open.')).toHaveCount(0);
  const written = (await desk.hackmdRequests()).filter(({ method }) => method === 'PATCH').map(({ body }) => (body as { content: string }).content);
  expect(written).toEqual(['Changed on HackMD', 'Changed again before comparison']);
});
