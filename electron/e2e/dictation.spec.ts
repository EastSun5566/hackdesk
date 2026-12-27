import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { createFakeCli } from '../../plugins/hackdesk.ai/fake-cli-fixtures';
import { defaultAiSettings } from '../../plugins/hackdesk.ai/settings';
import { createFakeSpeechHelper } from '../../plugins/hackdesk.dictation/fake-speech-helper';
import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';

const repoRoot = resolve(import.meta.dirname, '../..');
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

// Dictation ships only on macOS; elsewhere these specs cover its UI with a stand-in helper. That
// stand-in is a Node script, which Windows cannot start the way the helper is started, without a shell.
test.skip(process.platform === 'win32', 'Dictation ships only on macOS, and Windows cannot start the stand-in helper script.');

/** Opens HackDesk on a one-note vault with dictation on, backed by a fake helper that hears "Hello world. Second line." */
async function launch({ withAi = false } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-dictation-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(vault, 'Draft.md'), '# Draft\n\nNotes:\n');
  const fake = await createFakeSpeechHelper();
  // A fake `claude` that answers "Hello", for cleaning up what was dictated.
  const claude = withAi ? await createFakeCli('claude') : null;
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
    dictation: { enabled: true, locale: 'en-US' },
    ...(claude ? {
      ai: {
        ...defaultAiSettings,
        providers: { ...defaultAiSettings.providers, claude: { ...defaultAiSettings.providers.claude, enabled: true, commandPath: claude.executable } },
        defaultProvider: 'claude',
      },
    } : {}),
  }));
  // CLI discovery reads a login shell; keep it out of the developer's shell configuration.
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, USERPROFILE: home, ZDOTDIR: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  // Development builds run this stand-in instead of the real helper.
  env.HACKDESK_SPEECH_HELPER = fake.executable;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  const page = await app.firstWindow();
  await page.locator('.cm-line', { hasText: 'Notes:' }).click();
  await page.keyboard.press('End');
  return { app, page };
}

/** Presses the shortcut and, when no recording appears, says what happened instead. */
async function startDictation(page: Page) {
  await page.keyboard.press(`${mod}+Shift+d`);
  const notifications = page.getByLabel('Notifications', { exact: true });
  const inserted = page.locator('.cm-line', { hasText: 'Second line.' });
  await expect(page.locator('.cm-dictation-pill').or(notifications.getByRole('status')).or(inserted).first()).toBeVisible();
  // A short timeout: an error toast stays 7 s, so a retrying check must not wait it out.
  await expect(notifications, 'an error toast').toHaveText('', { timeout: 1000 });
  await expect(inserted, 'stopped at once, as if pressed twice').toHaveCount(0);
}

test('dictation shows what it hears, then inserts it in one undoable edit', async () => {
  const { app, page } = await launch();
  try {
    await startDictation(page);
    // Heard words show at the cursor; the note itself is unchanged until the recording ends.
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world. Second');
    await expect(page.locator('.cm-dictation-pill')).toContainText('Esc to cancel');
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText(/^Notes: Hello world\. Second/);

    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-pill')).toHaveCount(0);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes: Hello world. Second line.');

    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes:');
  } finally {
    await app.close();
  }
});

test('Escape cancels dictation without touching the note', async () => {
  const { app, page } = await launch();
  try {
    await startDictation(page);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world. Second');
    await page.keyboard.press('Escape');
    await expect(page.locator('.cm-dictation-pill')).toHaveCount(0);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes:');
  } finally {
    await app.close();
  }
});

test('⌘K right after dictating offers to clean it up first', async () => {
  const { app, page } = await launch({ withAi: true });
  try {
    await startDictation(page);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world. Second');
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes: Hello world. Second line.');

    await page.keyboard.press(`${mod}+k`);
    const menu = page.getByRole('dialog', { name: 'Ask AI' });
    await expect(menu.getByRole('option').first()).toHaveText('Clean up dictation');
    await page.keyboard.press('Enter');
    // The fake answers "Hello", previewed as the rest struck out; the note is unchanged until accepted.
    await expect(page.locator('.cm-ai-deleted').first()).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Hello world. Second line.');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes: Hello');

    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes: Hello world. Second line.');
    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes:');
  } finally {
    await app.close();
  }
});
