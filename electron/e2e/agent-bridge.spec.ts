import { _electron as electron } from '@playwright/test';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { AGENT_SKILL, AGENT_SKILL_MARKER } from '../src/main/agent-bridge/agent-skill';
import { definedEnvironment } from './fixtures/environment';
import { connectAgent, hackdeskCommand, readCredentials } from './fixtures/agent';
import { expect, primary, test } from './fixtures/hackdesk';

const repoRoot = resolve(import.meta.dirname, '../..');

test('an agent sees what the user sees, reads notes and shows them', async ({ hackdesk }) => {
  test.slow(process.platform === 'win32', 'PowerShell takes seconds to start.');
  const { page, home, vault } = await hackdesk({
    vault: { 'Weekly.md': '# Weekly\n\nThe offline plan ships first.\n', 'Recipe.md': '# Recipe\n\nCurry tonight.\n' },
    settings: { agentBridge: { enabled: true } },
  });
  const agent = await connectAgent(home);
  const state = async () => JSON.parse((await agent('state')).out) as {
    note: { uri: string; title: string; version: string; unsaved: boolean } | null; selection: { line: number; text: string } | null; workspace: string; workspaces: { id: string; name: string }[];
  };

  await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
  const { workspace, workspaces } = await state();
  expect(workspaces).toEqual([expect.objectContaining({ id: workspace, name: basename(vault) })]);
  const weekly = `vault://${workspace.replace('local:', '')}/Weekly.md`;
  const recipe = weekly.replace('Weekly', 'Recipe');
  await expect.poll(() => agent('search', 'offline')).toEqual({ code: 0, out: expect.stringMatching(/^vault:.*\/Weekly\.md\tWeekly\t.*\*\*offline\*\*.*\n$/) });
  expect((await agent('list')).out.trimEnd().split('\n').sort()).toEqual([`${recipe}\tRecipe`, `${weekly}\tWeekly`]);

  // The note has edits that are not saved, and the user selects some of it.
  await page.getByRole('treeitem', { name: /^Weekly/ }).first().click();
  const editor = page.locator('[data-active-pane="true"] .cm-content');
  await editor.click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type('Typed by the user.');
  await page.keyboard.press('Shift+Home');
  await expect.poll(state).toMatchObject({ note: { uri: weekly, title: 'Weekly', unsaved: true }, selection: { line: 4, text: 'Typed by the user.' } });
  const text = '# Weekly\n\nThe offline plan ships first.\nTyped by the user.';
  expect(await agent('read')).toEqual({ code: 0, out: text });

  // Another note, at a line of it.
  expect(await agent('run', 'open-note', '--note', recipe, '--line', '3')).toEqual({ code: 0, out: 'Opened the note at line 3.\n' });
  await expect(editor).toContainText('Curry tonight.');
  await page.keyboard.type('No ');
  await expect(editor).toContainText('No Curry tonight.');
  // The one before still has its edits, also for the command that HackDesk ships.
  expect(await hackdeskCommand(home, 'read', weekly)).toEqual({ code: 0, out: text, error: '' });
  expect(await readFile(join(vault, 'Weekly.md'), 'utf8')).not.toContain('Typed');

  // A command acts on the note it names, and says what it did.
  await expect(page.locator('[data-active-pane]')).toHaveCount(1);
  expect(await agent('run', 'split-pane-right', '--note', weekly)).toMatchObject({ code: 0, out: expect.stringMatching(/^Done: /) });
  await expect(page.locator('[data-active-pane]')).toHaveCount(2);
  await expect(editor).toContainText('Typed by the user.');

  // What the user decides stays theirs.
  expect(await agent('run', 'duplicate-note', '--note', weekly)).toMatchObject({ code: 1, out: expect.stringContaining('Let agents save') });
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect((await agent('run', 'open-note', '--note', recipe.replace('Recipe', 'Gone'))).code).toBe(1);
  expect(await hackdeskCommand(home, 'propose', '--base', 'a.md')).toMatchObject({ code: 2, error: expect.stringContaining('hackdesk edit') });
});

