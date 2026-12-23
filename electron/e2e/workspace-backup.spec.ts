import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { killApp } from './fixtures/process';
import { readUnsavedTexts, unsavedNotesFolder } from './fixtures/unsaved-notes';

const repoRoot = resolve(import.meta.dirname, '../..');

test('keeps drafts when workspace backup fails, rejects Quick Hack and clears after retry', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-smoke-'));
  const userData = join(home, 'user-data');
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault, { recursive: true });
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
  }));

  const app = await electron.launch({
    args: [repoRoot, `--user-data-dir=${userData}`, `--hackdesk-home=${home}`, '--quick-capture'],
    cwd: repoRoot,
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  try {
    await expect.poll(() => app.windows().map((page) => page.url())).toEqual(expect.arrayContaining([
      expect.stringContaining('#/electron'),
      expect.stringContaining('#/quick-capture'),
    ]));
    const main = app.windows().find((page) => page.url().includes('#/electron'))!;
    const quickCapture = app.windows().find((page) => page.url().includes('#/quick-capture'))!;
    await expect(main.getByRole('button', { name: 'Switch workspace, current: vault', exact: true })).toBeVisible();

    await quickCapture.getByLabel('Quick Hack note').fill('Backed up capture');
    await quickCapture.getByRole('button', { name: 'Capture' }).click();
    await expect(main.locator('.cm-content')).toContainText('Backed up capture');
    await expect.poll(() => readUnsavedTexts(home)).toEqual(['Backed up capture']);

    // As when the disk is full: a file where the folder belongs refuses every write.
    const folder = unsavedNotesFolder(home);
    await rename(folder, `${folder}-aside`);
    await writeFile(folder, '');
    await main.locator('.cm-content').click();
    await main.keyboard.press('End');
    await main.keyboard.type(' plus memory-only edit');
    const notice = main.getByRole('alert').filter({ hasText: 'Workspace backup failed' });
    await expect(notice).toBeVisible();

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#/quick-capture'))?.show();
    });
    await quickCapture.getByLabel('Quick Hack note').fill('Rejected capture');
    await quickCapture.getByRole('button', { name: 'Capture' }).click();
    await expect(quickCapture.getByRole('alert')).toContainText('Your text is still here');
    await expect(quickCapture.getByLabel('Quick Hack note')).toHaveText('Rejected capture');
    await expect(main.locator('.cm-content')).not.toContainText('Rejected capture');

    await notice.getByRole('button', { name: 'Copy draft' }).click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toContain('memory-only edit');

    await notice.getByRole('button', { name: 'Retry backup' }).click();
    await expect(notice).toBeVisible();
    await rm(folder);
    await notice.getByRole('button', { name: 'Retry backup' }).click();
    await expect(notice).toBeHidden();
    expect(await readUnsavedTexts(home)).toEqual(['Backed up capture plus memory-only edit']);
  } finally {
    await killApp(app);
  }
});
