import type { ElectronApplication } from '@playwright/test';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, runCommand, test } from './fixtures/hackdesk';
import { unsavedNotesFolder } from './fixtures/unsaved-notes';

type Moment = 'created' | 'did-navigate';

/** Quits HackDesk, or closes the window, once the next window gets that far. Its workbench can't answer yet then. */
const whenNextWindowIs = (app: ElectronApplication, moment: Moment, action: 'quit' | 'close') => app.evaluate(({ app: electronApp }, { moment, action }) => {
  electronApp.once('browser-window-created', (_event, window) => {
    const act = () => { if (action === 'quit') electronApp.quit(); else window.close(); };
    if (moment === 'created') setImmediate(act);
    else window.webContents.once(moment, act);
  });
}, { moment, action });

for (const moment of ['created', 'did-navigate'] as const) {
  test(`HackDesk quits while a window loads (${moment})`, async ({ hackdesk }) => {
    const { app, page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    await expect(page.getByRole('treeitem', { name: /^Note\b/ })).toBeVisible();
    const exited = new Promise<number | null>((resolve) => { app.process().once('exit', resolve); });

    await whenNextWindowIs(app, moment, 'quit');
    // The app can be gone before the palette has closed.
    await runCommand(page, 'New Window').catch(() => undefined);

    // Less than the 15 seconds after which HackDesk asks whether to wait for the window.
    expect(await Promise.race([exited, new Promise((resolve) => { setTimeout(resolve, 10_000, 'still running'); })])).toBe(0);
  });

  test(`a window closes while it loads, and no other (${moment})`, async ({ hackdesk }) => {
    const { app, page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    await expect(page.getByRole('treeitem', { name: /^Note\b/ })).toBeVisible();
    const countWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

    await whenNextWindowIs(app, moment, 'close');
    const opened = app.waitForEvent('window');
    await runCommand(page, 'New Window');
    await opened;
    await expect.poll(countWindows, { timeout: 10_000 }).toBe(1);
    await expect(page.getByRole('treeitem', { name: /^Note\b/ })).toBeVisible();
  });
}

for (const moment of ['did-start-navigation', 'did-navigate'] as const) {
  test(`unsaved text is there again after quitting while its window loads (${moment})`, async ({ hackdesk }) => {
    const desk = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    const text = desk.page.locator('.cm-content');
    await desk.page.getByRole('treeitem', { name: /^Note\b/ }).click();
    await text.click();
    await desk.page.keyboard.press(`${primary}+End`);
    await desk.page.keyboard.type('Not saved yet');
    await expect(text).toContainText('Not saved yet');

    const exited = new Promise<number | null>((resolve) => { desk.app.process().once('exit', resolve); });
    await desk.app.evaluate(({ app, BrowserWindow }, moment) => {
      const { webContents } = BrowserWindow.getAllWindows()[0];
      webContents.once(moment as 'did-navigate', () => app.quit());
      setImmediate(() => webContents.reload());
    }, moment);
    expect(await exited).toBe(0);

    // It has ended, so this only starts it again.
    const { page } = await desk.crash();
    await expect(page.locator('.cm-content')).toContainText('Not saved yet');
    expect(await readFile(join(desk.vault, 'Note.md'), 'utf8')).toBe('# Note\n');
  });
}

test('HackDesk asks before it quits while its window loads when unsaved text is not on disk', async ({ hackdesk }) => {
  const { app, page, home } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
  const text = page.locator('.cm-content');
  // As when the disk is full: a file where the folder belongs refuses every write.
  await rm(unsavedNotesFolder(home), { recursive: true, force: true });
  await writeFile(unsavedNotesFolder(home), '');
  await page.getByRole('treeitem', { name: /^Note\b/ }).click();
  await text.click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type('Only in memory');
  await expect(page.getByRole('alert').filter({ hasText: 'Workspace backup failed' })).toBeVisible();

  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    webContents.once('did-navigate', () => electronApp.quit());
    setImmediate(() => webContents.reload());
  });
  const question = page.getByRole('alertdialog', { name: 'Workspace backup failed. Close anyway?' });
  await expect(question).toBeVisible({ timeout: 10_000 });
  await question.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(text).toContainText('Only in memory');
});