test('Agent setup enables access and installs selected tools, and turning it off survives restart', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-agent-settings-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(vault, 'Weekly.md'), '# Weekly\n');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  // Claude Code is on this computer; Cursor is not.
  await mkdir(join(home, '.claude'));
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, USERPROFILE: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const launch = () => electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  const app = await launch();
  const credentialsPath = join(home, '.hackdesk', 'agent-bridge.json');
  const credentialsExist = () => readFile(credentialsPath, 'utf8').then(() => true, () => false);
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
    expect(await credentialsExist()).toBe(false);

    await page.keyboard.press(`${primary}+,`);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: /^AI/ }).click();
    const toggle = settings.getByRole('switch', { name: 'Let coding agents use HackDesk' });
    const setupButton = settings.getByRole('button', { name: 'Set Up Agent Access…' });
    const setup = page.getByRole('alertdialog', { name: 'Set Up Agent Access' });
    // The button stays disabled until the app has checked what is installed, and focus() on a
    // disabled button leaves focus where it was.
    await expect(setupButton).toBeEnabled();
    await setupButton.focus();
    await page.keyboard.press('Enter');
    await expect(setup.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(setup).toBeHidden();
    await expect(setupButton).toBeFocused();
    await expect(toggle).not.toBeChecked();
    expect(await credentialsExist()).toBe(false);

    await setupButton.click();
    await expect(setup.getByRole('checkbox', { name: 'Install Agent Skill' })).toBeChecked();
    const command = setup.getByRole('checkbox', { name: 'Install hackdesk Command' });
    if (process.platform === 'win32') {
      await expect(command).toBeDisabled();
    } else {
      await expect(command).toBeChecked();
    }
    await setup.getByRole('button', { name: 'Enable Agent Access' }).click();
    await expect(setup).toBeHidden();
    await expect(setupButton).toBeFocused();
    await expect(settings.getByText(/Active while HackDesk is open/)).toBeVisible();
    const { port, token } = await readCredentials(home);
    expect((await (await connectAgent(home))('state')).code).toBe(0);
    expect((await fetch(`http://127.0.0.1:${port}/run`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: 'https://example.com' } })).status).toBe(403);

    await settings.getByRole('button', { name: 'Reset Access' }).click();
    await expect.poll(async () => (await readCredentials(home)).token).not.toBe(token);

    await expect(settings.getByText('Installed for Claude Code and Codex and other agents.')).toBeVisible();
    expect(await readFile(join(home, '.claude', 'skills', 'hackdesk', 'SKILL.md'), 'utf8')).toContain('name: hackdesk');
    expect(await readFile(join(home, '.agents', 'skills', 'hackdesk', 'SKILL.md'), 'utf8')).toBe(AGENT_SKILL);
    expect(await readFile(join(home, '.cursor', 'skills', 'hackdesk', 'SKILL.md'), 'utf8').catch(() => null)).toBeNull();
    if (process.platform !== 'win32') {
      expect(await readFile(join(home, '.local', 'bin', 'hackdesk'), 'utf8')).toContain('# The hackdesk command:');
    }

    await settings.getByRole('button', { name: 'Remove Skill' }).click();
    // The AI provider rows in the same dialog can also read "Not installed".
    await expect(settings.getByText('Skill not installed.', { exact: true })).toBeVisible();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect.poll(credentialsExist).toBe(false);
  } finally {
    await app.close();
  }
  // What an older HackDesk installed is brought up to date as this one starts.
  const skill = join(home, '.agents', 'skills', 'hackdesk', 'SKILL.md');
  const typesVersion = join(home, '.hackdesk', 'plugin-types', 'version.txt');
  await mkdir(dirname(skill), { recursive: true });
  await writeFile(skill, `an older skill\n${AGENT_SKILL_MARKER}\n`);
  await mkdir(dirname(typesVersion), { recursive: true });
  await writeFile(typesVersion, 'older');
  const restarted = await launch();
  try {
    const page = await restarted.firstWindow();
    await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
    await page.keyboard.press(`${primary}+,`);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: /^AI/ }).click();
    const toggle = settings.getByRole('switch', { name: 'Let coding agents use HackDesk' });
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    expect(await credentialsExist()).toBe(false);
    await expect.poll(() => readFile(skill, 'utf8')).toBe(AGENT_SKILL);
    await expect.poll(() => readFile(typesVersion, 'utf8').catch(() => null)).toMatch(/^[0-9a-f]{64}\n$/);
  } finally {
    await restarted.close();
  }
});
