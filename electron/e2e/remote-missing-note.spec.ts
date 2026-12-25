import { HACKMD_NOTE_NOT_FOUND_MESSAGE } from '../../src/lib/note-errors';
import { expect, test } from './fixtures/hackdesk';
import { readUnsavedTexts } from './fixtures/unsaved-notes';

test('keeps a remote draft reachable when HackMD reports the note missing, ignoring the cached copy', async ({ hackdesk }) => {
  const { app, page, home } = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'remote-note', title: 'Remote', content: 'Saved remote body' }],
  });
  await page.getByRole('treeitem', { name: 'Remote', exact: true }).dblclick();
  await expect(page.locator('.cm-content')).toContainText('Saved remote body');
  await page.locator('.cm-content').fill('Unsaved remote edit');
  await expect.poll(() => readUnsavedTexts(home)).toEqual(['Unsaved remote edit']);

  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  // Someone else deletes it. The main process still has the copy it read.
  await app.evaluate(async ({ BrowserWindow }) => {
    await fetch('https://api.hackmd.io/v1/notes/remote-note', { method: 'DELETE', headers: { Authorization: 'Bearer fake-hackmd-token' } });
    for (const window of BrowserWindow.getAllWindows()) window.webContents.session.flushStorageData();
  });
  await page.reload();

  await expect(page.getByRole('alert').filter({ hasText: 'The original note is no longer available.' })).toContainText(HACKMD_NOTE_NOT_FOUND_MESSAGE);
  await expect(page.getByRole('region', { name: 'Unsaved draft' })).toContainText('Unsaved remote edit');
  await expect(page.locator('.cm-content')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('region', { name: 'Unsaved draft' })).toContainText('Unsaved remote edit');
  await expect(page.locator('.cm-content')).toHaveCount(0);
});
