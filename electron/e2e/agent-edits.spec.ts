import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { connectAgent, hackdeskCommandWithInput } from './fixtures/agent';
import { expect, primary, runCommand, test } from './fixtures/hackdesk';

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const tab = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}\\b`) });
const mark = (page: Page, title: string) => page.getByRole('button', { name: `Agent edits in ${title}` });

async function choose(page: Page, title: string, item: string) {
  await mark(page, title).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('an agent edits notes, and the user sees it, undoes it and saves it', async ({ hackdesk }) => {
  test.slow(process.platform === 'win32', 'PowerShell takes seconds to start.');
  const { page, home, vault } = await hackdesk({
    vault: { 'Plan.md': '# Plan\n\nShip on Monday.\n', 'Recipe.md': '# Recipe\n\nCurry tonight.\n' },
    settings: { agentBridge: { enabled: true } },
  });
  const agent = await connectAgent(home);
  await expect(page.getByRole('treeitem', { name: /^Plan/ }).first()).toBeVisible();
  const { workspace } = JSON.parse((await agent('state')).out) as { workspace: string };
  const [plan, recipe] = ['Plan', 'Recipe'].map((name) => `vault://${workspace.replace('local:', '')}/${name}.md`);

  // The active note: one step of its own, whatever is typed around it.
  await page.getByRole('treeitem', { name: /^Plan/ }).first().dblclick();
  await expect(editor(page)).toContainText('Ship on Monday.');
  await editor(page).click();
  await page.keyboard.press(`${primary}+${process.platform === 'darwin' ? 'ArrowDown' : 'End'}`);
  await page.keyboard.type('Typed.');
  await expect.poll(() => agent('read')).toMatchObject({ out: expect.stringContaining('Typed.') });
  expect(await agent('edit', '--old', 'Monday', '--new', 'Friday')).toMatchObject({ code: 0, out: expect.stringContaining('Edited line 3.') });
  await expect(editor(page)).toContainText('Ship on Friday.');
  await expect(tab(page, 'Plan')).toHaveAccessibleName(/edited by an agent/);
  await page.keyboard.press(`${primary}+z`);
  await expect(editor(page)).toContainText('Ship on Monday.');
  await expect(editor(page)).toContainText('Typed.');
  await expect(mark(page, 'Plan')).toHaveCount(0);

  // All at once, and what the user typed since stays.
  await agent('edit', '--old', 'Monday', '--new', 'Friday');
  await agent('edit', '--old', '# Plan', '--new', '# The plan');
  await expect(editor(page)).toContainText('The plan');
  await page.keyboard.type(' More.');
  await expect(editor(page)).toContainText('More.');
  await choose(page, 'Plan', 'View Changes');
  const dialog = page.getByRole('dialog', { name: 'An agent edited Plan' });
  await expect(dialog).toContainText('Friday');
  await dialog.getByRole('button', { name: 'Undo Changes' }).click();
  await expect(editor(page)).toContainText('Ship on Monday.');
  await expect(editor(page)).toContainText('More.');
  await expect(mark(page, 'Plan')).toHaveCount(0);

  // A note that is not open gets a tab behind the active one.
  const { version } = JSON.parse((await agent('read', recipe, '--json')).out) as { version: string };
  expect(await hackdeskCommandWithInput(home, '# Recipe\n\nCurry tonight.\n\n- Rice\n- Café\n', 'write', recipe, '--version', version)).toMatchObject({ code: 0, error: '' });
  await expect(mark(page, 'Recipe')).toBeVisible();
  await expect(tab(page, 'Plan')).toHaveAttribute('aria-selected', 'true');
  expect((await agent('write', recipe, '--version', version)).code).toBe(1);
  expect(await readFile(join(vault, 'Recipe.md'), 'utf8')).not.toContain('Rice');
  await tab(page, 'Recipe').click();
  await expect(editor(page)).toContainText('Café');
  await editor(page).click();
  await page.keyboard.press(`${primary}+s`);
  await expect.poll(() => readFile(join(vault, 'Recipe.md'), 'utf8')).toBe('# Recipe\n\nCurry tonight.\n\n- Rice\n- Café\n');
  await expect(mark(page, 'Recipe')).toHaveCount(0);

  // A new note.
  const made = await hackdeskCommandWithInput(home, '# Ideas\n\nOne.\n', 'new', '--title', 'Ideas');
  expect(made).toEqual({ code: 0, out: expect.stringMatching(/^draft:\/\//), error: '' });
  await expect(mark(page, 'Ideas')).toBeVisible();
  await expect(tab(page, 'Recipe')).toHaveAttribute('aria-selected', 'true');
  expect(await agent('read', made.out)).toEqual({ code: 0, out: '# Ideas\n\nOne.\n' });
  await tab(page, 'Ideas').click();
  await expect(editor(page)).toContainText('One.');
  await choose(page, 'Ideas', 'Keep Changes');
  await expect(mark(page, 'Ideas')).toHaveCount(0);
  await expect(editor(page)).toContainText('One.');
  expect((await agent('edit', plan, '--old', 'nowhere', '--new', 'x')).code).toBe(1);
});

test('an edit in another workspace waits there, in every window and after a restart', async ({ hackdesk }) => {
  const desk = await hackdesk({
    vault: { 'Plan.md': '# Plan\n\nShip on Monday.\n' },
    settings: { agentBridge: { enabled: true }, hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'note-remote', title: 'Remote', content: '# Remote\n\nFar away.' }],
  });
  const { page, app, home } = desk;
  const agent = await connectAgent(home);
  await expect.poll(async () => (await agent('list')).out).toContain('Plan.md');
  const plan = /vault:\S+Plan\.md/.exec((await agent('list')).out)![0];
  const local = `local:${plan.split('/')[2]}`;
  await page.getByRole('button', { name: /^Switch workspace/ }).click();
  await page.getByRole('button', { name: 'My Workspace', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: /^Remote/ })).toBeVisible();

  expect(await agent('edit', plan, '--old', 'Monday', '--new', 'Friday')).toMatchObject({ code: 0, out: expect.stringContaining('another workspace') });
  await expect(mark(page, 'Plan')).toHaveCount(0);
  await page.getByRole('treeitem', { name: /^Remote/ }).dblclick();
  await expect(editor(page)).toContainText('Far away.');
  expect((await agent('edit', '--old', 'Far', '--new', 'Not far')).code).toBe(0);
  await expect(editor(page)).toContainText('Not far away.');
  await expect(mark(page, 'Remote')).toBeVisible();

  expect((await agent('run', 'focus-workspace', '--workspace', local)).code).toBe(0);
  await expect(mark(page, 'Plan')).toBeVisible();
  await tab(page, 'Plan').click();
  await expect(editor(page)).toContainText('Ship on Friday.');

  await runCommand(page, 'New Window');
  const windows = () => app.windows().filter((candidate) => candidate.url().includes('#/electron'));
  await expect.poll(() => windows().length).toBe(2);
  const second = windows().find((candidate) => candidate !== page)!;
  await expect(mark(second, 'Plan')).toBeVisible();
  await second.close();

  const again = await desk.restart();
  await expect(mark(again.page, 'Plan')).toBeVisible();
  await tab(again.page, 'Plan').click();
  await choose(again.page, 'Plan', 'Undo Changes');
  await expect(editor(again.page)).toContainText('Ship on Monday.');
  await expect(mark(again.page, 'Plan')).toHaveCount(0);
  await expect(tab(again.page, 'Plan').locator('[data-sync-state]')).toHaveAttribute('data-sync-state', 'saved');
});
