import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');

test('the command palette opens Quick Hack, whose keys leave the main window alone', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-quick-hack-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
  }));
  const app = await electron.launch({
    args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`],
    cwd: repoRoot,
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  try {
    const main = await app.firstWindow();
    await expect(main.getByRole('button', { name: 'Switch workspace, current: vault', exact: true })).toBeVisible();
    await main.keyboard.press('ControlOrMeta+k');
    await main.getByRole('combobox', { name: 'Search commands' }).fill('quick hack');
    const opened = app.waitForEvent('window');
    await main.getByRole('option', { name: /^Quick Hack/ }).click();
    const popup = await opened;
    const note = popup.getByLabel('Quick Hack note');
    await expect(note).toBeFocused();

    const countMainWindows = () => app.evaluate(({ BrowserWindow }) => (
      BrowserWindow.getAllWindows().filter((window) => window.webContents.getURL().includes('#/electron')).length
    ));
    const pressNewWindow = (route: string) => app.evaluate(({ BrowserWindow }, route) => {
      const contents = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes(route))!.webContents;
      const modifiers: ('meta' | 'control' | 'alt')[] = [process.platform === 'darwin' ? 'meta' : 'control', 'alt'];
      for (const type of ['keyDown', 'keyUp'] as const) contents.sendInputEvent({ type, keyCode: 'N', modifiers });
    }, route);

    // In the popup, New Window's keys do nothing. Typing after them proves that they have been handled.
    await pressNewWindow('#/popup/');
    await note.pressSequentially('After the keys');
    await expect(note).toHaveText('After the keys');
    expect(await countMainWindows()).toBe(1);

    await pressNewWindow('#/electron');
    await expect.poll(countMainWindows).toBe(2);
  } finally {
    await killApp(app);
  }
});
