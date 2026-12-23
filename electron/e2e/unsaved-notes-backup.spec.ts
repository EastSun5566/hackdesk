import type { Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { readUnsavedNotes, readUnsavedTexts, unsavedNotesFolder } from './fixtures/unsaved-notes';

const vault = { 'Alpha.md': '# Alpha\n\nAlpha body', 'Beta.md': '# Beta\n\nBeta body' };
const alpha = (text: string) => `${vault['Alpha.md']}${text}`;
const beta = (text: string) => `${vault['Beta.md']}${text}`;

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');

async function typeInto(page: Page, title: string, text: string, delay = 0) {
  await page.getByRole('treeitem', { name: title, exact: true }).dblclick();
  await expect(editor(page)).toContainText(`${title} body`);
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(text, { delay });
}

const windowsOf = ({ app }: HackDesk) => app.windows().filter((window) => window.url().includes('#/electron'));

async function openWindow(desk: HackDesk) {
  const before = windowsOf(desk);
  await runCommand(desk.page, 'New Window');
  await expect.poll(() => windowsOf(desk).length).toBe(before.length + 1);
  return windowsOf(desk).find((window) => !before.includes(window))!;
}

test('two windows that edit different notes keep both through a crash', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault });
  await typeInto(desk.page, 'Alpha', ' one');
  const second = await openWindow(desk);
  await expect(editor(second)).toContainText('Alpha body one');
  await typeInto(desk.page, 'Beta', ' two');
  // The second window has no tab for Beta, and stores its tabs last.
  await editor(second).click();
  await second.keyboard.press(`${primary}+End`);
  await second.keyboard.type(' more');
  await expect.poll(() => readUnsavedTexts(desk.home)).toEqual([alpha(' one more'), beta(' two')]);

  const { page, home } = await desk.crash();
  await expect(page.getByRole('tab', { name: /^Alpha\b/ })).toHaveCount(1);
  await page.getByRole('tab', { name: /^Beta\b/ }).click();
  await expect(editor(page)).toContainText('Beta body two');
  await page.getByRole('tab', { name: /^Alpha\b/ }).click();
  await expect(editor(page)).toContainText('Alpha body one more');
  expect(await readUnsavedTexts(home)).toEqual([alpha(' one more'), beta(' two')]);
});

test('typing without a pause is kept, except for the last moment', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault });
  await typeInto(desk.page, 'Alpha', ` ${'x'.repeat(40)}`, 60);
  const { page } = await desk.crash();
  await expect(editor(page)).toContainText('Alpha body xxxxxxxxxxxxxxx');
});

test('what is typed is on disk within a second, and there after a crash', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault });
  await typeInto(desk.page, 'Alpha', ' one');
  await expect.poll(() => readUnsavedTexts(desk.home), { timeout: 1000 }).toEqual([alpha(' one')]);
  const { page } = await desk.crash();
  await expect(editor(page)).toContainText('Alpha body one');
});

test('a window that closes leaves its unsaved text for the next one', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault });
  const second = await openWindow(desk);
  await typeInto(second, 'Beta', ' two');
  await expect.poll(() => readUnsavedTexts(desk.home)).toEqual([beta(' two')]);
  await second.close();
  await expect.poll(() => windowsOf(desk).length).toBe(1);
  expect(await readUnsavedTexts(desk.home)).toEqual([beta(' two')]);
  const third = await openWindow(desk);
  await expect(third.getByRole('tab', { name: /^Beta\b/ })).toHaveCount(1);
  await third.getByRole('tab', { name: /^Beta\b/ }).click();
  await expect(editor(third)).toContainText('Beta body two');
  // Once saved, nothing is left of it.
  await third.keyboard.press(`${primary}+s`);
  await expect.poll(() => readFile(join(desk.vault, 'Beta.md'), 'utf8')).toBe(beta(' two'));
  await expect.poll(() => readUnsavedTexts(desk.home)).toEqual([]);
});

test('text kept by an earlier version moves over once', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault });
  await typeInto(desk.page, 'Alpha', ' one');
  await expect.poll(() => readUnsavedTexts(desk.home)).toEqual([alpha(' one')]);
  const [{ scopeKey, details }] = await readUnsavedNotes(desk.home);
  const storageKey = `hackdesk_note_workspace:${scopeKey}`;
  await desk.page.keyboard.press(`${primary}+z`);
  await expect.poll(() => readUnsavedTexts(desk.home)).toEqual([]);
  await desk.page.evaluate(({ storageKey, draft }) => {
    const layout = JSON.parse(localStorage.getItem(storageKey)!);
    const { activeTabId } = layout.panes[0];
    localStorage.setItem(storageKey, JSON.stringify({ ...layout, drafts: { [activeTabId]: draft } }));
    // This page may not store its own tabs over it as it goes.
    Storage.prototype.setItem = () => undefined;
  }, { storageKey, draft: { ...details, content: alpha(' before') } });
  await desk.page.reload();
  await expect(editor(desk.page)).toContainText('Alpha body before');
  await expect.poll(() => readUnsavedTexts(desk.home)).toEqual([alpha(' before')]);
  await expect.poll(() => desk.page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).drafts, storageKey)).toEqual({});
  const { page, home } = await desk.restart();
  await expect(editor(page)).toContainText('Alpha body before');
  await expect(page.getByRole('tab', { name: /^Alpha\b/ })).toHaveCount(1);
  expect(await readUnsavedTexts(home)).toEqual([alpha(' before')]);
});

test('starts when a kept note is damaged, and puts it aside', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault });
  await typeInto(desk.page, 'Alpha', ' one');
  await expect.poll(() => readUnsavedTexts(desk.home)).toEqual([alpha(' one')]);
  await writeFile(join(unsavedNotesFolder(desk.home), 'damaged.json'), '{');
  const { page, home } = await desk.crash();
  await expect(editor(page)).toContainText('Alpha body one');
  expect(await readFile(join(unsavedNotesFolder(home), 'damaged.damaged'), 'utf8')).toBe('{');
});
