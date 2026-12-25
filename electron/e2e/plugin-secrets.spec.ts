import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, openPluginsPage, runCommand, test } from './fixtures/hackdesk';
import { turnOnPlugin, writePluginFiles } from './fixtures/user-plugins';

const ID = 'me.account';
const SECRET = 'not-a-real-token';

test('keeps a secret for main.ts alone, encrypted, or says that there is no keyring', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Note.md': '# Note' } });
  const secure = await desk.app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable()
    && (process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())));
  // scripts/e2e-linux-keyring.sh runs this with a keyring, and would hide a broken one here.
  if (process.env.HACKDESK_E2E_SYSTEM_KEYRING === '1') expect(secure).toBe(true);

  await writePluginFiles(desk.home, ID, {
    'plugin.json': JSON.stringify({
      id: ID, version: '0.1.0', api: '1', title: 'Account', permissions: ['background', 'secrets'],
      contributes: {
        commands: [{ id: `${ID}.describe`, title: 'Describe Account' }, { id: `${ID}.show`, title: 'Show Account' }],
        settings: { token: { type: 'secret', title: 'API token' } },
      },
    }),
    'main.ts': `import { definePlugin } from '@hackdesk/plugin/main';
      export default definePlugin((hd) => {
        hd.commands.handle('${ID}.describe', async () => {
          const token = await hd.secrets.get('token');
          return token === null ? 'No token yet' : 'A token of ' + token.length + ', from ' + token[0] + ' to ' + token.at(-1);
        });
      });`,
    'ui.ts': `import { definePlugin } from '@hackdesk/plugin';
      export default definePlugin((hd) => {
        hd.commands.handle('${ID}.show', async () => hd.ui.notify(await hd.commands.run('${ID}.describe') as string));
      });`,
  });
  await turnOnPlugin(desk, 'Account');
  await runCommand(desk.page, 'Show Account');
  await expect(desk.page.getByText('No token yet')).toBeVisible();

  const settings = await openPluginsPage(desk);
  const field = settings.getByLabel('API token', { exact: true });
  await field.fill(SECRET);
  await field.press('Enter');
  if (!secure) {
    await expect(settings.getByText('Secure storage is unavailable. Unlock your system keyring and try again.')).toBeVisible();
    await expect(field).toHaveValue(SECRET);
    expect(await readdir(join(desk.home, '.hackdesk'))).not.toContain('plugin-secrets');
    return;
  }
  await expect(field).toHaveValue('');
  await expect(field).toHaveAttribute('placeholder', 'Saved');
  expect(await readFile(join(desk.home, `.hackdesk/plugin-secrets/${ID}.json`), 'utf8')).not.toContain(SECRET);
  expect(JSON.stringify(await desk.page.evaluate(() => window.hackdeskAPI!.plugins!.readData!()))).not.toContain(SECRET);

  const again = await desk.restart();
  await runCommand(again.page, 'Show Account');
  await expect(again.page.getByText('A token of 16, from n to n')).toBeVisible();
  const page = await openPluginsPage(again);
  await expect(page.getByLabel('API token', { exact: true })).toHaveAttribute('placeholder', 'Saved');
  await page.getByRole('button', { name: 'Remove API token' }).click();
  await expect(page.getByRole('button', { name: 'Remove API token' })).toHaveCount(0);
  await again.page.keyboard.press('Escape');
  await runCommand(again.page, 'Show Account');
  await expect(again.page.getByText('No token yet')).toBeVisible();
});
