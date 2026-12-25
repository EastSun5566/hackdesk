import type { Page } from '@playwright/test';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, primary, runCommand, test } from './fixtures/hackdesk';
import { turnOnPlugin, writePluginFiles } from './fixtures/user-plugins';

// A stand-in for `gh` is a script, which a plugin on Windows can't start without a shell.
test.skip(process.platform === 'win32', 'needs a script named gh');

type Gist = { id: string; updated_at: string; public: boolean; files: Record<string, { filename: string; content: string }>; history: { version: string }[] };

/** `gh api`, for the gists in the file beside it. */
const GH = `#!/usr/bin/env node
const { readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const stateFile = join(__dirname, 'gists.json');
const gists = JSON.parse(readFileSync(stateFile, 'utf8'));
const [, path, ...rest] = process.argv.slice(2);
const method = rest.includes('--method') ? rest[rest.indexOf('--method') + 1] : 'GET';
const body = rest.includes('--input') ? JSON.parse(readFileSync(0, 'utf8')) : null;
const answer = (gist) => {
  if (method !== 'GET') gist.history.unshift({ version: 'v' + (gist.history.length + 1) });
  console.log(JSON.stringify(gist));
};
if (path.startsWith('gists?')) {
  // The list has neither texts nor versions.
  for (const { history, files, ...gist } of gists) {
    console.log(JSON.stringify({ ...gist, files: Object.fromEntries(Object.keys(files).map((filename) => [filename, { filename }])) }));
  }
} else if (method === 'POST') {
  const files = Object.fromEntries(Object.entries(body.files).map(([filename, { content }]) => [filename, { filename, content }]));
  gists.push({ id: 'new' + gists.length, updated_at: new Date().toISOString(), public: body.public, files, history: [] });
  answer(gists.at(-1));
} else {
  const gist = gists.find(({ id }) => path === 'gists/' + id);
  if (!gist) {
    console.error('gh: Not Found (HTTP 404)');
    process.exit(1);
  }
  if (method === 'DELETE') gists.splice(gists.indexOf(gist), 1);
  else {
    for (const [name, change] of Object.entries(body?.files ?? {})) {
      const before = gist.files[name];
      delete gist.files[name];
      if (change) gist.files[change.filename ?? name] = { filename: change.filename ?? name, content: change.content ?? before.content };
    }
    answer(gist);
  }
}
if (method !== 'GET') {
  // The test may be reading it.
  writeFileSync(stateFile + '.new', JSON.stringify(gists));
  renameSync(stateFile + '.new', stateFile);
}
`;

const makeGist = (id: string, files: Record<string, string>): Gist => ({
  id, updated_at: '2026-12-01T00:00:00Z', public: false, history: [{ version: 'v1' }],
  files: Object.fromEntries(Object.entries(files).map(([filename, content]) => [filename, { filename, content }])),
});

/** A folder with `gh`, and a login shell that knows the folder as the user's own does. */
async function installGh(gists: Gist[]) {
  const folder = await mkdtemp(join(tmpdir(), 'hackdesk-gh-'));
  const shell = join(folder, 'shell');
  await writeFile(join(folder, 'gists.json'), JSON.stringify(gists));
  await writeFile(join(folder, 'gh'), GH);
  await writeFile(shell, `#!/bin/sh\nPATH="${folder}:${dirname(process.execPath)}:$PATH" exec /bin/sh -c "$2"\n`);
  await Promise.all([chmod(join(folder, 'gh'), 0o755), chmod(shell, 0o755)]);
  return {
    folder,
    // As macOS starts an app from the Dock.
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SHELL: shell },
    read: async () => JSON.parse(await readFile(join(folder, 'gists.json'), 'utf8')) as Gist[],
    write: (changed: Gist[]) => writeFile(join(folder, 'gists.json'), JSON.stringify(changed)),
  };
}

