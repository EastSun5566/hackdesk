import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { AGENT_SKILL, AGENT_SKILL_MARKER } from '../src/main/agent-bridge/agent-skill';
import { definedEnvironment } from './fixtures/environment';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');
const primary = process.platform === 'darwin' ? 'Meta' : 'Control';

type Credentials = { port: number; token: string };
type ActiveTab = { tabId: string; kind: string; title: string; content: string; unsaved: boolean; workspace: string | null };
type Bodies = {
  workspaces: { workspaces: { id: string; kind: string; name: string; active: boolean }[] };
  search: { matches?: { noteId: string }[] };
  note: { note: { title: string; content: string; cached: boolean } };
  editor: { activeTab: ActiveTab | null };
  proposal: { proposalId: string; status: string };
  other: Record<string, unknown>;
};

async function readCredentials(path: string) {
  let credentials: Credentials | undefined;
  await expect.poll(async () => {
    credentials = await readFile(path, 'utf8').then(text => JSON.parse(text) as Credentials, () => undefined);
    return credentials !== undefined;
  }).toBe(true);
  return credentials!;
}

test('an agent reads notes and the open tab, and its proposal reaches the editor only when accepted', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-agent-bridge-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(vault, 'Weekly.md'), '# Weekly\n\nThe offline plan ships first.\n');
  await writeFile(join(vault, 'Recipe.md'), '# Recipe\n\nCurry tonight.\n');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
    agentBridge: { enabled: true },
  }));
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, USERPROFILE: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
    const { port, token } = await readCredentials(join(home, '.hackdesk', 'agent-bridge.json'));
    const call = async <K extends keyof Bodies = 'other'>(path: string, init: { method?: string; body?: unknown } = {}) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: init.method ?? 'GET',
        headers: { authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      });
      return { status: response.status, body: await response.json() as Bodies[K] };
    };

    // Reading: the vault is listed by name, searched like Search notes, and read from its file.
    const workspaces = await call<'workspaces'>('/v1/workspaces');
    expect(workspaces.body.workspaces).toEqual([expect.objectContaining({ kind: 'local', name: 'vault', active: true })]);
    const workspace = workspaces.body.workspaces[0].id as string;
    const searchPath = `/v1/search?q=offline&workspace=${encodeURIComponent(workspace)}`;
    await expect.poll(async () => (await call<'search'>(searchPath)).body.matches?.length).toBe(1);
    const noteId = (await call<'search'>(searchPath)).body.matches![0]!.noteId;
    const note = await call<'note'>(`/v1/notes/${encodeURIComponent(noteId)}?workspace=${encodeURIComponent(workspace)}`);
    expect(note.body.note).toMatchObject({ title: 'Weekly', content: '# Weekly\n\nThe offline plan ships first.\n', cached: false });
    expect((await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { authorization: `Bearer ${token}`, origin: 'https://example.com' } })).status).toBe(403);

    // The open tab, with an unsaved edit.
    await page.getByRole('treeitem', { name: /^Weekly/ }).first().click();
    const editor = page.locator('[data-active-pane="true"] .cm-content');
    await editor.click();
    await page.keyboard.press(`${primary}+End`);
    await page.keyboard.type('\nTyped by the user.');
    await expect.poll(async () => (await call<'editor'>('/v1/editor')).body.activeTab?.content).toBe('# Weekly\n\nThe offline plan ships first.\n\nTyped by the user.');
    const activeTab = (await call<'editor'>('/v1/editor')).body.activeTab!;
    expect(activeTab).toMatchObject({ title: 'Weekly', unsaved: true, workspace, uri: `vault://${workspace.replace(/^local:/, '')}/Weekly.md` });
    const { tabId, content: baseContent } = activeTab;

    // A proposal based on older text is not offered.
    expect((await call('/v1/proposals', { method: 'POST', body: { tabId, baseContent: note.body.note.content, content: 'stale' } })).body)
      .toEqual({ error: expect.objectContaining({ code: 'stale' }) });

    // A proposal is shown for review and changes nothing until it is accepted.
    const proposed = baseContent.replace('ships first', 'ships in March');
    const offered = await call<'proposal'>('/v1/proposals', { method: 'POST', body: { tabId, baseContent, content: proposed } });
    expect(offered).toEqual({ status: 202, body: { proposalId: expect.any(String), status: 'pending' } });
    const { proposalId } = offered.body;
    const dialog = page.getByRole('dialog', { name: /An agent proposed changes to Weekly/ });
    await expect(dialog).toBeVisible();
    await expect(editor).toContainText('ships first');
    expect((await call('/v1/proposals', { method: 'POST', body: { tabId, baseContent, content: 'second' } })).body)
      .toEqual({ error: expect.objectContaining({ code: 'proposal_pending' }) });

    await dialog.getByRole('button', { name: 'Accept' }).click();
    await expect(dialog).toBeHidden();
    await expect(editor).toContainText('ships in March');
    expect((await call(`/v1/proposals/${proposalId}`)).body).toEqual({ proposalId, status: 'accepted' });
    // Accepted text is in the editor, not on disk, and undoes like typing.
    expect(await readFile(join(vault, 'Weekly.md'), 'utf8')).toBe('# Weekly\n\nThe offline plan ships first.\n');
    await editor.click();
    await page.keyboard.press(`${primary}+z`);
    await expect(editor).toContainText('ships first');

    // A discarded proposal leaves the note as it was.
    const current = (await call<'editor'>('/v1/editor')).body.activeTab!.content;
    const second = await call<'proposal'>('/v1/proposals', { method: 'POST', body: { tabId, baseContent: current, content: `${current}\n\nNot wanted.` } });
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await expect(dialog).toBeHidden();
    await expect(editor).not.toContainText('Not wanted.');
    expect((await call<'proposal'>(`/v1/proposals/${second.body.proposalId}`)).body.status).toBe('discarded');

    // A draft opens as a new, unsaved tab.
    expect(await call('/v1/drafts', { method: 'POST', body: { content: '# Agent draft\n\nFrom a script.' } })).toEqual({ status: 201, body: { accepted: true } });
    await expect.poll(async () => (await call<'editor'>('/v1/editor')).body.activeTab?.kind).toBe('draft');
    expect((await call<'editor'>('/v1/editor')).body.activeTab).toMatchObject({ content: '# Agent draft\n\nFrom a script.', unsaved: true, uri: expect.stringMatching(/^draft:\/\/./) });
  } finally {
    // The edited note and the draft are unsaved, so a normal close would stop to ask.
    await killApp(app);
  }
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
    const { port, token } = await readCredentials(credentialsPath);
    expect((await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);

    await settings.getByRole('button', { name: 'Reset Access' }).click();
    await expect.poll(async () => (await readCredentials(credentialsPath)).token).not.toBe(token);

    await expect(settings.getByText('Installed for Claude Code and Codex and other agents.')).toBeVisible();
    expect(await readFile(join(home, '.claude', 'skills', 'hackdesk', 'SKILL.md'), 'utf8')).toContain('name: hackdesk');
    expect(await readFile(join(home, '.agents', 'skills', 'hackdesk', 'SKILL.md'), 'utf8')).toContain('agent-bridge.json');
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
