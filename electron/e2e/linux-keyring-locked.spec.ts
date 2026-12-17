import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { definedEnvironment } from './fixtures/environment';

// Needs the gnome-keyring session scripts/e2e-linux-keyring.sh provides: this spec locks it.
test.skip(process.platform !== 'linux' || process.env.HACKDESK_E2E_SYSTEM_KEYRING !== '1', 'needs a Linux keyring session');

const repoRoot = resolve(import.meta.dirname, '../..');

async function launch(home: string) {
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({ args: [repoRoot, `--hackdesk-home=${home}`, `--user-data-dir=${join(home, 'user-data')}`], cwd: repoRoot, env });
  return { app, page: await app.firstWindow() };
}

function sessionBus(...args: string[]) {
  return execFileSync('busctl', ['--user', 'call', ...args], { encoding: 'utf8' }).trim();
}

const lockKeyring = () => sessionBus(
  'org.freedesktop.secrets', '/org/freedesktop/secrets', 'org.freedesktop.Secret.Service', 'Lock', 'ao', '1', '/org/freedesktop/secrets/aliases/default',
);
// gcr-prompter owns this name while it shows the "Unlock Login Keyring" dialog.
const keyringPromptIsOpen = () => sessionBus(
  'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', 's', 'org.gnome.keyring.SystemPrompter',
) === 'b true';

test('a locked keyring at startup asks to unlock without holding back the window', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-locked-keyring-'));
  const vault = join(home, 'vault');
  await mkdir(vault);
  await writeFile(join(vault, 'Local.md'), 'Local notes still work');
  await mkdir(join(home, '.hackdesk'));
  const path = join(home, '.hackdesk', 'settings.json');
  await writeFile(path, JSON.stringify({ localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' } }));
  let { app, page } = await launch(home);
  try {
    await expect(page.locator('.cm-content')).toContainText('Local notes still work');
    await page.evaluate(() => window.hackdeskAPI!.settings.update({ hackmdApiToken: 'locked-keyring-token' }));
    expect(await readFile(path, 'utf8')).toContain('hackmdAccountTokensEncrypted');
    await app.close();

    lockKeyring();
    ({ app, page } = await launch(home));
    // The unlock dialog stays open (nobody answers it here); the window must be usable meanwhile.
    await expect(page.locator('.cm-content')).toContainText('Local notes still work');
    await expect.poll(keyringPromptIsOpen).toBe(true);
    expect(await page.evaluate(() => window.hackdeskAPI!.settings.get())).toMatchObject({ hasHackmdApiToken: true });
    // Settings stay editable while the token waits for the keyring.
    await page.evaluate(() => window.hackdeskAPI!.settings.update({ title: 'Still local' }));
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ title: 'Still local', hackmdAccountTokensEncrypted: expect.any(Object) });
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true });
  }
});