/** The plugin as the docs have it: the first example of each language in its section. */
async function readPluginInDocs() {
  // Git checks the file out with CRLF on Windows.
  const docs = (await readFile(join(import.meta.dirname, '../../docs/plugin-api.md'), 'utf8')).replaceAll('\r\n', '\n');
  const section = docs.split('\n## Notes from somewhere else\n')[1].split('\n## ')[0];
  const example = (language: string) => section.split(`\`\`\`${language}\n`)[1].split('\n```')[0];
  return { 'plugin.json': example('json'), 'main.ts': example('ts') };
}

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const row = (page: Page, title: string) => page.getByRole('treeitem', { name: new RegExp(`^${title}`) });
const syncState = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}`) }).locator('[data-sync-state]');
const save = (page: Page) => page.keyboard.press(`${primary}+s`);

async function deleteNote(page: Page, title: string) {
  await row(page, title).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(row(page, title)).toHaveCount(0);
}

/** A new note, once it has the keyboard. */
async function startNote(page: Page) {
  await runCommand(page, 'New Note');
  await expect(page.getByRole('tab', { name: /^Untitled/ })).toHaveAttribute('aria-selected', 'true');
  await expect(editor(page)).toBeFocused();
}

test('the plugin in the docs opens and changes gists', async ({ hackdesk }) => {
  const gh = await installGh([
    makeGist('plan', { 'run.js': 'go()', 'Plan.markdown': '# Plan\n\nPlan body' }),
    makeGist('code', { 'only.js': 'go()' }),
  ]);
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' }, env: gh.env });
  const { page, home } = desk;
  await writePluginFiles(home, 'me.gist', await readPluginInDocs());
  await turnOnPlugin(desk, 'GitHub Gist');
  await page.getByRole('button', { name: 'Switch workspace, current: vault' }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: /^GitHub Gist/ }).first().click();

  // The gist without Markdown is no note.
  await row(page, 'Plan').dblclick();
  await expect(editor(page)).toContainText('Plan body');
  await expect(page.getByRole('treeitem', { name: /only/ })).toHaveCount(0);
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(' one');
  await save(page);
  await expect(syncState(page, 'Plan')).toHaveAttribute('data-sync-state', 'saved');
  expect((await gh.read())[0].files).toEqual({
    'run.js': { filename: 'run.js', content: 'go()' },
    'Plan.markdown': { filename: 'Plan.markdown', content: '# Plan\n\nPlan body one' },
  });

  // Changed on GitHub meanwhile.
  const [plan, code] = await gh.read();
  await gh.write([{ ...plan, history: [{ version: 'other' }, ...plan.history], files: { ...plan.files, 'Plan.markdown': { filename: 'Plan.markdown', content: 'Changed there' } } }, code]);
  await page.keyboard.type(' two');
  await save(page);
  await expect(page.getByText('This note changed on GitHub Gist. Your draft is still open.')).toBeVisible();
  expect((await gh.read())[0].files['Plan.markdown'].content).toBe('Changed there');
  await gh.write([plan, code]);
  await expect(syncState(page, 'Plan')).toHaveAttribute('data-sync-state', 'save_failed');
  await save(page);
  await expect(syncState(page, 'Plan')).toHaveAttribute('data-sync-state', 'saved');

  await row(page, 'Plan').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Rename note' }).fill('Ideas');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Ideas')).toBeVisible();
  await expect.poll(async () => Object.keys((await gh.read())[0].files).sort()).toEqual(['Ideas.markdown', 'run.js']);

  await startNote(page);
  await page.keyboard.type('Fresh\n\nFresh body');
  await save(page);
  await expect(row(page, 'Fresh')).toBeVisible();
  await expect.poll(async () => (await gh.read())[2]).toMatchObject({ public: false, files: { 'Fresh.md': { content: expect.stringContaining('Fresh body') } } });
  await page.keyboard.press(`${primary}+a`);
  await page.keyboard.press('Backspace');
  await save(page);
  await expect(page.getByText('A gist can’t be empty.').first()).toBeVisible();
  // Save does nothing while the note is still being saved.
  await expect(syncState(page, 'Fresh')).toHaveAttribute('data-sync-state', 'save_failed');
  await page.keyboard.type('Fresh again');
  await save(page);
  await expect(syncState(page, 'Fresh')).toHaveAttribute('data-sync-state', 'saved');

  // The whole gist goes only when nothing else is in it.
  await deleteNote(page, 'Fresh');
  await deleteNote(page, 'Ideas');
  await expect.poll(async () => (await gh.read()).map(({ id, files }) => [id, Object.keys(files)])).toEqual([['plan', ['run.js']], ['code', ['only.js']]]);
});

test('the plugin in the docs leaves the other Markdown files of a gist alone', async ({ hackdesk }) => {
  const gh = await installGh([makeGist('two', { 'First.md': '# First', 'Second.md': '# Second' })]);
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' }, env: gh.env });
  const { page } = desk;
  await writePluginFiles(desk.home, 'me.gist', await readPluginInDocs());
  await turnOnPlugin(desk, 'GitHub Gist');
  await page.getByRole('button', { name: 'Switch workspace, current: vault' }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: /^GitHub Gist/ }).first().click();

  await row(page, 'First').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('This gist has more than one Markdown file.')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();

  await row(page, 'First').dblclick();
  await expect(editor(page)).toContainText('First');
  await row(page, 'First').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Rename note' }).fill('Zebra');
  await page.keyboard.press('Enter');
  await expect(syncState(page, 'First')).toHaveAttribute('data-sync-state', 'save_failed');

  // Its text can still change.
  await editor(page).click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type(' edited');
  await save(page);
  await expect(syncState(page, 'First')).toHaveAttribute('data-sync-state', 'saved');
  expect((await gh.read())[0].files).toEqual({
    'First.md': { filename: 'First.md', content: '# First edited' },
    'Second.md': { filename: 'Second.md', content: '# Second' },
  });
});

test('the plugin in the docs says what is missing', async ({ hackdesk }) => {
  const gh = await installGh([makeGist('plan', { 'Plan.md': '# Plan' })]);
  await writeFile(join(gh.folder, 'gh'), '#!/bin/sh\necho "To get started with GitHub CLI, please run:  gh auth login" >&2\nexit 4\n');
  const desk = await hackdesk({ vault: { 'Local.md': '# Local' }, env: gh.env });
  await writePluginFiles(desk.home, 'me.gist', await readPluginInDocs());
  await turnOnPlugin(desk, 'GitHub Gist');
  await desk.page.getByRole('button', { name: 'Switch workspace, current: vault' }).click();
  await desk.page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: /^GitHub Gist/ }).first().click();
  await expect(desk.page.getByText(/please run:\s+gh auth login/).first()).toBeVisible();
  await expect(desk.page.getByText('Could not load notes')).toBeVisible();
  // The user logged in.
  await writeFile(join(gh.folder, 'gh'), GH);
  await desk.page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(row(desk.page, 'Plan')).toBeVisible();
});
