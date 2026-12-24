import type { Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, primary, test, type HackDesk, type LaunchOptions } from './fixtures/hackdesk';
import { readUnsavedTexts, unsavedNotesFolder } from './fixtures/unsaved-notes';

/**
 * Tabs, unsaved text and recent notes the way HackDesk stored them before a note's name had a provider. They
 * are written out here as they were then, so this keeps testing that form whatever the app stores now.
 */

const VAULT = '__hackdesk_local_vault__';

type OldTab = { tabId: string; noteId: string; teamPath: string | null; title: string };
type OldText = { teamPath: string | null; noteId: string; title: string; base: string; text: string; revision?: Revision };
type Revision = { contentHash: string; mtimeMs: number };

const editor = (page: Page) => page.locator('[data-active-pane="true"] .cm-content');
const body = (title: string) => `# ${title}\n\n${title} body`;
const typed = (title: string) => `${body(title)} typed before`;
const oldText = (teamPath: string | null, noteId: string, title: string, revision?: Revision): OldText => ({ teamPath, noteId, title, base: body(title), text: typed(title), revision });

/** A folder's id and those of its notes, which HackDesk writes down once it has opened the folder. */
async function readFolder({ vault }: HackDesk, name: string): Promise<{ id: string; ids: Record<string, string> }> {
  const read = async () => JSON.parse(await readFile(join(vault, name, '.hackdesk', 'manifest.json'), 'utf8').catch(() => '{"notes":{}}')) as { vaultId?: string; notes: Record<string, { id: string }> };
  await expect.poll(async () => Object.keys((await read()).notes).length).toBeGreaterThan(0);
  const { vaultId, notes } = await read();
  return { id: vaultId!, ids: Object.fromEntries(Object.entries(notes).map(([path, note]) => [path.replace('.md', ''), note.id])) };
}

const getAccount = async (page: Page) => {
  const find = () => page.evaluate(() => Object.keys(localStorage).flatMap((key) => /^hackdesk_note_workspace:personal@(.+)$/.exec(key)?.[1] ?? [])[0]);
  await expect.poll(find).toBeTruthy();
  return (await find())!;
};

/** Leaves the data of an earlier version behind, and starts HackDesk on it. */
async function startWith(desk: HackDesk, scopeKey: string, { tabs, texts, recent = [], storage = {} }: {
  tabs: OldTab[];
  texts: OldText[];
  recent?: object[];
  storage?: Record<string, unknown>;
}) {
  const layout = {
    version: 3,
    scopeKey,
    tabs: Object.fromEntries(tabs.map((tab) => [tab.tabId, { kind: 'note', shortId: null, updatedAtMillis: null, ...tab }])),
    panes: [{ paneId: 'note-pane-primary', tabIds: tabs.map(({ tabId }) => tabId), activeTabId: tabs[0].tabId }],
    layout: { type: 'leaf', paneId: 'note-pane-primary' },
    activePaneId: 'note-pane-primary',
    drafts: {},
  };
  await desk.page.evaluate((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, JSON.stringify(value));
    // This page may not store its own tabs over it as it ends.
    Storage.prototype.setItem = () => undefined;
  }, { [`hackdesk_note_workspace:${scopeKey}`]: layout, hackdesk_electron_recent_notes: recent, ...storage });
  // Chromium writes localStorage a moment later.
  await desk.app.evaluate(async ({ session }) => {
    session.defaultSession.flushStorageData();
    await new Promise((resolve) => { setTimeout(resolve, 1000); });
  });
  const folder = unsavedNotesFolder(desk.home);
  await mkdir(folder, { recursive: true });
  await Promise.all(texts.map(({ teamPath, noteId, title, base, text, revision }) => writeFile(join(folder, `${randomUUID()}.json`), JSON.stringify({
    version: 1,
    key: JSON.stringify([scopeKey, `note:${teamPath ?? 'personal'}:${noteId}`]),
    text,
    details: { title, baseTitle: title, baseContent: base, baseRevision: revision },
  }))));
  return desk.crash();
}

/** Every tab is there once with its unsaved text, which it can save. */
async function expectTabs({ page, home }: HackDesk, titles: string[], readSaved: (title: string) => Promise<string | undefined>) {
  await expect(page.getByRole('tab')).toHaveCount(titles.length);
  for (const folder of ['unsaved-notes', 'unsaved-notes-before-rename-v1']) expect(await readUnsavedTexts(home, folder)).toEqual(titles.map(typed).sort());
  for (const title of titles) {
    await page.getByRole('tab', { name: new RegExp(`^${title}\\b`) }).click();
    await expect(editor(page)).toContainText(`${title} body typed before`);
    await editor(page).click();
    await page.keyboard.press(`${primary}+s`);
    await expect.poll(() => readSaved(title)).toBe(typed(title));
  }
  await expect.poll(() => readUnsavedTexts(home)).toEqual([]);
}

async function setLocalVault(desk: HackDesk, workspaces: Array<{ id: string; name: string; vaultIds: string[] }>) {
  await writeFile(desk.settingsPath, JSON.stringify({
    ...await desk.readSettings(),
    localVault: {
      vaults: ['A', 'B'].map((name) => ({ id: `vault-${name.toLowerCase()}`, path: join(desk.vault, name) })),
      activeVaultId: 'vault-a',
      workspaces,
      activeWorkspaceId: workspaces[0]?.id ?? null,
    },
  }));
  return desk.crash();
}

