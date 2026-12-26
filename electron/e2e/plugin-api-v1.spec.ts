import type { Page } from '@playwright/test';
import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, openPluginsPage, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { turnOnPlugin } from './fixtures/user-plugins';

// These run plugins that stand for the ones people have written: scripts/fixtures/plugin-api-v1/README.md.
const samples = join(import.meta.dirname, '../../scripts/fixtures/plugin-api-v1');
const install = ({ home }: HackDesk, id: string) => cp(join(samples, id), join(home, '.hackdesk/plugins', id), { recursive: true });
const readStored = async ({ home }: HackDesk, id: string) => (
  JSON.parse(await readFile(join(home, '.hackdesk/plugin-data', `${id}.json`), 'utf8')) as { storage: Record<string, unknown> }
).storage;

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const row = (page: Page, title: string) => page.getByRole('treeitem', { name: new RegExp(`^${title}\\b`) });
const saved = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}\\b`) }).locator('[data-sync-state="saved"]');

async function close(page: Page, settings: Awaited<ReturnType<typeof openPluginsPage>>) {
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

const ALPHA = '---\ntags: one\n---\n\n# Alpha\n\n- [ ] Call\n\n```sample big\nbars\n```\n\n```sample\nwrong\n```\n\nBuy milk. See [Trip](./Plans/Trip.md).\n';

test('a plugin written for v1 works in a window', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Alpha.md': ALPHA, 'Plans/Trip.md': '# Trip\n\nBack to [Alpha](../Alpha.md).\n' } });
  const { page, vault } = desk;
  await Promise.all([install(desk, 'sample.window'), install(desk, 'sample.guest')]);
  await turnOnPlugin(desk, 'Sample Window');
  await turnOnPlugin(desk, 'Sample Guest');
  await expect(page.locator('body')).toHaveAttribute('data-sample-guest', 'started');
  await runCommand(page, 'Sample Go');
  await expect(page.getByRole('button', { name: 'On Trip' })).toBeVisible();
  await row(page, 'Alpha').dblclick();
  await expect(editor(page)).toContainText('Call');

  // Fences, the status line and Note Details.
  await expect(page.locator('.sample-box')).toHaveText('Drawn: bars, big, true');
  await expect(editor(page)).toContainText('This sample is wrong.');
  await expect(page.getByRole('button', { name: 'On Alpha' })).toBeVisible();
  await expect(page.locator('[data-sample-portal]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Expand note details' }).click();
  await page.getByRole('button', { name: /^Sample Section/ }).first().click();
  await expect(page.getByText(/^About vault:.*Alpha\.md$/)).toBeVisible();
  await expect(page.getByText(/^Sample Section \(7\)/).first()).toBeVisible();

  // What a plugin reads.
  const settings = await openPluginsPage(desk);
  await settings.getByLabel('Sample count').fill('5');
  await close(page, settings);
  await runCommand(page, 'Sample Report');
  await expect(page.getByText('Hello all')).toBeVisible();
  await expect.poll(() => readStored(desk, 'sample.window')).toHaveProperty('report');
  const uri = expect.stringMatching(/^vault:\/\/.*Alpha\.md$/) as unknown as string;
  const trip = { uri: expect.stringMatching(/^vault:\/\/.*Trip\.md$/) as unknown as string, title: 'Trip', workspace: 'vault' };
  const { report } = await readStored(desk, 'sample.window') as { report: { folders: { id: string; title: string }[]; changes: Record<string, number> } };
  const plans = report.folders.find(({ title }) => title === 'Plans')!;
  expect(report).toMatchObject({
    isFirst: true,
    active: { uri, title: 'Alpha', text: ALPHA },
    opened: { uri, title: 'Alpha', text: ALPHA },
    yaml: 'tags: one',
    words: 2,
    change: { from: 4, to: 4, insert: 'r' },
    fuzzy: [['Beta'], 1],
    list: expect.arrayContaining([{ ...trip, folder: plans.id, type: 'note', tags: [], keywords: expect.any(Array), hasDate: true }]),
    recent: [{ uri, title: 'Alpha', workspace: 'vault' }, trip],
    backlinks: [trip],
    search: [{ title: 'Alpha', snippet: expect.stringContaining('milk') }],
    folders: [{ id: expect.any(String), title: 'Root', parent: null }, { id: plans.id, title: 'Plans', parent: null }],
    settings: [false, 5, 'Ann', 's'],
  });
  expect(report.changes.documents).toBeGreaterThan(0);
  expect(report.changes.settings).toBeGreaterThan(0);

  // Lists, and what a plugin offers another.
  await runCommand(page, 'Sample Pick');
  const list = page.getByRole('dialog', { name: 'Sample List' });
  await expect(list.getByRole('option', { name: /Third/ })).toHaveAttribute('aria-disabled', 'true');
  await list.getByRole('combobox', { name: 'Search samples' }).fill('uno');
  await list.getByRole('option', { name: /First/ }).click();
  await expect(page.getByText('Picked 1')).toBeVisible();
  await runCommand(page, 'Sample Pick');
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Went back')).toBeVisible();
  await runCommand(page, 'Sample Search');
  const search = page.getByRole('dialog', { name: 'Sample Search' });
  await search.getByRole('combobox').fill('cheese');
  await search.getByRole('option', { name: 'Say cheese' }).click();
  await expect(search).toHaveCount(0);
  await expect(page.getByText('Say cheese')).toBeVisible();
  await runCommand(page, 'Sample Greeting');
  await expect(page.getByText('Hello guest, 1 greeted, heard hi 2')).toBeVisible();

  // A view edits the note, keeps its state and goes to the editor.
  // In a narrow window Note Details covers a part of the view.
  await page.getByRole('button', { name: 'Collapse note details' }).click();
  await expect(page.getByText(/^About vault:/)).toHaveCount(0);
  await runCommand(page, 'Show Sample View');
  await page.getByRole('button', { name: 'Clicked 0 times' }).click();
  await expect(page.getByRole('button', { name: 'Clicked 1 times' })).toBeVisible();
  await page.getByRole('button', { name: 'Finish the first task' }).click();
  await expect.poll(() => readFile(join(vault, 'Alpha.md'), 'utf8')).toBe(ALPHA);
  await page.getByRole('button', { name: 'Go to the end' }).click();
  await expect(editor(page)).toContainText('Finished');
  await page.keyboard.press(`${primary}+s`);
  await expect.poll(() => readFile(join(vault, 'Alpha.md'), 'utf8')).toBe(`${ALPHA.replace('[ ]', '[x]')}\nFinished`);

  // Its key goes to the note in the folder.
  await page.keyboard.press(`${primary}+Alt+Shift+y`);
  await expect(page.getByRole('tab', { name: /^Trip\b/ })).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Plans')).toBeVisible();

  await openPluginsPage(desk);
  await settings.getByRole('switch', { name: 'Sample Window' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-sample-stopped', 'yes');
  await expect(page.locator('[data-sample-portal]')).toHaveCount(0);
});

test('a plugin written for v1 works in the background', async ({ hackdesk }) => {
  const logFile = join(await mkdtemp(join(tmpdir(), 'hackdesk-sample-')), 'sample.log');
  const desk = await hackdesk({ vault: { 'Alpha.md': '---\nstate: new\n---\n\n# Alpha\n\nAlpha body' }, env: { SAMPLE_LOG: logFile } });
  const { page, vault } = desk;
  const readLog = async () => (await readFile(logFile, 'utf8').catch(() => '')).split('\n').filter(Boolean);
  await Promise.all([install(desk, 'sample.window'), install(desk, 'sample.background')]);
  await turnOnPlugin(desk, 'Sample Window');
  await turnOnPlugin(desk, 'Sample Background');
  await row(page, 'Alpha').dblclick();
  await expect(editor(page)).toContainText('Alpha body');

  // It edits a note, and hears of one being saved.
  await runCommand(page, 'Sample Background Start');
  await expect(page.getByText('no token, from main, 1 found, ui waits')).toBeVisible();
  await expect(editor(page)).toContainText('From main, twice');
  expect(await readStored(desk, 'sample.background')).toEqual({ runs: 1 });
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(' typed');
  await page.keyboard.press(`${primary}+s`);
  await expect(saved(page, 'Alpha')).toBeVisible();
  await expect.poll(() => readFile(join(vault, 'Alpha.md'), 'utf8')).toBe('---\nstate: saved\n---\n\n# Alpha\n\nAlpha body\nFrom main, twice typed');
  await expect.poll(readLog).toEqual(['runs 1', 'waited for main', 'waited for ui', expect.stringMatching(/^saved vault Alpha \d+$/)]);

  const settings = await openPluginsPage(desk);
  await settings.getByLabel('Sample suffix').fill('done');
  await expect.poll(readLog).toContain('suffix done');
  await close(page, settings);

  // Its notes open and save, and HackDesk gives it every change to them.
  await page.getByRole('button', { name: 'Switch workspace, current: vault' }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: /^Sample Notes/ }).first().click();
  await expect(row(page, 'Box')).toBeVisible();
  await row(page, 'First').dblclick();
  await expect(editor(page)).toContainText('First body');
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(' and more');
  await page.keyboard.press(`${primary}+s`);
  await expect.poll(readLog).toContain('write first First');
  const changed = await page.evaluate(async () => {
    const { call } = window.hackdeskAPI!.providers;
    const created = await call('sample', 'create', { workspace: null, folder: 'box' }, { title: 'New', content: 'New body' });
    const outer = await call('sample', 'createFolder', null, { name: 'Outer', parent: null });
    const inner = await call('sample', 'createFolder', null, { name: 'Inner', parent: outer.id });
    const updated = await call('sample', 'updateFolder', null, inner.id, { name: 'Core' });
    await call('sample', 'moveFolder', null, inner.id, { from: outer.id, to: 'box' });
    await call('sample', 'moveNote', created.note, inner.id);
    const read = await call('sample', 'read', { provider: 'sample', workspace: null, id: 'first' });
    const notes = await call('sample', 'listNotes', null);
    await call('sample', 'deleteNote', created.note);
    await call('sample', 'deleteFolder', null, outer.id);
    return { uri: created.uri, updated, read, titles: notes.source === 'remote' ? notes.data.map(({ title }) => title) : notes, folders: await call('sample', 'listFolders', null) };
  });
  expect(changed).toMatchObject({
    uri: 'sample://note/made1',
    updated: { id: 'made3' },
    read: { title: 'First', content: '# First\n\nFirst body and more', revision: '2' },
    titles: ['First', 'New'],
    folders: { data: [{ id: 'box', name: 'Box', parentId: null }, { id: 'made3', name: 'Core', parentId: 'box' }] },
  });
  expect((await readLog()).filter((line) => /made/.test(line))).toEqual([
    'create made1 New in box', 'createFolder made2 Outer in null', 'createFolder made3 Inner in made2', 'updateFolder made3 Core',
    'moveFolder made3 to box', 'moveNote made1 to made3', 'delete made1', 'deleteFolder made2',
  ]);

  await openPluginsPage(desk);
  await settings.getByRole('switch', { name: 'Sample Background' }).click();
  await expect.poll(readLog).toContain('stopped');
});
