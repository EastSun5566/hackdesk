import type { ElectronApplication, Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { expect, openPluginsPage, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { turnOnPlugin, writePluginFiles } from './fixtures/user-plugins';

/** Keeps its notes as files in a folder of the test's home, where the test changes them too. */
const getMain = (home: string, changes: string) => `
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { definePlugin } from '@hackdesk/plugin/main';

const root = ${JSON.stringify(join(home, 'box'))};
const getFile = (id: string) => join(root, id + '.md');
const getRevision = (text: string) => createHash('sha1').update(text).digest('hex');
const getTitle = (id: string) => id.split('/').at(-1)!;
const read = async (id: string) => {
  const text = await readFile(getFile(id), 'utf8').catch(() => null);
  return text === null ? null : { title: getTitle(id), text, revision: getRevision(text) };
};

export default definePlugin((hd) => {
  hd.providers.register('box', {
    async list() {
      const entries = await readdir(root, { withFileTypes: true, recursive: true });
      const paths = entries.map((entry) => ({ entry, path: join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll('\\\\', '/') }));
      return {
        notes: paths.filter(({ entry }) => entry.isFile()).map(({ path }) => {
          const id = path.replace(/\\.md$/, '');
          return { id, title: getTitle(id), folder: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : null };
        }),
        folders: paths.filter(({ entry }) => entry.isDirectory()).map(({ path }) => ({ id: path, title: getTitle(path), parent: null })),
      };
    },
    read,
    async write(id, { text, revision }) {
      if (text.includes('refuse me')) throw new Error('The box is full.');
      const saved = await read(id);
      if (revision !== undefined && saved?.revision !== revision) return null;
      await writeFile(getFile(id), text);
      return { revision: getRevision(text) };
    },
    ${changes}
  });
});`;

const CHANGES = `
    async create({ title, text, folder }) {
      const id = folder ? folder + '/' + title : title;
      await writeFile(getFile(id), text);
      return { id, revision: getRevision(text) };
    },
    delete: (id) => rm(getFile(id)),
    async createFolder({ title }) {
      await mkdir(join(root, title));
      return { id: title };
    },`;

async function writeBox(home: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(home, 'box', path)), { recursive: true });
    await writeFile(join(home, 'box', path), text);
  }
}

async function installBox(desk: HackDesk, changes = '') {
  await writeBox(desk.home, { 'Alpha.md': '# Alpha\n\nAlpha body', 'Work/Beta.md': '# Beta\n\nBeta body' });
  await writePluginFiles(desk.home, 'me.box', {
    'plugin.json': JSON.stringify({ id: 'me.box', version: '0.1.0', api: '1', title: 'Box Plugin', permissions: ['background'], contributes: { providers: [{ scheme: 'box', title: 'Box' }] } }),
    'main.ts': getMain(desk.home, changes),
  });
  await turnOnPlugin(desk, 'Box Plugin');
}