const vault = { 'A/Alpha.md': body('Alpha'), 'A/Beta.md': body('Beta'), 'B/Gamma.md': body('Gamma') };
const pathOf = ({ vault: folder }: HackDesk, title: string) => join(folder, title === 'Gamma' ? 'B' : 'A', `${title}.md`);
const readFiles = (desk: HackDesk) => (title: string) => readFile(pathOf(desk, title), 'utf8');

async function oldVaultText(desk: HackDesk, noteId: string, title: string) {
  const { mtimeMs } = await stat(pathOf(desk, title));
  return oldText(VAULT, noteId, title, { contentHash: createHash('sha256').update(body(title)).digest('hex'), mtimeMs });
}

test('one folder keeps its tabs, unsaved text and recent notes', async ({ hackdesk }) => {
  const first = await setLocalVault(await hackdesk({ vault }), []);
  const { id: vaultId, ids: { Alpha, Beta } } = await readFolder(first, 'A');
  const desk = await startWith(first, `local:${vaultId}`, {
    tabs: [{ tabId: 'tab-1', noteId: Alpha, teamPath: VAULT, title: 'Alpha' }, { tabId: 'tab-2', noteId: Beta, teamPath: VAULT, title: 'Beta' }],
    texts: [await oldVaultText(first, Alpha, 'Alpha'), await oldVaultText(first, Beta, 'Beta')],
    recent: [{ vaultId, noteId: Beta, teamPath: VAULT, title: 'Beta', shortId: 'Beta.md', lastOpenedAtMillis: 2 }],
  });
  const quickOpen = desk.page.getByRole('dialog', { name: 'Quick Open' });
  // Right after launch the window can take the key before its shortcuts are listening.
  await expect(async () => {
    if (!(await quickOpen.isVisible())) await desk.page.keyboard.press(`${primary}+p`);
    await expect(quickOpen).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(quickOpen.getByText('Recent notes')).toBeVisible();
  await expect(quickOpen.getByRole('option', { name: /Beta/ }).first()).toBeVisible();
  await desk.page.keyboard.press('Escape');
  await expect(quickOpen).toBeHidden();
  await expectTabs(desk, ['Alpha', 'Beta'], readFiles(desk));
});

test('several folders keep the tabs and unsaved text of each', async ({ hackdesk }) => {
  const first = await setLocalVault(await hackdesk({ vault }), [{ id: 'work', name: 'Work', vaultIds: ['vault-a', 'vault-b'] }]);
  await expect(first.page.getByRole('button', { name: /^Switch workspace, current: Work/ })).toBeVisible();
  const { Alpha } = (await readFolder(first, 'A')).ids;
  const { Gamma } = (await readFolder(first, 'B')).ids;
  const desk = await startWith(first, 'local-workspace:work', {
    tabs: [{ tabId: 'tab-1', noteId: Alpha, teamPath: VAULT, title: 'Alpha' }, { tabId: 'tab-2', noteId: Gamma, teamPath: VAULT, title: 'Gamma' }],
    texts: [await oldVaultText(first, Alpha, 'Alpha'), await oldVaultText(first, Gamma, 'Gamma')],
  });
  await expectTabs(desk, ['Alpha', 'Gamma'], readFiles(desk));
});

test.describe('HackMD', () => {
  const start = (hackdesk: (options: LaunchOptions) => Promise<HackDesk>, teamPath?: string) => hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: ['Alpha', 'Beta'].map((title) => ({ id: `note-${title.toLowerCase()}`, title, content: body(title), teamPath })),
    hackmdTeams: [{ id: 'team-1', path: 'atlas', name: 'Atlas', visibility: 'private' }],
  });
  const readPatches = (desk: HackDesk) => async (title: string) => (await desk.hackmdRequests())
    .filter(({ method, path }) => method === 'PATCH' && path.endsWith(`/notes/note-${title.toLowerCase()}`))
    .map(({ body: sent }) => (sent as { content?: string }).content).at(-1);

  test('My Workspace keeps its tabs and unsaved text', async ({ hackdesk }) => {
    const first = await start(hackdesk);
    const account = await getAccount(first.page);
    const desk = await startWith(first, `personal@${account}`, {
      tabs: [{ tabId: 'tab-1', noteId: 'note-alpha', teamPath: null, title: 'Alpha' }, { tabId: 'tab-2', noteId: 'note-beta', teamPath: null, title: 'Beta' }],
      texts: [oldText(null, 'note-alpha', 'Alpha'), oldText(null, 'note-beta', 'Beta')],
    });
    await expectTabs(desk, ['Alpha', 'Beta'], readPatches(desk));
  });

  test('a team keeps its tabs and unsaved text', async ({ hackdesk }) => {
    const first = await start(hackdesk, 'atlas');
    const account = await getAccount(first.page);
    const team = { type: 'team', id: 'team-1', teamPath: 'atlas', label: 'Atlas' };
    const desk = await startWith(first, `team:atlas@${account}`, {
      tabs: [{ tabId: 'tab-1', noteId: 'note-alpha', teamPath: 'atlas', title: 'Alpha' }, { tabId: 'tab-2', noteId: 'note-beta', teamPath: 'atlas', title: 'Beta' }],
      texts: [oldText('atlas', 'note-alpha', 'Alpha'), oldText('atlas', 'note-beta', 'Beta')],
      storage: { hackdesk_last_workspace_scope: team, [`hackdesk_last_workspace_scope:${account}`]: team },
    });
    await expect(desk.page.getByRole('button', { name: /^Switch workspace, current: Atlas/ })).toBeVisible();
    await expectTabs(desk, ['Alpha', 'Beta'], readPatches(desk));
  });
});
