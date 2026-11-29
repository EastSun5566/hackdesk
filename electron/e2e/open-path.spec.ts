import { _electron as electron, expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';

const repoRoot = resolve(import.meta.dirname, '../..');
const electronBinary = createRequire(import.meta.url)('electron') as unknown as string;

type StoredSettings = { localVault: { vaults: { id: string; path: string }[] } };

test('a second launch or open-file opens a folder only after the user confirms it, and opens a vault note', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-open-path-')));
  const vault = join(home, 'vault');
  const other = join(home, 'projects', 'other');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await mkdir(other, { recursive: true });
  await writeFile(join(vault, 'Weekly.md'), '# Weekly\n\nThe offline plan ships first.\n');
  await writeFile(join(vault, 'Recipe.md'), '# Recipe\n\nCurry tonight.\n');
  await writeFile(join(other, 'Loose.md'), '# Loose\n\nA note outside any vault.\n');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, USERPROFILE: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const switches = [`--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`];
  const app = await electron.launch({ args: [repoRoot, ...switches], cwd: repoRoot, env });
  /** Starts HackDesk again, as the hackdesk command does on Windows and Linux; it hands the path over and exits. */
  const launchAgain = (path: string, cwd: string) => new Promise<void>((done, fail) => {
    // Linux CI's Electron has no setuid sandbox helper; a real AppImage's launcher adds --no-sandbox itself where needed.
    execFile(electronBinary, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), repoRoot, ...switches, path], { cwd, env }, error => (error ? fail(error) : done()));
  });
  const storedVaults = async () => (JSON.parse(await readFile(join(home, '.hackdesk', 'settings.json'), 'utf8')) as StoredSettings).localVault.vaults;
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
    const editor = page.locator('[data-active-pane="true"] .cm-content');

    // A folder that is no vault yet is only added once the user agrees: declining writes nothing.
    await launchAgain('other', join(home, 'projects'));
    const confirm = page.getByRole('alertdialog', { name: 'Use “other” as a vault folder?' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(`HackDesk will read and watch the 1 Markdown note in ${other}`);
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toBeHidden();
    expect(await storedVaults()).toEqual([{ id: 'vault-e2e', path: vault }]);
    await expect(access(join(other, '.hackdesk'))).rejects.toThrow();

    // A Markdown file outside the vaults asks for its folder, then opens the note.
    await launchAgain(join('other', 'Loose.md'), join(home, 'projects'));
    await confirm.getByRole('button', { name: 'Use Folder' }).click();
    await expect(page.getByRole('treeitem', { name: /^Loose/ }).first()).toBeVisible();
    await expect(editor).toContainText('A note outside any vault.');
    expect(await storedVaults()).toEqual([{ id: 'vault-e2e', path: vault }, expect.objectContaining({ path: other })]);

    // A note of a configured vault opens without asking, switching the window back to its vault.
    await launchAgain(join(vault, 'Recipe.md'), home);
    await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
    await expect(editor).toContainText('Curry tonight.');
    await expect(confirm).toBeHidden();

    // macOS hands paths over as open-file events instead (open -a, Finder's Open With).
    await app.evaluate(({ app: electronApp }, path) => {
      electronApp.emit('open-file', { preventDefault: () => undefined }, path);
    }, join(vault, 'Weekly.md'));
    await expect(editor).toContainText('The offline plan ships first.');
  } finally {
    if (app.process().exitCode === null) app.process().kill('SIGKILL');
  }
});
