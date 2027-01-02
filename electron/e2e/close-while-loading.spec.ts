import type { Page } from '@playwright/test';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, test, type HackDesk } from './fixtures/hackdesk';
import { readUnsavedTexts, unsavedNotesFolder } from './fixtures/unsaved-notes';

const options = { vault: { 'Alpha.md': '# Alpha\n\nAlpha body' }, entry: join(import.meta.dirname, 'fixtures/held-workbench.cjs') };
const unsaved = '# Alpha\n\nAlpha body unsaved';

// Well before HackDesk would say that the window doesn't respond.
const SOON = { timeout: 10_000 };

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');

const typeUnsaved = async ({ page }: HackDesk) => {
  await page.getByRole('treeitem', { name: 'Alpha', exact: true }).dblclick();
  await expect(editor(page)).toContainText('Alpha body');
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(' unsaved');
};

/** See `held-workbench.cjs`. */
type Held = { holdWorkbench: boolean; heldWorkbenches: number };
const hold = ({ app }: HackDesk, isHeld: boolean) => app.evaluate((_electron, held) => { (globalThis as unknown as Held).holdWorkbench = held; }, isHeld);
const waitUntilHeld = ({ app }: HackDesk) => (
  expect.poll(() => app.evaluate(() => (globalThis as unknown as Held).heldWorkbenches)).toBeGreaterThan(0)
);

const quit = ({ app }: HackDesk) => app.evaluate(({ app: electronApp }) => { electronApp.quit(); });
const closeWindow = ({ app }: HackDesk) => app.evaluate(({ BrowserWindow }) => new Promise<void>((resolve) => {
  const [window] = BrowserWindow.getAllWindows();
  window.once('close', () => resolve());
  window.close();
}));

for (const [name, ask] of [['quitting', quit], ['closing the window', closeWindow]] as const) {
  test(`${name} while the workbench loads is answered once it is there, and keeps unsaved text`, async ({ hackdesk }) => {
    const first = await hackdesk(options);
    await typeUnsaved(first);
    await expect.poll(() => readUnsavedTexts(first.home)).toEqual([unsaved]);

    const loading = await first.restart(['--hold-workbench']);
    await waitUntilHeld(loading);
    await ask(loading);
    expect(loading.page.isClosed()).toBe(false);
    // The tabs may be back by the time it answers. Then it asks first, as it always does.
    void loading.page.getByRole('alertdialog', { name: 'Close HackDesk with unsaved changes?' })
      .getByRole('button', { name: 'Close', exact: true }).click().catch(() => undefined);
    await hold(loading, false);
    await expect.poll(() => loading.page.isClosed(), SOON).toBe(true);

    const { page, home } = await loading.crash();
    await expect(editor(page)).toContainText('Alpha body unsaved');
    expect(await readUnsavedTexts(home)).toEqual([unsaved]);
  });
}

test('quitting while the workbench loads asks first when unsaved text is not on disk', async ({ hackdesk }) => {
  const desk = await hackdesk(options);
  const { page, home } = desk;
  // A file where the folder belongs, so nothing can be written there.
  await rm(unsavedNotesFolder(home), { recursive: true, force: true });
  await writeFile(unsavedNotesFolder(home), '');
  await typeUnsaved(desk);
  await expect(page.getByRole('alert').filter({ hasText: 'Workspace backup failed' })).toBeVisible();

  await hold(desk, true);
  await page.reload();
  await waitUntilHeld(desk);
  await quit(desk);
  await hold(desk, false);
  const question = page.getByRole('alertdialog', { name: 'Workspace backup failed. Close anyway?' });
  await expect(question).toBeVisible(SOON);
  await question.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(editor(page)).toContainText('Alpha body unsaved');
});
