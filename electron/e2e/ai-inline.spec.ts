import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { createFakeAppleHelper } from '../../plugins/hackdesk.ai/fake-apple-helper';
import { createFakeCli } from '../../plugins/hackdesk.ai/fake-cli-fixtures';
import { defaultAiSettings, type AiCustomCommand } from '../../plugins/hackdesk.ai/settings';
import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';

const repoRoot = resolve(import.meta.dirname, '../..');
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

/** Opens HackDesk on a one-note vault with a provider on, backed by a fake CLI that answers "Hello". */
async function launch(customCommands: AiCustomCommand[] = [], provider: 'claude' | 'opencode' | 'apple' = 'claude') {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-ai-inline-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(vault, 'Draft.md'), '# Draft\n\nHelo wrold\n');
  // A configured command path keeps the real CLI on the login shell's PATH out of the test.
  const fake = provider === 'apple' ? await createFakeAppleHelper() : await createFakeCli(provider);
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
    ai: {
      ...defaultAiSettings,
      providers: { ...defaultAiSettings.providers, [provider]: { enabled: true, model: null, commandPath: provider === 'apple' ? null : fake.executable } },
      defaultProvider: provider,
      customCommands,
    },
  }));
  // CLI discovery reads a login shell; keep it out of the developer's shell configuration.
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, USERPROFILE: home, ZDOTDIR: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  // Development builds run this stand-in instead of the real helper.
  if (provider === 'apple') env.HACKDESK_FOUNDATION_MODELS_HELPER = fake.executable;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  return { app, page: await app.firstWindow(), vault };
}

