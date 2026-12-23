import type { ElectronApplication, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { readUnsavedTexts } from './fixtures/unsaved-notes';

const HACKMD = {
  settings: { hackmdApiToken: 'fake-hackmd-token' },
  fakeHackmd: true,
  hackmdNotes: [{ id: 'note-alpha', title: 'Alpha', content: '# Alpha\n\nAlpha body' }],
};

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const tab = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}\\b`) });
const save = (page: Page) => page.keyboard.press(`${primary}+s`);
const mainWindows = (app: ElectronApplication) => app.windows().filter((page) => page.url().includes('#/electron'));

async function openNote(page: Page, title: string) {
  await page.getByRole('treeitem', { name: new RegExp(`^${title}\\b`) }).dblclick();
  await expect(editor(page)).toContainText(`${title} body`);
}

async function openInSecondWindow({ app, page }: HackDesk, title: string) {
  await runCommand(page, 'New Window');
  await expect.poll(() => mainWindows(app).length).toBe(2);
  const other = mainWindows(app).find((candidate) => candidate !== page)!;
  await openNote(other, title);
  return other;
}

async function type(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(text);
}

const onHackmd = async (home: string) => (JSON.parse(await readFile(join(home, 'fake-hackmd.json'), 'utf8')) as {
  notes: { title: string; content: string }[];
}).notes.map(({ title, content }) => [title, content]);

const requested = async ({ hackmdRequests }: HackDesk, method: string) => (await hackmdRequests()).filter((request) => request.method === method).length;

test('a slow save never puts an older text over a newer one', async ({ hackdesk }) => {
  const desk = await hackdesk(HACKMD);
  const { page, home, setHackmdFaults } = desk;
  await openNote(page, 'Alpha');
  const other = await openInSecondWindow(desk, 'Alpha');
  await setHackmdFaults({ delayPatchMs: { 'note-alpha': 3_000 } });
  await type(page, ' one');
  await save(page);
  await expect.poll(() => requested(desk, 'PATCH')).toBe(1);
  await setHackmdFaults({});
  await type(other, ' two');
  await save(other);
  await expect.poll(() => onHackmd(home), { timeout: 15_000 }).toEqual([['Alpha', '# Alpha\n\nAlpha body one two']]);
  await expect.poll(() => readUnsavedTexts(home)).toEqual([]);
  for (const window of [page, other]) {
    await expect(editor(window)).toContainText('Alpha body one two');
    await expect(tab(window, 'Alpha').locator('[data-sync-state="saved"]')).toBeVisible();
  }
  expect(await requested(desk, 'PATCH')).toBe(2);
});

test('two windows can save a file at the same time', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Alpha.md': '# Alpha\n\nAlpha body' } });
  const { page, home, vault } = desk;
  await openNote(page, 'Alpha');
  const other = await openInSecondWindow(desk, 'Alpha');
  await editor(other).click();
  for (const text of [' one', ' two', ' three']) {
    await type(page, text);
    await expect(editor(other)).toContainText(text);
    await Promise.all([save(page), save(other)]);
    await expect.poll(() => readUnsavedTexts(home)).toEqual([]);
    for (const window of [page, other]) {
      await expect(tab(window, 'Alpha').locator('[data-sync-state="saved"]')).toBeVisible();
      await expect(window.getByText('Save failed')).toHaveCount(0);
    }
  }
  expect(await readFile(join(vault, 'Alpha.md'), 'utf8')).toBe('# Alpha\n\nAlpha body one two three');
});

test('a new note is made once, also when its window reloads before HackMD answers', async ({ hackdesk }) => {
  const desk = await hackdesk(HACKMD);
  const { app, page, home, setHackmdFaults } = desk;
  await expect(page.getByRole('treeitem', { name: /^Alpha\b/ })).toBeVisible();
  await setHackmdFaults({ delayAnswerMs: { POST: 4_000 } });
  await runCommand(page, 'New Note');
  await editor(page).fill('# Plan\n\nPlan body');
  await save(page);
  await expect.poll(() => requested(desk, 'POST')).toBe(1);
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.reload(); });
  await expect(tab(page, 'Plan')).toBeVisible({ timeout: 15_000 });
  await expect(editor(page)).toContainText('Plan body');
  await expect.poll(() => readUnsavedTexts(home)).toEqual([]);
  await type(page, ' more');
  await save(page);
  await expect.poll(async () => (await onHackmd(home)).filter(([title]) => title === 'Plan')).toEqual([['Plan', '# Plan\n\nPlan body more']]);
  expect(await requested(desk, 'POST')).toBe(1);
});

test('quitting waits for a save, with everything typed until then', async ({ hackdesk }) => {
  const desk = await hackdesk(HACKMD);
  await openNote(desk.page, 'Alpha');
  await desk.setHackmdFaults({ delayPatchMs: { 'note-alpha': 2_000 } });
  await type(desk.page, ' and the last words');
  await save(desk.page);
  await expect.poll(() => requested(desk, 'PATCH')).toBe(1);
  const next = await desk.restart();
  expect(await onHackmd(next.home)).toEqual([['Alpha', '# Alpha\n\nAlpha body and the last words']]);
  await expect(editor(next.page)).toContainText('Alpha body and the last words');
  expect(await readUnsavedTexts(next.home)).toEqual([]);
});