const readBox = (home: string, path: string) => readFile(join(home, 'box', path), 'utf8');
const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const row = (page: Page, title: string) => page.getByRole('treeitem', { name: new RegExp(`^${title}\\b`) });
const tab = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}\\b`) });
const tabState = (page: Page, title: string) => tab(page, title).locator('[data-sync-state]');
const switcher = (page: Page, current: string) => page.getByRole('button', { name: `Switch workspace, current: ${current}` });
const mainWindows = (app: ElectronApplication) => app.windows().filter((page) => page.url().includes('#/electron'));

async function openWorkspace(page: Page, from: string, to: string) {
  await switcher(page, from).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: new RegExp(`^${to}`) }).first().click();
  await expect(switcher(page, to)).toBeVisible();
}

async function openNote(page: Page, title: string) {
  await row(page, title).dblclick();
  await expect(tab(page, title)).toHaveAttribute('aria-selected', 'true');
  await expect(editor(page)).toContainText(`${title} body`);
}

async function typeAtEnd(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press(`${primary}+${process.platform === 'darwin' ? 'ArrowDown' : 'End'}`);
  await page.keyboard.type(text);
}

const save = (page: Page) => page.keyboard.press(`${primary}+s`);

/** Turns the plugin on or off in Settings, once the user has allowed it. */
async function switchBox({ page }: Pick<HackDesk, 'page'>, on: boolean) {
  const settings = await openPluginsPage({ page });
  await settings.getByRole('switch', { name: 'Box Plugin' }).click();
  await expect(settings.getByRole('switch', { name: 'Box Plugin' })).toBeChecked({ checked: on });
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

/** A new note, once it has the keyboard. */
async function startNote(page: Page) {
  await runCommand(page, 'New Note');
  await expect(page.getByRole('tab', { name: /^Untitled/ })).toHaveAttribute('aria-selected', 'true');
  await expect(editor(page)).toBeFocused();
}

test('the notes of a plugin open, change and save like any other', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' } });
  const { page, home } = desk;
  await installBox(desk);
  await openWorkspace(page, 'vault', 'Box');
  await openNote(page, 'Alpha');
  await typeAtEnd(page, ' one');
  await save(page);
  await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');
  expect(await readBox(home, 'Alpha.md')).toBe('# Alpha\n\nAlpha body one');
  // The saved note is the one to go on from.
  await typeAtEnd(page, ' two');
  await save(page);
  await expect.poll(() => readBox(home, 'Alpha.md')).toBe('# Alpha\n\nAlpha body one two');
  await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');

  // The plugin's own error, and the text is still there to save again.
  await typeAtEnd(page, ' refuse me');
  await save(page);
  await expect(page.getByText('The box is full.').first()).toBeVisible();
  await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'save_failed');
  for (let i = 0; i < ' refuse me'.length; i += 1) await page.keyboard.press('Backspace');

  // Changed elsewhere: the user decides.
  await writeBox(home, { 'Alpha.md': '# Alpha\n\nChanged elsewhere' });
  await typeAtEnd(page, ' three');
  await save(page);
  await expect(page.getByText('This note changed on Box. Your draft is still open.')).toBeVisible();
  await expect(editor(page)).toContainText('Alpha body one two three');
  expect(await readBox(home, 'Alpha.md')).toBe('# Alpha\n\nChanged elsewhere');

  // Another workspace and back, then after a restart.
  await openWorkspace(page, 'Box', 'vault');
  await expect(row(page, 'Local')).toBeVisible();
  await openWorkspace(page, 'vault', 'Box');
  await expect(editor(page)).toContainText('Alpha body one two three');
  const { page: restarted } = await desk.restart();
  await expect(switcher(restarted, 'Box')).toBeVisible();
  await expect(row(restarted, 'Alpha')).toBeVisible();
  await expect(editor(restarted)).toContainText('Alpha body one two three');
});

test('a workspace of a plugin offers only what the plugin can do', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' } });
  const { page, home } = desk;
  await installBox(desk);
  await openWorkspace(page, 'vault', 'Box');
  await openNote(page, 'Alpha');
  const root = page.getByRole('treeitem', { name: 'Box', exact: true });
  await root.hover();
  await expect(page.getByRole('button', { name: 'New Note', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New Folder', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('sidebar-destinations')).toHaveCount(0);
  await row(page, 'Alpha').click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText(['Copy Content', 'Export Markdown', 'Rename']);
  await page.keyboard.press('Escape');
  await row(page, 'Work').click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveCount(0);

  // The same plugin, once it can do more.
  await writePluginFiles(home, 'me.box', { 'main.ts': getMain(home, CHANGES) });
  const settings = await openPluginsPage(desk);
  await settings.getByRole('button', { name: 'Reload Box Plugin' }).click();
  await expect(settings.getByText('Files changed')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await root.hover();
  await expect(page.getByRole('button', { name: 'New Note', exact: true })).toBeVisible();
  await startNote(page);
  await page.keyboard.type('Gamma\n\nGamma body');
  await save(page);
  await expect(row(page, 'Gamma')).toBeVisible();
  await expect.poll(() => readBox(home, 'Gamma.md')).toContain('Gamma body');
  await expect(tabState(page, 'Gamma')).toHaveAttribute('data-sync-state', 'saved');

  await row(page, 'Gamma').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Box');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(row(page, 'Gamma')).toHaveCount(0);
  await expect(readBox(home, 'Gamma.md')).rejects.toThrow('ENOENT');
});

test('a note of a plugin renamed with unsaved text keeps its new title when saved', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' } });
  const { page, home } = desk;
  await writeBox(home, { 'note.json': JSON.stringify({ title: 'Plan', text: 'Plan body', revision: '1' }) });
  await writePluginFiles(home, 'me.box', {
    'plugin.json': JSON.stringify({ id: 'me.box', version: '0.1.0', api: '1', title: 'Box Plugin', permissions: ['background'], contributes: { providers: [{ scheme: 'box', title: 'Box' }] } }),
    'main.ts': `
import { readFile, writeFile } from 'node:fs/promises';
import { definePlugin } from '@hackdesk/plugin/main';

const file = ${JSON.stringify(join(home, 'box', 'note.json'))};
const read = async () => JSON.parse(await readFile(file, 'utf8'));

