import type { Page } from '@playwright/test';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { connectAgent } from './fixtures/agent';
import { expect, runCommand, test } from './fixtures/hackdesk';

const tab = (page: Page, title: string) => page.getByRole('tab', { name: new RegExp(`^${title}\\b`) });
const isThere = (...path: string[]) => access(join(...path)).then(() => true, () => false);

async function openDesk(hackdesk: Parameters<Parameters<typeof test>[2]>[0]['hackdesk'], agentBridge: Record<string, boolean>) {
  const desk = await hackdesk({
    vault: { 'Plan.md': '# Plan\n\nShip on Monday.\n', 'Recipe.md': '# Recipe\n\nCurry tonight.\n', 'Old/Log.md': '# Log\n\nDone.\n' },
    settings: { agentBridge: { enabled: true, ...agentBridge } },
  });
  const agent = await connectAgent(desk.home);
  await expect(desk.page.getByRole('treeitem', { name: /^Plan/ }).first()).toBeVisible();
  await expect.poll(async () => (await agent('list')).out).toContain('Plan.md');
  const plan = /vault:\S+Plan\.md/.exec((await agent('list')).out)![0];
  return { ...desk, agent, uri: (path: string) => plan.replace('Plan.md', path) };
}

test('an agent saves, renames and moves notes once the user lets it', async ({ hackdesk }) => {
  const { page, vault, agent, uri } = await openDesk(hackdesk, { save: true });
  await agent('edit', uri('Plan.md'), '--old', 'Monday', '--new', 'Friday');
  await expect(tab(page, 'Plan')).toHaveAccessibleName(/edited by an agent/);
  expect(await agent('run', 'save-note', '--note', uri('Plan.md'))).toEqual({ code: 0, out: 'Saved.\n' });
  expect(await readFile(join(vault, 'Plan.md'), 'utf8')).toBe('# Plan\n\nShip on Friday.\n');
  await expect(tab(page, 'Plan').locator('[data-sync-state]')).toHaveAttribute('data-sync-state', 'saved');
  expect(await agent('run', 'save-note', '--note', uri('Plan.md'))).toEqual({ code: 0, out: 'The note has nothing unsaved.\n' });

  expect(await agent('run', 'new-folder', '--folder', 'Old', '--name', '2026')).toMatchObject({ code: 0 });
  await expect.poll(() => isThere(vault, 'Old/2026')).toBe(true);
  // The window hears of the new folder a little later.
  await expect.poll(async () => (await agent('run', 'move-note-to-folder', '--note', uri('Plan.md'), '--folder', 'Old/2026')).out).toContain('Moved it to Old/2026.');
  await expect.poll(() => isThere(vault, 'Old/2026/Plan.md')).toBe(true);
  // As a move of the user's own, it can be taken back in the tree.
  await page.getByRole('treeitem', { name: /^Recipe/ }).first().focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => isThere(vault, 'Plan.md')).toBe(true);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => isThere(vault, 'Old/2026/Plan.md')).toBe(true);
  await expect.poll(async () => (await agent('list')).out).toContain('Old/2026/Plan.md');
  expect(await agent('run', 'rename-note', '--note', uri('Old/2026/Plan.md'), '--title', 'The plan')).toEqual({
    code: 0, out: `Renamed it to The plan, and saved it. The active note is now ${uri('Old/2026/The%20plan.md')}.\n`,
  });
  expect(await isThere(vault, 'Old/2026/The plan.md')).toBe(true);
});

test('an agent’s command waits for the user, in every window', async ({ hackdesk }) => {
  const { app, page, vault, agent, uri } = await openDesk(hackdesk, {});
  await runCommand(page, 'New Window');
  const windows = () => app.windows().filter((candidate) => candidate.url().includes('#/electron'));
  await expect.poll(() => windows().length).toBe(2);
  const second = windows().find((candidate) => candidate !== page)!;
  await expect(second.getByRole('treeitem', { name: /^Plan/ }).first()).toBeVisible();

  const deleting = agent('run', 'delete-note', '--note', uri('Recipe.md'));
  const [here, there] = [page, second].map((window) => window.getByRole('alertdialog', { name: 'Move Note to Trash' }));
  await expect(here).toContainText('Recipe');
  await expect(there).toContainText('A coding agent asked for this.');
  // One at a time.
  const busy = await agent('run', 'delete-note', '--note', uri('Plan.md'));
  expect(busy).toMatchObject({ code: 1, out: expect.stringContaining('one thing at a time') });
  const id = /hackdesk answer (\w+)/.exec(busy.out)![1];
  await here.getByRole('button', { name: 'Cancel' }).click();
  await expect(there).toHaveCount(0);
  expect(await deleting).toMatchObject({ code: 1, out: expect.stringContaining('The user said no.') });
  expect(await agent('answer', id)).toEqual(await deleting);
  expect(await isThere(vault, 'Recipe.md')).toBe(true);

  // The window that asked goes on, whichever is answered in.
  const folder = agent('run', 'delete-folder', '--folder', 'Old');
  await page.getByRole('alertdialog', { name: 'Move Folder to Trash' }).getByRole('button', { name: 'Move to Trash' }).click();
  expect(await folder).toEqual({ code: 0, out: 'Deleted the folder Old.\n' });
  expect(await isThere(vault, 'Old')).toBe(false);
});

test('closing a tab asks only when text would be lost, and a review shows the change first', async ({ hackdesk }) => {
  const { page, agent, uri } = await openDesk(hackdesk, {});
  await agent('run', 'open-note', '--note', uri('Recipe.md'));
  expect(await agent('run', 'close-tab', '--note', uri('Recipe.md'))).toEqual({ code: 0, out: 'Closed the tab.\n' });
  await expect(tab(page, 'Recipe')).toHaveCount(0);

  const edit = ['edit', uri('Plan.md'), '--old', 'Monday', '--new', 'Friday', '--review'];
  const review = page.getByRole('dialog', { name: 'An agent wants to edit Plan' });
  const rejected = agent(...edit);
  await expect(review).toContainText('Friday');
  await review.getByRole('button', { name: 'Reject' }).click();
  expect((await rejected).code).toBe(1);
  expect((await agent('read', uri('Plan.md'))).out).toContain('Monday');
  const accepted = agent(...edit);
  await review.getByRole('button', { name: 'Accept' }).click();
  expect((await accepted).code).toBe(0);
  expect((await agent('read', uri('Plan.md'))).out).toContain('Friday');

  const closing = agent('run', 'close-tab', '--note', uri('Plan.md'));
  await page.getByRole('alertdialog', { name: 'Close “Plan”?' }).getByRole('button', { name: 'Close Tab' }).click();
  expect(await closing).toEqual({ code: 0, out: 'Closed the tab.\n' });
  await expect(tab(page, 'Plan')).toHaveCount(0);
  expect((await agent('read', uri('Plan.md'))).out).toContain('Monday');
});
