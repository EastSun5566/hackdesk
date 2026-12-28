import { exec } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { startWatch } from './fixtures/agent';
import { expect, primary, test } from './fixtures/hackdesk';

const vault = { 'Weekly.md': '# Weekly\n\nThe offline plan ships first.\n' };

test('an agent follows what the user does, until access is off', async ({ hackdesk }) => {
  test.slow(process.platform === 'win32', 'PowerShell takes seconds to start.');
  const { page, home } = await hackdesk({ vault, settings: { agentBridge: { enabled: true } } });
  await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
  const watch = await startWatch(home);
  await expect.poll(watch.lines).toHaveLength(1);
  expect(watch.lines()[0]).toMatchObject({ window: true, workspace: expect.stringMatching(/^local:/) });

  await page.getByRole('treeitem', { name: /^Weekly/ }).first().click();
  await expect.poll(watch.now).toMatchObject({ note: { title: 'Weekly', unsaved: false } });
  await page.locator('[data-active-pane="true"] .cm-content').click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type('Typed.');
  await page.keyboard.press('Shift+Home');
  await expect.poll(watch.now).toMatchObject({ note: { unsaved: true }, selection: { line: 4, text: 'Typed.' } });
  // Only what changed.
  expect(watch.lines().slice(1).every((line) => !('workspace' in line))).toBe(true);

  await page.keyboard.press(`${primary}+,`);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: /^AI/ }).click();
  await settings.getByRole('switch', { name: 'Let coding agents use HackDesk' }).click();
  expect(await watch.exit).toEqual({ code: 1, error: expect.stringContaining('HackDesk has closed, or agent access is off now.') });
});

test('a hook tells Claude Code what the user looks at, once they turn it on', async ({ hackdesk }) => {
  test.slow(process.platform === 'win32', 'PowerShell takes seconds to start.');
  const { page, home } = await hackdesk({ vault, settings: { agentBridge: { enabled: true } } });
  await mkdir(join(home, '.claude'), { recursive: true });
  await page.getByRole('treeitem', { name: /^Weekly/ }).first().click();
  await page.locator('[data-active-pane="true"] .cm-content').getByText('The offline plan').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');

  await page.keyboard.press(`${primary}+,`);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: /^AI/ }).click();
  const toggle = settings.getByRole('switch', { name: 'Tell Claude Code and Codex what you’re looking at' });
  await expect(toggle).not.toBeChecked();
  if (process.platform !== 'win32') {
    await expect(toggle).toBeDisabled();
    await settings.getByRole('button', { name: 'Install Command' }).click();
  }
  await toggle.click();
  await expect(settings.getByText('Added for Claude Code.')).toBeVisible();

  const { hooks } = JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8')) as { hooks: { UserPromptSubmit: { hooks: { command: string }[] }[] } };
  const runHook = () => new Promise<unknown>((done) => {
    exec(hooks.UserPromptSubmit[0].hooks[0].command, { env: { ...process.env, HOME: home, USERPROFILE: home } }, (error, out, stderr) => done({ code: error?.code ?? 0, out, error: stderr }))
      .stdin!.on('error', () => undefined).end('{"prompt":"Make this shorter"}');
  });
  expect(await runHook()).toEqual({ code: 0, out: expect.stringMatching(/open: vault:\S+\/Weekly\.md\tWeekly\nThey have selected this in it, from line 3\..*:\nThe offline plan ships first\.\n$/), error: '' });

  await settings.getByRole('switch', { name: 'Let coding agents use HackDesk' }).click();
  await expect.poll(runHook).toEqual({ code: 0, out: '', error: '' });
  await toggle.click();
  await expect.poll(async () => JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8')) as unknown).toEqual({});
  await expect(toggle).toHaveCount(0);
});