export default definePlugin((hd) => {
  hd.providers.register('box', {
    list: async () => ({ notes: [{ id: 'note', title: (await read()).title }] }),
    read,
    async write(id, { title, text, revision }) {
      const saved = await read();
      if (revision !== saved.revision) return null;
      const next = String(Number(saved.revision) + 1);
      await writeFile(file, JSON.stringify({ title, text, revision: next }));
      return { revision: next };
    },
  });
});`,
  });
  await turnOnPlugin(desk, 'Box Plugin');
  await openWorkspace(page, 'vault', 'Box');
  await openNote(page, 'Plan');
  await typeAtEnd(page, ' and more');
  await row(page, 'Plan').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Rename note' }).fill('Renamed');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Renamed')).toBeVisible();
  // The file is empty for a moment while the plugin writes it.
  const saved = async () => JSON.parse(await readBox(home, 'note.json') || 'null') as unknown;
  await expect.poll(saved).toEqual({ title: 'Renamed', text: 'Plan body', revision: '2' });
  // Save does nothing while the rename is still being saved.
  await expect(tabState(page, 'Plan')).toHaveAttribute('data-sync-state', 'idle');

  await editor(page).click();
  await save(page);
  await expect.poll(saved).toEqual({ title: 'Renamed', text: 'Plan body and more', revision: '3' });
  await expect(tabState(page, 'Renamed')).toHaveAttribute('data-sync-state', 'saved');
  await typeAtEnd(page, ' again');
  await save(page);
  await expect.poll(saved).toEqual({ title: 'Renamed', text: 'Plan body and more again', revision: '4' });
});

test('the notes of a plugin stay as they are while it is off', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' } });
  const { home } = desk;
  let { page } = desk;
  await installBox(desk);
  await openWorkspace(page, 'vault', 'Box');
  await openNote(page, 'Alpha');
  await typeAtEnd(page, ' unsaved');
  await switchBox(desk, false);
  await expect(page.getByText('Box is turned off')).toBeVisible();
  await expect(row(page, 'Alpha')).toHaveCount(0);
  await expect(editor(page)).toContainText('Alpha body unsaved');
  await save(page);
  await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'save_failed');
  await expect(page.getByText('No plugin that is on has notes at box://.').first()).toBeVisible();
  expect(await readBox(home, 'Alpha.md')).toBe('# Alpha\n\nAlpha body');

  // Also after a restart, when there is no saved note to show it in.
  const restarted = await desk.restart();
  page = restarted.page;
  await expect(page.getByText('Box is turned off')).toBeVisible();
  await expect(page.getByRole('tabpanel')).toContainText('Alpha body unsaved');

  await switchBox(restarted, true);
  await expect(row(page, 'Alpha')).toBeVisible();
  await expect(editor(page)).toContainText('Alpha body unsaved');
  await editor(page).click();
  await save(page);
  await expect.poll(() => readBox(home, 'Alpha.md')).toBe('# Alpha\n\nAlpha body unsaved');
});

test('two windows share a note of a plugin, and its list', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' } });
  const { app, page, home } = desk;
  await installBox(desk, CHANGES);
  await switcher(page, 'vault').click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: /^Box/ }).first().click({ modifiers: ['ControlOrMeta'] });
  await expect.poll(() => mainWindows(app).length).toBe(2);
  const second = mainWindows(app).find((candidate) => candidate !== page)!;
  await second.emulateMedia({ reducedMotion: 'reduce' });
  await openNote(second, 'Alpha');
  await openWorkspace(page, 'vault', 'Box');
  await openNote(page, 'Alpha');

  await typeAtEnd(page, ' one');
  await expect(editor(second)).toContainText('Alpha body one');
  await typeAtEnd(second, ' two');
  await save(second);
  await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');
  await typeAtEnd(page, ' three');
  await save(page);
  await expect(tabState(page, 'Alpha')).toHaveAttribute('data-sync-state', 'saved');
  expect(await readBox(home, 'Alpha.md')).toBe('# Alpha\n\nAlpha body one two three');

  await startNote(page);
  await page.keyboard.type('Gamma\n\nGamma body');
  await save(page);
  await expect(row(second, 'Gamma')).toBeVisible();
});

test('the notes of a plugin need no HackMD and no folder', async ({ hackdesk }) => {
  const desk = await hackdesk({ settings: null });
  const { page, home } = desk;
  const later = page.getByRole('button', { name: /later|skip/i });
  if (await later.isVisible().catch(() => false)) await later.click();
  await installBox(desk);
  await openWorkspace(page, 'My Workspace', 'Box');
  await openNote(page, 'Alpha');
  await typeAtEnd(page, ' one');
  await save(page);
  await expect.poll(() => readBox(home, 'Alpha.md')).toBe('# Alpha\n\nAlpha body one');
  const { page: restarted } = await desk.restart();
  await expect(switcher(restarted, 'Box')).toBeVisible();
  await expect(editor(restarted)).toContainText('Alpha body one');
  await openWorkspace(restarted, 'Box', 'My Workspace');
});
