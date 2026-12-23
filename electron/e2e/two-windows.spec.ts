import type { ElectronApplication, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, runCommand, test } from './fixtures/hackdesk';

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const tab = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}\\b`) });
const tabState = (page: Page, title: string) => tab(page, title).locator('[data-sync-state]');
const mainWindows = (app: ElectronApplication) => app.windows().filter((page) => page.url().includes('#/electron'));

/** Opens a second window on the same workspace, with the same tabs. */
async function openSecondWindow(app: ElectronApplication, page: Page) {
  await runCommand(page, 'New Window');
  await expect.poll(() => mainWindows(app).length).toBe(2);
  const second = mainWindows(app).find((candidate) => candidate !== page)!;
  await second.emulateMedia({ reducedMotion: 'reduce' });
  return second;
}

async function openNote(page: Page, title: string) {
  await page.getByRole('treeitem', { name: new RegExp(`^${title}\\b`) }).dblclick();
  await expect(tab(page, title)).toHaveAttribute('aria-selected', 'true');
  await expect(editor(page)).toContainText(`${title} body`);
}

async function typeAtEnd(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press(`${primary}+${process.platform === 'darwin' ? 'ArrowDown' : 'End'}`);
  await page.keyboard.type(text);
}

/** Writes down every state a tab shows from now on, so one that shows for a moment counts too. */
async function recordStates(page: Page, title: string) {
  await page.evaluate((name) => {
    const shown: string[] = [];
    (window as unknown as { shownStates: string[] }).shownStates = shown;
    const look = () => {
      const found = [...document.querySelectorAll('[role="tab"]')].find((element) => element.textContent?.startsWith(name));
      const state = found?.querySelector('[data-sync-state]')?.getAttribute('data-sync-state') ?? 'none';
      if (shown.at(-1) !== state) shown.push(state);
    };
    look();
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-sync-state'] });
  }, title);
  return () => page.evaluate(() => (window as unknown as { shownStates: string[] }).shownStates);
}

for (const where of ['Local Vault', 'HackMD'] as const) {
  test(`two windows share the text of a note in ${where}, and its saves`, async ({ hackdesk }) => {
    const { app, page, vault } = await hackdesk(where === 'Local Vault'
      ? { vault: { 'Alpha.md': '# Alpha\n\nAlpha body' } }
      : { settings: { hackmdApiToken: 'fake-hackmd-token' }, fakeHackmd: true, hackmdNotes: [{ id: 'note-alpha', title: 'Alpha', content: '# Alpha\n\nAlpha body' }] });
    await openNote(page, 'Alpha');
    const second = await openSecondWindow(app, page);
    await openNote(second, 'Alpha');

    await typeAtEnd(page, ' one');
    await expect(editor(second)).toContainText('Alpha body one');
    await expect(tabState(second, 'Alpha')).toHaveAttribute('data-sync-state', 'idle');
    await typeAtEnd(second, ' two');
    await expect(editor(page)).toContainText('Alpha body one two');

    // Undo takes back what this window typed, not what the other one did.
    await page.keyboard.press(`${primary}+z`);
    await expect(editor(second)).toContainText('Alpha body two');
    await expect(editor(page)).toContainText('Alpha body two');

    const states = await recordStates(second, 'Alpha');
    await page.keyboard.press(`${primary}+s`);
    await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');
    await expect(tabState(second, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');
    if (where === 'Local Vault') expect(await readFile(join(vault, 'Alpha.md'), 'utf8')).toBe('# Alpha\n\nAlpha body two');

    // The other window goes on from the saved text, without a conflict.
    await typeAtEnd(second, ' three');
    await second.keyboard.press(`${primary}+s`);
    await expect(tabState(second, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');
    await expect(editor(page)).toContainText('Alpha body two three');
    await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');
    expect((await states()).filter((state) => ['conflict', 'save_failed'].includes(state))).toEqual([]);
  });
}

test('a tab behind another one shows unsaved text from the other window, and keeps it', async ({ hackdesk }) => {
  const { app, page } = await hackdesk({ vault: { 'Alpha.md': '# Alpha\n\nAlpha body', 'Beta.md': '# Beta\n\nBeta body' } });
  await openNote(page, 'Alpha');
  await openNote(page, 'Beta');
  const second = await openSecondWindow(app, page);
  await openNote(second, 'Alpha');

  await typeAtEnd(second, ' from the second window');
  await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'idle');

  // The first window still shows the note, so nothing is lost and nothing is asked.
  await second.keyboard.press(`${primary}+w`);
  await expect(tab(second, 'Alpha')).toHaveCount(0);
  await tab(page, 'Alpha').click();
  await expect(editor(page)).toContainText('Alpha body from the second window');

  // Opening it again finds the unsaved text.
  await second.getByRole('treeitem', { name: /^Alpha\b/ }).dblclick();
  await expect(editor(second)).toContainText('Alpha body from the second window');
  await expect(tabState(second, 'Alpha')).toHaveAttribute('data-sync-state', 'idle');
});

test('a new note saved in one window becomes that note in the other', async ({ hackdesk }) => {
  const { app, page, vault } = await hackdesk({ vault: { 'Alpha.md': '# Alpha\n\nAlpha body' } });
  await expect(page.getByRole('treeitem', { name: /^Alpha\b/ })).toBeVisible();
  await runCommand(page, 'New Note');
  await editor(page).fill('# Plan\n\nPlan body');
  // The new window opens the tabs as they were last stored.
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage)
    .some(([key, value]) => key.startsWith('hackdesk_note_workspace:') && value.includes('"kind":"draft"')))).toBe(true);
  const second = await openSecondWindow(app, page);
  await expect(editor(second)).toContainText('Plan body');
  await typeAtEnd(second, ' two');
  await expect(editor(page)).toContainText('Plan body two');

  await page.bringToFront();
  await editor(page).click();
  await page.keyboard.press(`${primary}+s`);
  await expect(tabState(second, 'Plan')).toHaveAttribute('data-sync-state', 'saved');
  await typeAtEnd(second, ' three');
  await expect(editor(page)).toContainText('Plan body two three');
  await second.keyboard.press(`${primary}+s`);
  await expect(tabState(page, 'Plan')).toHaveAttribute('data-sync-state', 'saved');
  expect(await readFile(join(vault, 'Plan.md'), 'utf8')).toBe('# Plan\n\nPlan body two three');
});
