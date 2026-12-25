import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');

function environment() {
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  return env;
}

async function home(prefix: string, settings: object) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  await mkdir(join(directory, '.hackdesk'), { recursive: true });
  await writeFile(join(directory, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings, onboarding: { hackmdTokenSetupDeferred: true }, ...settings,
  }));
  return directory;
}

const editor = (page: Page) => page.locator('.cm-content');

// Playwright cannot write the OS clipboard here, so dispatch the paste event Chromium would.
async function pasteText(page: Page, text: string) {
  await editor(page).evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test('Local Vault notes link to each other, list their backlinks, and complete links', async () => {
  const directory = await home('hackdesk-vault-links-', {});
  const vault = join(directory, 'vault');
  await mkdir(vault);
  await writeFile(join(vault, 'A.md'), '# A\n\nSee [B](./B.md) for details.\n');
  await writeFile(join(vault, 'B.md'), '# B\n\nB body text.\n');
  await writeFile(join(vault, 'C.md'), '# C\n\n');
  await writeFile(join(directory, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings, localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' }, onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(directory, 'user-data')}`, `--hackdesk-home=${directory}`], cwd: repoRoot, env: environment() });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('treeitem', { name: /^A/ }).first().click();
    await expect(editor(page)).toContainText('for details');
    await editor(page).getByRole('button', { name: 'Open link' }).click();
    await expect(editor(page)).toContainText('B body text.');

    await page.getByRole('button', { name: 'Expand note details' }).click();
    const linkedFrom = page.getByRole('button', { name: /^A\s*Local Vault/ });
    await expect(linkedFrom).toBeVisible();
    const details = page.getByRole('complementary', { name: 'Note details' });
    await expect(details.locator('header').getByRole('button')).toHaveText(['Backlinks (1)']);
    await expect(details.locator('footer')).toContainText('Local file');
    await linkedFrom.click();
    await expect(editor(page)).toContainText('for details');
    // Note Details floats over the right of the note; on a narrow screen, over the middle the clicks below aim at.
    await page.getByRole('button', { name: 'Collapse note details' }).click();

    await page.getByRole('treeitem', { name: /^C/ }).first().click();
    await expect(editor(page)).toHaveText('# C');
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n[B](');
    await page.locator('.cm-tooltip-autocomplete').getByText('B', { exact: true }).click();
    await expect(editor(page)).toContainText('[B](./B.md)');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.getByRole('status', { name: /Sync state: (Saved|Synced)/ })).toBeVisible();
  } finally {
    await app.close();
  }
});

function lookups(app: ElectronApplication) {
  return app.evaluate(() => (globalThis as unknown as { linksFixture: { lookups: string[] } }).linksFixture.lookups);
}

function externalOpens(app: ElectronApplication) {
  return app.evaluate(() => (globalThis as unknown as { linksFixture: { external: string[] } }).linksFixture.external);
}

test('HackMD embeds show as cards, links open in the app, and pasted URLs offer formats', async () => {
  const directory = await home('hackdesk-hackmd-links-', { hackmdApiToken: 'synthetic-fixture-token' });
  const app = await electron.launch({
    args: [join(repoRoot, 'electron/e2e/fixtures/hackmd-links-network.cjs'), `--hackdesk-home=${directory}`, `--user-data-dir=${join(directory, 'user-data')}`],
    cwd: repoRoot,
    env: environment(),
  });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const openAlpha = async () => {
      await page.getByRole('treeitem', { name: /Alpha/ }).first().click();
      await expect(editor(page)).toContainText('See');
    };
    await openAlpha();

    // The listed note is known locally, so the card has its title without calling HackMD.
    const card = page.locator('.cm-note-embed');
    await expect(card.locator('.cm-note-embed-title')).toHaveText('Beta');
    await card.getByRole('button', { name: 'Open Beta' }).click();
    await expect(editor(page)).toContainText('Beta body text.');
    expect(await lookups(app)).toEqual([]);
    await expect(page.getByRole('status', { name: /^Sync state:/ })).toHaveAccessibleName('Sync state: Saved');

    await page.getByRole('button', { name: 'Expand note details' }).click();
    await expect(page.getByRole('heading', { name: /^Linked from/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Alpha\s*My Workspace/ })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Note details sections' }).getByRole('button')).toHaveText([/^Comments/, 'Backlinks (1)']);
    // Note Details floats over the right of the note; on a narrow screen, over the middle the clicks below aim at.
    await page.getByRole('button', { name: 'Collapse note details' }).click();

    await openAlpha();
    const links = editor(page).getByRole('button', { name: 'Open link' });
    await links.nth(0).click();
    await expect(editor(page)).toContainText('Gamma body text.');
    expect(await lookups(app)).toEqual(['https://hackmd.io/@fixture/gamma']);

    // No workspace lists Gamma, and Quick Open still opens it again.
    await openAlpha();
    await page.keyboard.press('ControlOrMeta+p');
    await page.getByRole('dialog', { name: 'Quick Open' }).getByRole('option', { name: /^Gamma/ }).click();
    await expect(editor(page)).toContainText('Gamma body text.');

    await openAlpha();
    await links.nth(1).click();
    await expect.poll(() => externalOpens(app)).toEqual(['https://example.com/page']);

    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    await pasteText(page, 'https://hackmd.io/@fixture/beta');
    const menu = page.locator('.cm-tooltip-autocomplete');
    await expect(menu.locator('.cm-completionLabel')).toHaveText(['URL', 'Reference', 'Preview']);
    await menu.getByText('Reference').click();
    await expect(editor(page)).toContainText('[Beta](https://hackmd.io/@fixture/beta)');
  } finally {
    // The pasted link is left unsaved, which would hold the window open.
    await killApp(app);
  }
});

test('Cmd-click (Ctrl-click off macOS) opens links in a note, and hovering one says so', async () => {
  const directory = await home('hackdesk-link-click-', { hackmdApiToken: 'synthetic-fixture-token' });
  const app = await electron.launch({
    args: [join(repoRoot, 'electron/e2e/fixtures/hackmd-links-network.cjs'), `--hackdesk-home=${directory}`, `--user-data-dir=${join(directory, 'user-data')}`],
    cwd: repoRoot,
    env: environment(),
  });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('treeitem', { name: /Alpha/ }).first().click();
    await expect(editor(page)).toContainText('See');
    const hint = process.platform === 'darwin' ? 'Cmd+Click' : 'Ctrl+Click';
    const site = editor(page).locator('.cm-hackmd-link', { hasText: 'Site' });
    const bar = page.getByRole('note', { name: 'Keys you can press' });

    const tooltip = page.locator('.cm-hackmd-link-tooltip');
    // One hover's move can land while the note is still settling; move on and off until it shows.
    await expect(async () => {
      await editor(page).locator('.cm-line').first().hover();
      await site.hover();
      await expect(tooltip).toContainText(`${hint} to open link`, { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    await expect(tooltip).toContainText('https://example.com/page');
    await expect(bar.getByTestId('editor-link-target')).toHaveText('https://example.com/page');
    await expect(bar).toContainText(`${hint}Open link`);

    // Off the link, the status bar goes back to the editor's keys.
    await editor(page).locator('.cm-line').first().hover();
    await expect(bar.getByTestId('editor-link-target')).toHaveCount(0);

    // A plain click only puts the cursor in the link.
    await site.click();
    await expect(editor(page)).toContainText('[Site](https://example.com/page)');
    expect(await externalOpens(app)).toEqual([]);

    // With the cursor in the link and the pointer away, holding Cmd/Ctrl adds the click last.
    await page.mouse.move(5, 5);
    await expect(bar.getByTestId('editor-link-target')).toHaveCount(0);
    await expect(bar).not.toContainText('Open link');
    await page.keyboard.down('ControlOrMeta');
    await expect(bar.getByTestId('editor-caret-link-hint')).toHaveText(`${hint}Open link`);
    await expect(bar.getByTestId('editor-link-target')).toHaveText('https://example.com/page');
    await page.keyboard.up('ControlOrMeta');
    await expect(bar).not.toContainText('Open link');

    // Through the URL policy to the system browser, even after a long hold has shown navigation hints.
    await site.hover();
    await page.keyboard.down('ControlOrMeta');
    await expect(page.locator('[data-keyboard-navigation-overlay]')).toBeVisible();
    await site.click({ modifiers: ['ControlOrMeta'] });
    await page.keyboard.up('ControlOrMeta');
    await expect.poll(() => externalOpens(app)).toEqual(['https://example.com/page']);
    await expect(page.locator('[data-keyboard-navigation-overlay]')).toHaveCount(0);

    // A reference link goes where its definition at the end of the note says.
    await editor(page).locator('.cm-hackmd-link', { hasText: 'Docs' }).click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(() => externalOpens(app)).toEqual(['https://example.com/page', 'https://example.com/docs']);

    // A HackMD link opens the note in the app, as the open button does.
    await editor(page).locator('.cm-hackmd-link', { hasText: 'Gamma' }).first().click({ modifiers: ['ControlOrMeta'] });
    await expect(editor(page)).toContainText('Gamma body text.');
    expect(await lookups(app)).toEqual(['https://hackmd.io/@fixture/gamma']);
    expect(await externalOpens(app)).toEqual(['https://example.com/page', 'https://example.com/docs']);
  } finally {
    await killApp(app);
  }
});
