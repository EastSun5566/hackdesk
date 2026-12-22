import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');

const DECK = [
  '---',
  'type: slide',
  'slideOptions:',
  '  theme: white',
  '---',
  '',
  '# Welcome',
  '',
  '[To the code](#code) and [elsewhere](elsewhere.html)',
  '',
  '<style>body, .cm-content { display: none !important }</style>',
  '<form><button>Send</button></form>',
  '',
  '---',
  '',
  '## Agenda',
  '',
  '----',
  '',
  '<!-- .slide: id="code" -->',
  '## Code',
  '',
  '```js=',
  'const answer = 42;',
  '```',
  '',
].join('\n');

function launch(directory: string) {
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  return electron.launch({ args: [repoRoot, `--user-data-dir=${join(directory, 'user-data')}`, `--hackdesk-home=${directory}`], cwd: repoRoot, env });
}

const slidesIn = (page: Page) => page.getByRole('group', { name: 'Slides' });
const shownSlide = (page: Page) => slidesIn(page).locator('.slides section.present:not(.stack)');

test('a note is shown as slides in its tab, on the slide it was left on, beside its editor', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hackdesk-slides-view-'));
  const vault = join(directory, 'vault');
  await mkdir(join(directory, '.hackdesk'), { recursive: true });
  await mkdir(vault, { recursive: true });
  await writeFile(join(vault, 'Deck.md'), DECK);
  await writeFile(join(vault, 'Plain.md'), '# Plain\n\n---\n\n## Second\n');
  // The app starts with the latest note, so the deck has the only tab, which a split copies.
  await utimes(join(vault, 'Plain.md'), new Date(0), new Date(0));
  await writeFile(join(directory, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings, localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' }, onboarding: { hackmdTokenSetupDeferred: true },
  }));

  let app: ElectronApplication = await launch(directory);
  try {
    let page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const url = page.url();
    await expect(page.locator('.cm-content')).toContainText('Agenda');

    // The button shows the slides, which take the keyboard; a key the slides know is not the app's.
    await page.getByRole('button', { name: 'Show Slides' }).click();
    await expect(shownSlide(page).locator('h1')).toHaveText('Welcome');
    await expect(slidesIn(page)).toBeFocused();
    await expect(page.locator('.cm-content')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show Slides' })).toHaveAttribute('aria-pressed', 'true');

    // What the note holds stays in the slides: its style, its form and its links.
    await expect(page.getByRole('treeitem', { name: /^Plain/ }).first()).toBeVisible();
    await shownSlide(page).getByRole('button', { name: 'Send' }).click();
    await shownSlide(page).getByRole('link', { name: 'elsewhere' }).click();
    expect(page.url()).toBe(url);
    await expect(shownSlide(page).locator('h1')).toHaveText('Welcome');
    await shownSlide(page).getByRole('link', { name: 'To the code' }).click();
    await expect(shownSlide(page).locator('h2')).toHaveText('Code');
    await expect(shownSlide(page).locator('.hljs-ln-n')).toHaveCount(1);
    await expect(shownSlide(page).locator('.hljs-keyword')).toHaveText('const');

    await slidesIn(page).focus();
    await page.keyboard.press('ArrowUp');
    await expect(shownSlide(page).locator('h2')).toHaveText('Agenda');
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox').press('Escape');
    await expect(slidesIn(page)).toBeFocused();
    await page.keyboard.press('f');
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();

    // Finding text needs the editor, which comes back; the slides keep their place meanwhile.
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.locator('.cm-search')).toBeVisible();
    await page.keyboard.press('Escape');

    // The command shows the slides, too, and a restart brings them back.
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox').fill('Show Slides');
    await page.getByRole('option', { name: /Show Slides/ }).first().click();
    await expect(shownSlide(page).locator('h2')).toHaveText('Agenda');
    await expect(slidesIn(page)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(shownSlide(page).locator('h2')).toHaveText('Code');
    // The layout is saved a moment after it changes.
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage)
      .some((key) => key.startsWith('hackdesk_note_workspace:local:') && localStorage.getItem(key)!.includes('{"h":1,"v":1}')))).toBe(true);
    await app.close();
    app = await launch(directory);
    page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(shownSlide(page).locator('h2')).toHaveText('Code');

    // Beside its editor, the slides follow the typing and stay where they are.
    await slidesIn(page).focus();
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(slidesIn(page)).toHaveCount(2);
    await expect(slidesIn(page).nth(1).locator('.slides section.present:not(.stack) h2')).toHaveText('Code');
    // Its button works in the pane that isn't active, too, and gives the editor there the keyboard.
    await page.getByRole('button', { name: 'Show Slides' }).first().click();
    const editor = page.locator('.cm-content');
    await expect(editor).toBeFocused();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('Typed just now');
    await expect(shownSlide(page)).toContainText('Typed just now');
    await expect(shownSlide(page).locator('h2')).toHaveText('Code');
    await expect(editor).toBeFocused();
  } finally {
    // The note has unsaved changes, which would hold the app open.
    await killApp(app);
  }
});