async function selectDraftLine(page: Page) {
  await page.locator('.cm-line', { hasText: 'Helo wrold' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
}

test('selected text is fixed inline with ⌘K, previewed, accepted and undone', async () => {
  const { app, page } = await launch();
  try {
    await selectDraftLine(page);
    await page.keyboard.press(`${mod}+k`);
    const menu = page.getByRole('dialog', { name: 'Ask AI' });
    await expect(menu).toBeVisible();
    await menu.getByText('Fix spelling & grammar').click();

    // The fake answers "Hello"; the note keeps its text until the answer is accepted.
    await expect(page.locator('.cm-ai-inserted')).toHaveText('Hello');
    await expect(page.locator('.cm-content')).toContainText('Helo wrold');
    const compare = page.getByRole('button', { name: 'Compare changes', exact: true });
    await compare.focus();
    await page.keyboard.press('Enter');
    const comparison = page.getByRole('dialog', { name: 'Compare AI changes' });
    await expect(comparison).toBeVisible();
    await expect(comparison.locator('[data-note-comparison]')).toContainText('Before → After AI');
    await expect(comparison.getByText('Hello', { exact: true })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Helo wrold');
    await comparison.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(comparison).not.toBeVisible();
    await expect(page.locator('.cm-content')).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('Helo wrold');
    await compare.click();
    await expect(comparison).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(comparison).not.toBeVisible();
    await expect(compare).toBeVisible();
    await expect(page.locator('.cm-content')).toBeFocused();
    await compare.click();
    await comparison.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(comparison).not.toBeVisible();
    await expect(page.locator('.cm-line', { hasText: 'Hello' })).toHaveText('Hello');

    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator('.cm-content')).toContainText('Helo wrold');

    // Without a selection ⌘K is still the command palette.
    await page.keyboard.press('End');
    await page.keyboard.press(`${mod}+k`);
    await expect(page.getByRole('combobox', { name: 'Search commands' })).toBeVisible();
  } finally {
    await app.close();
  }
});

test('a saved command runs from the menu and adds its answer below', async () => {
  const { app, page } = await launch([
    { id: '0b6a8f4e-2d64-4f0e-9a6c-3f1f2a1c9d10', name: 'List the to-dos', prompt: 'List the to-dos as a checklist', delivery: 'insert-below' },
  ]);
  try {
    await selectDraftLine(page);
    await page.keyboard.press(`${mod}+k`);
    const menu = page.getByRole('dialog', { name: 'Ask AI' });
    await expect(menu.getByText('Your commands')).toBeVisible();
    await menu.getByText('List the to-dos').click();

    await expect(page.locator('.cm-ai-inserted-block')).toHaveText('Hello');
    await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
    const comparison = page.getByRole('dialog', { name: 'Compare AI changes' });
    await comparison.getByRole('button', { name: 'Plain text', exact: true }).click();
    await expect(comparison.getByRole('document', { name: 'Before text' })).toHaveText('# Draft\n\nHelo wrold\n');
    await expect(comparison.getByRole('document', { name: 'After AI text' })).toHaveText('# Draft\n\nHelo wrold\n\nHello\n');
    await comparison.getByRole('button', { name: 'Insert', exact: true }).click();
    // The original stays and the answer follows it as a new paragraph.
    await expect.poll(() => page.locator('.cm-content').innerText()).toMatch(/Helo wrold\n+Hello/);

    // Undo leaves the note unchanged, so closing does not stop on unsaved edits.
    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator('.cm-content')).not.toContainText('Hello\n');
  } finally {
    await app.close();
  }
});

test('a typed request can be saved as a command from its preview', async () => {
  const { app, page } = await launch();
  try {
    await selectDraftLine(page);
    await page.keyboard.press(`${mod}+k`);
    await page.keyboard.type('make it formal');
    await page.getByRole('dialog', { name: 'Ask AI' }).getByText(/Ask AI: make it formal/).click();
    await expect(page.locator('.cm-ai-inserted')).toHaveText('Hello');

    // Dismissed, it gives the keyboard back to the note, where Enter accepts the answer.
    await page.getByRole('button', { name: 'Save as command' }).click();
    await expect(page.getByLabel('Name')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByLabel('Name')).toHaveCount(0);
    await expect(page.locator('.cm-content')).toBeFocused();

    await page.getByRole('button', { name: 'Save as command' }).click();
    await expect(page.getByLabel('Name')).toHaveValue('make it formal');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved "make it formal" to your AI commands.')).toBeVisible();

    // The keyboard is back in the note. Discard the preview, then the saved command is offered on the next ⌘K.
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.cm-ai-inserted')).toHaveCount(0);
    await selectDraftLine(page);
    await page.keyboard.press(`${mod}+k`);
    const menu = page.getByRole('dialog', { name: 'Ask AI' });
    await expect(menu.getByText('Your commands')).toBeVisible();
    await expect(menu.getByText('make it formal', { exact: true })).toBeVisible();
  } finally {
    await app.close();
  }
});

test('an external edit closes the detailed comparison without applying the old answer', async () => {
  const { app, page, vault } = await launch();
  try {
    await selectDraftLine(page);
    await page.keyboard.press(`${mod}+k`);
    await page.getByRole('dialog', { name: 'Ask AI' }).getByText('Fix spelling & grammar').click();
    await expect(page.locator('.cm-ai-inserted')).toHaveText('Hello');
    await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
    const comparison = page.getByRole('dialog', { name: 'Compare AI changes' });
    await expect(comparison).toBeVisible();
    await writeFile(join(vault, 'Draft.md'), '# Draft\n\nChanged externally\n');
    await expect(comparison).not.toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Changed externally');
    await expect(page.locator('.cm-content')).not.toContainText('Hello');
  } finally {
    await app.close();
  }
});

test('an ACP agent fixes selected text and is listed in Settings', async () => {
  const { app, page } = await launch([], 'opencode');
  try {
    await selectDraftLine(page);
    await page.keyboard.press(`${mod}+k`);
    const menu = page.getByRole('dialog', { name: 'Ask AI' });
    await menu.getByText('Fix spelling & grammar').click();
    await expect(page.locator('.cm-ai-inserted')).toHaveText('Hello');
    await page.keyboard.press('Escape');

    await page.keyboard.press(`${mod}+,`);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: 'AI' }).click();
    await expect(settings.getByRole('switch', { name: 'OpenCode' })).toBeChecked();
    await expect(settings.getByText('Ready · 2 models')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('Apple Intelligence fixes selected text and is listed in Settings', async () => {
  test.skip(process.platform === 'win32', 'It ships only on macOS, and Windows cannot start the stand-in helper script.');
  const { app, page } = await launch([], 'apple');
  try {
    await selectDraftLine(page);
    await page.keyboard.press(`${mod}+k`);
    await page.getByRole('dialog', { name: 'Ask AI' }).getByText('Fix spelling & grammar').click();
    await expect(page.locator('.cm-ai-inserted')).toHaveText('Hello');
    await page.keyboard.press('Escape');

    await page.keyboard.press(`${mod}+,`);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: 'AI' }).click();
    await expect(settings.getByRole('switch', { name: 'Apple Intelligence' })).toBeChecked();
    await expect(settings.getByText('Ready', { exact: true })).toBeVisible();
  } finally {
    await app.close();
  }
});
