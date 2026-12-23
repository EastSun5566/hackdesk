import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, openPluginsPage, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { readUnsavedTexts } from './fixtures/unsaved-notes';
import { turnOnMainPlugin } from './fixtures/user-plugins';

const NOTE = '---\nupdated: never\n---\n\n# Alpha\n\nAlpha body';
const HACKMD = {
  settings: { hackmdApiToken: 'fake-hackmd-token' },
  fakeHackmd: true,
  hackmdNotes: [{ id: 'note-alpha', title: 'Alpha', content: NOTE }],
};

/** Counts the saves in the front matter, and keeps a list of what was saved. `wait` comes before it answers. */
const counter = (home: string, wait = '') => `
  import { appendFile } from 'node:fs/promises';
  export default definePlugin((hd) => {
    let saves = 0;
    hd.documents.onWillSave(async (note) => {
      const line = /^updated: (.*)$/m.exec(note.text);
      saves += 1;
      ${wait}
      if (!line) return { from: note.text.length, insert: '\\n\\nFrom ' + note.uri.split(':')[0] };
      return { from: line.index + 9, to: line.index + line[0].length, insert: 'save ' + saves };
    });
    hd.documents.onDidSave((note) => appendFile(${JSON.stringify(join(home, 'saved.jsonl'))}, JSON.stringify(note) + '\\n'));
  });`;

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const save = (page: Page) => page.keyboard.press(`${primary}+s`);
const savedTab = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}\\b`) }).locator('[data-sync-state="saved"]');
const readTold = async ({ home }: HackDesk) => (await readFile(join(home, 'saved.jsonl'), 'utf8').catch(() => ''))
  .split('\n').filter(Boolean).map((line) => JSON.parse(line) as { uri: string; title: string; text: string });

async function openNote(page: Page) {
  await page.getByRole('treeitem', { name: /^Alpha\b/ }).dblclick();
  await expect(editor(page)).toContainText('Alpha body');
}

async function type(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(text);
}

test('a plugin changes a note as it is saved, in the file and every window', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Alpha.md': NOTE } });
  const { app, page, home, vault } = desk;
  const readNote = () => readFile(join(vault, 'Alpha.md'), 'utf8');
  await turnOnMainPlugin(desk, 'me.counter', 'Counter', counter(home));
  await openNote(page);
  await runCommand(page, 'New Window');
  const mainWindows = () => app.windows().filter((window) => window.url().includes('#/electron'));
  await expect.poll(() => mainWindows().length).toBe(2);
  const other = mainWindows().find((window) => window !== page)!;
  await openNote(other);

  await type(page, ' one');
  await save(page);
  await expect.poll(readNote).toBe(`${NOTE.replace('never', 'save 1')} one`);
  for (const window of [page, other]) {
    await expect(editor(window)).toContainText('updated: save 1');
    await expect(savedTab(window, 'Alpha')).toBeVisible();
  }
  await expect.poll(() => readTold(desk)).toEqual([{ uri: expect.stringMatching(/^vault:\/\/[^/]+\/Alpha\.md$/), title: 'Alpha', text: await readNote() }]);
  expect(await readUnsavedTexts(home)).toEqual([]);

  // Saving again with nothing to save changes nothing, and undo takes back only what the user typed.
  await save(page);
  await editor(page).click();
  await page.keyboard.press(`${primary}+z`);
  await expect(editor(page)).not.toContainText('one');
  await expect(editor(page)).toContainText('updated: save 1');
  await save(page);
  await expect.poll(readNote).toBe(NOTE.replace('never', 'save 2'));
});

test('a plugin changes a new note, and hears where it was saved', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Alpha.md': NOTE } });
  const { page, home, vault } = desk;
  await turnOnMainPlugin(desk, 'me.counter', 'Counter', counter(home));
  await runCommand(page, 'New Note');
  await editor(page).fill('# Plan\n\nPlan body');
  await save(page);
  await expect(savedTab(page, 'Plan')).toBeVisible();
  await expect(editor(page)).toContainText('From draft');
  expect(await readFile(join(vault, 'Plan.md'), 'utf8')).toBe('# Plan\n\nPlan body\n\nFrom draft');
  await expect.poll(() => readTold(desk)).toMatchObject([{ uri: expect.stringMatching(/^vault:\/\/[^/]+\/Plan\.md$/), title: 'Plan' }]);
});

test('the plugin in the docs keeps the date of a note', async ({ hackdesk }) => {
  // Git checks the file out with CRLF on Windows.
  const docs = (await readFile(join(import.meta.dirname, '../../docs/plugin-api.md'), 'utf8')).replaceAll('\r\n', '\n');
  const [, example] = docs.split('## When a note is saved')[1].split('```ts\n')[1].split('```')[0].split(/^import .*\n/m);
  const desk = await hackdesk({ vault: { 'Alpha.md': NOTE } });
  await turnOnMainPlugin(desk, 'me.updated', 'Updated', `import { splitFrontMatter } from '@hackdesk/plugin/main';\n${example}`);
  await openNote(desk.page);
  await type(desk.page, ' one');
  await save(desk.page);
  await expect.poll(() => readFile(join(desk.vault, 'Alpha.md'), 'utf8')).toMatch(/^---\nupdated: \d{4}-\d\d-\d\d\n---\n\n# Alpha\n\nAlpha body one$/);
});

test('typing goes on while a plugin works, and quitting waits for it', async ({ hackdesk }) => {
  const desk = await hackdesk(HACKMD);
  const { page, home } = desk;
  const onHackmd = async () => (JSON.parse(await readFile(join(home, 'fake-hackmd.json'), 'utf8')) as { notes: { content: string }[] }).notes[0].content;
  await turnOnMainPlugin(desk, 'me.counter', 'Counter', counter(home, 'await new Promise((resolve) => setTimeout(resolve, 1_500));'));
  await openNote(page);
  await type(page, ' one');
  await save(page);
  await page.keyboard.type(' two');
  await expect.poll(onHackmd).toBe(`${NOTE.replace('never', 'save 1')} one two`);
  await expect(savedTab(page, 'Alpha')).toBeVisible();
  await expect(editor(page)).toContainText('Alpha body one two');

  await page.keyboard.type(' three');
  await save(page);
  await expect(page.getByRole('tab', { name: /^Alpha\b/ }).locator('[data-sync-state="saving"]')).toBeVisible();
  const next = await desk.restart();
  expect(await onHackmd()).toBe(`${NOTE.replace('never', 'save 2')} one two three`);
  await expect(editor(next.page)).toContainText('Alpha body one two three');
  expect(await readUnsavedTexts(home)).toEqual([]);
});

test('a plugin that hangs does not stop a save, and is not asked any more', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Alpha.md': NOTE } });
  const { page, vault } = desk;
  const readNote = () => readFile(join(vault, 'Alpha.md'), 'utf8');
  await turnOnMainPlugin(desk, 'me.stuck', 'Stuck', 'export default definePlugin((hd) => { hd.documents.onWillSave(() => new Promise(() => undefined)); });');
  await openNote(page);
  let text = NOTE;
  for (const word of [' one', ' two', ' three']) {
    await type(page, word);
    await save(page);
    text += word;
    await expect.poll(readNote).toBe(text);
    await expect(savedTab(page, 'Alpha')).toBeVisible();
  }
  const settings = await openPluginsPage(desk);
  await expect(settings.getByRole('listitem').filter({ hasText: 'Stuck' }).getByRole('alert')).toContainText('Notes are now saved without it.');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await type(page, ' four');
  const start = Date.now();
  await save(page);
  await expect.poll(readNote, { intervals: [50] }).toBe(`${text} four`);
  expect(Date.now() - start).toBeLessThan(1_900);
});
