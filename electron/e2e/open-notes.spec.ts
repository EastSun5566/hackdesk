import type { Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, test, type HackDesk } from './fixtures/hackdesk';
import { readUnsavedTexts } from './fixtures/unsaved-notes';
import { turnOnMainPlugin } from './fixtures/user-plugins';

const BODY = '# Alpha\n\nAlpha body';

/** A plugin that does what it is told over a local server: it opens a note, waits when asked to, and edits it. */
const editorPlugin = (home: string) => `
  import { createServer } from 'node:http';
  import { writeFile } from 'node:fs/promises';
  export default definePlugin((hd) => {
    hd.documents.onDidSave((note) => { console.log('saved', note.uri); });
    const server = createServer(async (request, response) => {
      try {
        const { uri, append } = JSON.parse(Buffer.concat(await request.toArray()).toString());
        let note = await hd.documents.open(uri);
        for (const insert of append ?? []) note = await note.edit({ from: note.text.length, insert });
        response.end(JSON.stringify({ title: note.title, text: note.text }));
      } catch (error) {
        response.end(JSON.stringify({ error: error.message }));
      }
    });
    server.listen(0, '127.0.0.1', () => writeFile(${JSON.stringify(join(home, 'port'))}, String(server.address().port)));
  });`;

async function startPlugin(desk: HackDesk) {
  await turnOnMainPlugin(desk, 'me.editor', 'Editor', editorPlugin(desk.home));
  const portFile = join(desk.home, 'port');
  await expect.poll(() => readFile(portFile, 'utf8').catch(() => '')).toMatch(/^\d+$/);
  const port = await readFile(portFile, 'utf8');
  return async (uri: string, ...append: string[]) => (
    await fetch(`http://127.0.0.1:${port}`, { method: 'POST', body: JSON.stringify({ uri, append }) })
  ).json() as Promise<{ title?: string; text?: string; error?: string }>;
}

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const savedTab = (page: Page) => page.getByRole('tab', { name: /^Alpha\b/ }).locator('[data-sync-state="saved"]');

async function openNote(page: Page) {
  await page.getByRole('treeitem', { name: /^Alpha\b/ }).dblclick();
  await expect(editor(page)).toContainText('Alpha body');
}

async function type(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(text);
}

test('a plugin edits a file that no tab shows, one that a tab shows, and one with unsaved changes', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Alpha.md': BODY } });
  const { page, home, vault } = desk;
  const read = (name: string) => readFile(join(vault, name), 'utf8');
  const append = await startPlugin(desk);
  const { vaultId } = JSON.parse(await readFile(join(vault, '.hackdesk/manifest.json'), 'utf8')) as { vaultId: string };
  const alpha = `vault://${vaultId}/Alpha.md`;

  // HackDesk opens the only note it finds as it starts, so this one comes later.
  await writeFile(join(vault, 'Beta.md'), 'Beta');
  expect(await append(`vault://${vaultId}/Beta.md`, ' one', ' two')).toEqual({ title: 'Beta', text: 'Beta one two' });
  expect(await read('Beta.md')).toBe('Beta one two');
  await expect(page.getByRole('tab', { name: /^Beta\b/ })).toHaveCount(0);

  await openNote(page);
  await append(alpha, ' one');
  await expect(editor(page)).toContainText('Alpha body one');
  expect(await read('Alpha.md')).toBe(`${BODY} one`);
  expect(await readUnsavedTexts(home)).toEqual([]);

  // Now the user has something to save, and the plugin leaves that to them.
  await type(page, ' two');
  await expect.poll(() => readUnsavedTexts(home)).toEqual([`${BODY} one two`]);
  expect(await append(alpha, ' three')).toEqual({ title: 'Alpha', text: `${BODY} one two three` });
  await expect(editor(page)).toContainText('Alpha body one two three');
  expect(await read('Alpha.md')).toBe(`${BODY} one`);
  await page.keyboard.press(`${primary}+s`);
  await expect.poll(() => read('Alpha.md')).toBe(`${BODY} one two three`);
  await expect(savedTab(page)).toBeVisible();

  // Someone else can write the file too.
  await writeFile(join(vault, 'Beta.md'), 'Other');
  expect(await append(`vault://${vaultId}/Beta.md`, '!')).toMatchObject({ text: 'Other!' });
  expect(await append(`vault://${vaultId}/Gone.md`)).toEqual({ error: `There is no note at vault://${vaultId}/Gone.md.` });
});

test('a plugin edits a note on HackMD, and an open tab follows', async ({ hackdesk }) => {
  const desk = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'note-alpha', title: 'Alpha', content: BODY }],
  });
  const { page, home } = desk;
  const onHackmd = async () => (JSON.parse(await readFile(join(home, 'fake-hackmd.json'), 'utf8')) as { notes: { content: string }[] }).notes[0].content;
  const append = await startPlugin(desk);
  const uri = 'hackmd://note/note-alpha';
  expect(await append(uri, ' one')).toEqual({ title: 'Alpha', text: `${BODY} one` });
  expect(await onHackmd()).toBe(`${BODY} one`);

  await openNote(page);
  await append(uri, ' two');
  await expect(editor(page)).toContainText('Alpha body one two');
  await type(page, ' three');
  await expect(editor(page)).toContainText('Alpha body one two three');
  await page.keyboard.press(`${primary}+s`);
  await expect.poll(onHackmd).toBe(`${BODY} one two three`);
  await expect(savedTab(page)).toBeVisible();
  expect(await readUnsavedTexts(home)).toEqual([]);
});
