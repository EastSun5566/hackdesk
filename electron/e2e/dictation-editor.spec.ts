import { resolve } from 'node:path';
import type { Page } from '@playwright/test';

import { expect, primary, runCommand, test, type LaunchOptions } from './fixtures/hackdesk';

test.skip(process.platform === 'darwin', 'On macOS the system recognizes speech; see dictation.spec.ts.');

const longNote = `# Long\n\n${Array.from({ length: 200 }, (_, line) => `Line ${line}`).join('\n')}\n`;
/** Dictation is on. Chromium's fake microphone beeps, and a stand-in for the engine hears "Hello world. Second line." */
const options = (settings: Record<string, unknown> = {}): LaunchOptions => ({
  vault: { 'Long.md': longNote, 'Short.md': '# Short\n\nWords\n' },
  settings: { dictation: { enabled: true, locale: 'en' }, ...settings },
  env: { HACKDESK_DICTATION_ENGINE: resolve(import.meta.dirname, 'fixtures/dictation-engine.cjs'), HACKDESK_DICTATION_MODEL: 'stand-in.gguf' },
  args: ['--use-fake-device-for-media-stream'],
});

const heard = (page: Page) => page.locator('.cm-dictation-text');
const pill = (page: Page) => page.locator('.cm-dictation-pill');
const openNote = (page: Page, title: string) => page.getByRole('treeitem', { name: new RegExp(`^${title}\\b`) }).click();

test('the shortcut dictates in Vim mode too, where Ctrl+D scrolls', async ({ hackdesk }) => {
  const { page } = await hackdesk(options({ editor: { mode: 'vim' } }));
  await openNote(page, 'Long');
  await page.locator('.cm-line', { hasText: /^Line 0$/ }).click();
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-editor-mode', 'vim');
  await page.keyboard.press(`${primary}+Shift+d`);
  await expect(heard(page)).toHaveText(/Hello world\.$/);
  await expect(pill(page)).toHaveText('Listening · Ctrl+Shift+D or Enter to insert · Esc to cancel');
  await page.keyboard.press(`${primary}+Shift+d`);
  await expect(page.locator('.cm-line', { hasText: 'Second line.' })).toHaveText(/^Line 0? ?Hello world\. Second line\.0?$/);
});

test('a shortcut chosen for dictation is the one that starts and ends it', async ({ hackdesk }) => {
  const { page } = await hackdesk(options({ shortcuts: { dictate: 'mod+alt+9' } }));
  await openNote(page, 'Short');
  await page.locator('.cm-line', { hasText: 'Words' }).click();
  // The default keys are the editor's again: on Linux they select the word.
  await page.keyboard.press(`${primary}+Shift+d`);
  await page.keyboard.press('End');
  await expect(pill(page)).toHaveCount(0);
  await page.keyboard.press(`${primary}+Alt+9`);
  await expect(heard(page)).toHaveText(' Hello world.');
  await expect(pill(page)).toContainText('Ctrl+Alt+9 or Enter to insert');
  await page.keyboard.press(`${primary}+Alt+9`);
  await expect(page.locator('.cm-line', { hasText: 'Words' })).toHaveText('Words Hello world. Second line.');
});

test('the command dictates into the note with the focus, and closing that note lets go of the microphone', async ({ hackdesk }) => {
  const { page } = await hackdesk(options());
  await openNote(page, 'Long');
  await page.locator('.cm-line', { hasText: /^Line 0$/ }).click();
  await runCommand(page, 'Split Pane Right');
  await expect(page.locator('.cm-editor')).toHaveCount(2);
  await openNote(page, 'Short');
  const short = page.locator('.cm-editor', { hasText: 'Words' });
  await short.locator('.cm-line', { hasText: 'Words' }).click();
  await page.keyboard.press('End');

  await runCommand(page, 'Start Dictation');
  await expect(heard(page)).toHaveText(' Hello world.');
  await expect(short.locator('.cm-dictation-pill')).toHaveCount(1);
  await runCommand(page, 'Start Dictation');
  await expect(short.locator('.cm-line', { hasText: 'Words' })).toHaveText('Words Hello world. Second line.');

  // The other note, whose editor was opened first.
  await page.locator('.cm-line', { hasText: /^Line 0$/ }).click();
  await page.keyboard.press('End');
  await runCommand(page, 'Start Dictation');
  await expect(heard(page)).toHaveText(' Hello world.');
  await runCommand(page, 'Close Tab');
  await expect(pill(page)).toHaveCount(0);
  await expect(page.locator('.cm-editor')).toHaveCount(1);
  // A recording that is still running would refuse this one.
  await short.locator('.cm-line', { hasText: 'Words' }).click();
  await page.keyboard.press('End');
  await runCommand(page, 'Start Dictation');
  await expect(heard(page)).toHaveText(' Hello world.');
});
