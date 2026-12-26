import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { connectAgent } from './fixtures/agent';
import { expect, primary, test, type HackDesk } from './fixtures/hackdesk';

type Workspace = { id: string; name: string };

async function connect(home: string) {
  const run = await connectAgent(home);
  const state = async () => JSON.parse((await run('state')).out) as { workspace: string | null; workspaces: Workspace[] };
  return {
    state,
    listFolders: async () => (await state()).workspaces,
    /** The URI and title of each note found, or what is wrong. */
    find: async (text: string, workspace: string) => {
      const { code, out } = await run('search', text, '--workspace', workspace);
      if (code !== 0) return out;
      return out === 'No notes found.\n' ? [] : out.trimEnd().split('\n').map((line) => line.split('\t').slice(0, 2));
    },
    read: (uri: string) => run('read', uri),
  };
}

/** Starts with folders A and B, and only A ever opened. */
async function openOneOfTwo(hackdesk: (options: object) => Promise<HackDesk>) {
  const first = await hackdesk({ vault: { 'A/Alpha.md': '# Alpha\n\nIn A', 'B/Beta.md': '# Beta\n\nIn B' } });
  await writeFile(first.settingsPath, JSON.stringify({
    ...await first.readSettings(),
    localVault: { vaults: ['A', 'B'].map((name) => ({ id: name, path: join(first.vault, name) })), activeVaultId: 'A' },
    agentBridge: { enabled: true },
  }));
  const desk = await first.crash();
  await expect(desk.page.getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();
  return { ...desk, agent: await connect(desk.home) };
}

const byName = (folders: Workspace[], name: string) => folders.find((folder) => folder.name === name)!;

test('search and agents follow files that other programs change, and a forgotten folder leaves both', async ({ hackdesk }) => {
  const { page, vault, agent } = await openOneOfTwo(hackdesk);
  await expect.poll(async () => (await agent.listFolders()).map(({ name }) => name)).toEqual(['A', 'B']);
  const { id: folderA } = byName(await agent.listFolders(), 'A');
  expect((await agent.state()).workspace).toBe(folderA);
  await expect.poll(() => agent.find('Alpha', folderA)).toHaveLength(1);

  // Changed, added and deleted by another program.
  await writeFile(join(vault, 'A', 'Alpha.md'), '# Alpha\n\nzebra');
  await expect.poll(() => agent.find('zebra', folderA)).toEqual([[expect.any(String), 'Alpha']]);
  await writeFile(join(vault, 'A', 'Added.md'), 'giraffe');
  await expect.poll(() => agent.find('giraffe', folderA)).toEqual([[expect.any(String), 'Added']]);
  const added = `vault://${folderA.replace('local:', '')}/Added.md`;
  expect(await agent.find('giraffe', folderA)).toEqual([[added, 'Added']]);
  expect(await agent.read(added)).toEqual({ code: 0, out: 'giraffe' });
  await rm(join(vault, 'A', 'Added.md'));
  await expect.poll(() => agent.find('giraffe', folderA)).toEqual([]);

  await page.keyboard.press(`${primary}+,`);
  await page.getByRole('tab', { name: 'Vault', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.locator('li', { hasText: join(vault, 'A') }).getByRole('button', { name: 'Forget', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Forget Vault', exact: true }).click();
  await expect(settings.locator('li', { hasText: join(vault, 'A') })).toHaveCount(0);
  await expect.poll(async () => (await agent.listFolders()).map(({ name }) => name)).toEqual(['B']);
  expect(await agent.find('zebra', folderA)).toContain(`There is no workspace ${folderA}.`);
  expect((await agent.read(added.replace('Added', 'Alpha'))).code).toBe(1);
  // Its files are still there, and no longer watched.
  await writeFile(join(vault, 'A', 'Later.md'), 'New');
  await expect(stat(join(vault, 'A', '.hackdesk', 'manifest.json'))).resolves.toBeDefined();
  await writeFile(join(vault, 'B', 'Later in B.md'), 'New');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('treeitem', { name: 'Later in B', exact: true })).toBeVisible();
  expect(await readFile(join(vault, 'A', '.hackdesk', 'manifest.json'), 'utf8')).not.toContain('Later.md');
});

test('a file opens in a folder that no window has read yet', async ({ hackdesk }) => {
  const { app, page, vault } = await openOneOfTwo(hackdesk);
  await expect(stat(join(vault, 'B', '.hackdesk'))).rejects.toThrow();
  // As the system hands over a file on macOS.
  const open = (path: string) => app.evaluate(({ app: electronApp }, file) => {
    electronApp.emit('open-file', { preventDefault: () => undefined }, file);
  }, path);

  await open(join(vault, 'B', 'Beta.md'));
  await expect(page.locator('.cm-content')).toContainText('In B');
  await expect(page.getByRole('treeitem', { name: 'Beta', exact: true })).toBeVisible();

  // A folder opens as it is, without a note of it.
  await open(join(vault, 'A'));
  await expect(page.getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();
});
