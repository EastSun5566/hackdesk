import { expect, primary, test, type HackDesk, type LaunchOptions } from './fixtures/hackdesk';

const launchWithTrash = (hackdesk: (options: LaunchOptions) => Promise<HackDesk>) => hackdesk({
  settings: { hackmdApiToken: 'fake-hackmd-token' },
  fakeHackmd: true,
  hackmdNotes: [{ id: 'kept', title: 'Kept', content: 'Kept body' }],
  hackmdState: {
    trash: [
      { id: 'roadmap', title: 'Roadmap', content: 'Roadmap body', deletedAt: Date.UTC(2026, 9, 15, 12) },
      { id: 'meeting', title: 'Meeting', content: 'Meeting body', deletedAt: Date.UTC(2026, 9, 12, 12), permanentDeletedAt: Date.UTC(2026, 10, 11, 12) },
    ],
  },
});

const restores = async ({ hackmdRequests }: HackDesk) => (await hackmdRequests()).filter(({ path }) => path === '/v1/trash/batch-restore').map(({ body }) => body);

test('restores one note from the trash and opens it', async ({ hackdesk }) => {
  const desk = await launchWithTrash(hackdesk);
  const { page } = desk;
  await expect(page.getByRole('treeitem', { name: 'Kept', exact: true })).toBeVisible();
  await page.getByTestId('sidebar-trash-row').getByRole('button', { name: 'My Trash' }).click();

  const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
  const rows = sidebar.getByRole('list', { name: 'Deleted notes' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(sidebar.getByRole('button', { name: 'Back to notes' })).toBeVisible();
  await expect(sidebar.getByText('Trash', { exact: true })).toBeVisible();
  // Resting on a row shows the same hover card as a tree note: full title and dates.
  await rows.filter({ hasText: 'Meeting' }).hover();
  await expect(page.getByText(/^Kept until /)).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('trash.png') });
  await page.mouse.move(0, 0);

  await sidebar.getByRole('button', { name: 'Restore Roadmap' }).click();
  await expect(rows).toHaveCount(1);
  // One row fits: nothing between the list and the sidebar scroller shows a scrollbar.
  const overflows = await sidebar.getByRole('list', { name: 'Deleted notes' }).evaluate((list) => {
    const scroller = list.closest('.scroll-edges-source')!;
    const overflowing: string[] = [];
    for (let element: Element | null = list; element; element = element === scroller ? null : element.parentElement) {
      const scrolls = ['auto', 'scroll'].includes(getComputedStyle(element).overflowY);
      if (scrolls && element.scrollHeight > element.clientHeight) overflowing.push(element.tagName);
    }
    return overflowing;
  });
  expect(overflows).toEqual([]);
  await expect(page.getByText('Restored “Roadmap”.')).toBeVisible();

  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(sidebar.getByRole('list', { name: 'Deleted notes' })).toHaveCount(0);
  await expect(page.locator('.cm-content')).toContainText('Roadmap body');
  await expect(page.getByRole('treeitem', { name: 'Roadmap', exact: true })).toBeVisible();
  expect(await restores(desk)).toEqual([{ noteIds: ['roadmap'] }]);
});

test('keeps notes HackMD could not restore in a batch', async ({ hackdesk }) => {
  const desk = await launchWithTrash(hackdesk);
  const { page } = desk;
  await desk.setHackmdFaults({ failRestore: ['meeting'] });
  await expect(page.getByRole('treeitem', { name: 'Kept', exact: true })).toBeVisible();
  await page.getByTestId('sidebar-trash-row').getByRole('button', { name: 'My Trash' }).click();

  const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
  const rows = sidebar.getByRole('list', { name: 'Deleted notes' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await rows.nth(0).getByRole('button', { name: 'Roadmap', exact: true }).click({ modifiers: [primary] });
  await rows.nth(1).getByRole('button', { name: 'Meeting', exact: true }).click({ modifiers: [primary] });
  await sidebar.getByRole('button', { name: 'Restore', exact: true }).click();

  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Meeting');
  await expect(rows.first()).toContainText('Already removed or restored.');
  await expect(page.getByText('Restored 1 of 2 notes.')).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Restore Meeting' })).toBeEnabled();
  expect(await restores(desk)).toEqual([{ noteIds: ['roadmap', 'meeting'] }]);
});
