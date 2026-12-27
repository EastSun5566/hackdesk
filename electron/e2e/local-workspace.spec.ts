import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readdir, readFile, realpath, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defaultSettings } from '../../src/lib/settings';
import { connectAgent } from './fixtures/agent';
import { definedEnvironment } from './fixtures/environment';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');
const primary = process.platform === 'darwin' ? 'Meta' : 'Control';

async function launch(home: string) {
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, USERPROFILE: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  await expect.poll(() => app.windows().some((page) => page.url().includes('#/electron'))).toBe(true);
  const page = app.windows().find((candidate) => candidate.url().includes('#/electron'))!;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  return { app, page };
}

async function stop(app: ElectronApplication) {
  await killApp(app);
}

async function openVaultSettings(page: Page) {
  await page.keyboard.press(`${primary}+,`);
  await page.getByRole('tab', { name: 'Vault', exact: true }).click();
}

test('a named local workspace groups folders under one root and survives a restart', async () => {
  test.setTimeout(120_000);
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-local-workspace-'));
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(join(home, 'A'));
  await mkdir(join(home, 'B'));
  const vaultA = await realpath(join(home, 'A'));
  const vaultB = await realpath(join(home, 'B'));
  await writeFile(join(vaultA, 'A note.md'), '# A note\n\nOnly in A.');
  await writeFile(join(vaultB, 'B note.md'), '# B note\n\nOnly in B.');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: {
      vaults: [{ id: 'vault-a', path: vaultA }, { id: 'vault-b', path: vaultB }],
      activeVaultId: 'vault-a',
      workspaces: [],
      activeWorkspaceId: null,
    },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));

  let { app, page } = await launch(home);
  try {
    await expect(page.locator('.cm-content')).toContainText('Only in A.');
    // Without a workspace the sidebar's one root, Files, holds the open folder's notes.
    await expect(page.getByRole('button', { name: 'Collapse Files', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Switch workspace, current: A/ })).toBeVisible();

    await openVaultSettings(page);
    // The create form stays folded away until asked for.
    await page.getByRole('button', { name: 'New workspace', exact: true }).click();
    const form = page.getByRole('group', { name: 'Create a workspace' });
    await form.getByLabel('Workspace name', { exact: true }).fill('Work');
    await form.getByLabel('A', { exact: true }).check();
    await form.getByLabel('B', { exact: true }).check();
    await page.getByRole('button', { name: 'Create workspace', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Edit workspace Work', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // Every folder in the set sits under the one Files root with its own tree.
    await expect(page.getByRole('button', { name: /^Switch workspace, current: Work/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Collapse Files', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide A notes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open B', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'B note', exact: true })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Only in A.');
    // B's note opens straight into the set's tabs: A's tab stays, and B's folder becomes the open one.
    // Pressed on the row's padding, outside its label: the whole row opens the note.
    await page.getByRole('button', { name: 'B note', exact: true }).locator('..').click({ position: { x: 2, y: 2 } });
    await expect(page.locator('.cm-content')).toContainText('Only in B.');
    await expect(page.getByRole('tab', { name: /A note/ })).toHaveCount(1);
    await expect(page.getByRole('tab', { name: /B note/ })).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Switch workspace, current: Work/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open A', exact: true })).toBeVisible();
    // The sidebar never fell back to a loading skeleton while B opened.
    await expect(page.getByRole('status', { name: 'Loading notes' })).toHaveCount(0);

    // B's note saves into B's folder.
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\nEdited in B.');
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => readFile(join(vaultB, 'B note.md'), 'utf8')).toContain('Edited in B.');
    // A's note is still read from A while B is the open folder.
    await page.getByRole('tab', { name: /A note/ }).click();
    await expect(page.locator('.cm-content')).toContainText('Only in A.');
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: /B note/ }).click();
    await expect(page.locator('.cm-content')).toContainText('Edited in B.');
    // A folder header only opens the folder; the note on screen stays.
    await page.getByRole('button', { name: 'Open A', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hide A notes', exact: true })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Edited in B.');
    await page.getByRole('button', { name: 'Open B', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    // Opening B leaves the set in its stored order instead of moving B to the top.
    const sectionOrder = () => page.locator('[data-workspace-folder-id]').evaluateAll((sections) => (
      sections.map((section) => section.querySelector('button[aria-label^="Open "], button[aria-label^="Hide "]')?.getAttribute('aria-label'))
    ));
    await expect.poll(sectionOrder).toEqual(['Open A', 'Hide B notes']);
    // Alt+Up moves B above A without reopening anything.
    await page.getByRole('button', { name: 'Hide B notes', exact: true }).focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(sectionOrder).toEqual(['Hide B notes', 'Open A']);
    await expect(page.locator('.cm-content')).toContainText('Only in B.');
    // Dragging A's header onto the top half of B puts it back first.
    const aHeader = await page.getByRole('button', { name: 'Open A', exact: true }).boundingBox();
    const bHeader = await page.getByRole('button', { name: 'Hide B notes', exact: true }).boundingBox();
    if (!aHeader || !bHeader) throw new Error('Folder headers are not on screen.');
    await page.mouse.move(aHeader.x + 40, aHeader.y + aHeader.height / 2);
    await page.mouse.down();
    await page.mouse.move(aHeader.x + 40, aHeader.y - 10, { steps: 4 });
    await page.mouse.move(bHeader.x + 40, bHeader.y + 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(sectionOrder).toEqual(['Open A', 'Hide B notes']);
    await expect(page.locator('.cm-content')).toContainText('Only in B.');

    await page.getByRole('button', { name: /^Switch workspace, current: Work/ }).click();
    const switcher = page.getByRole('dialog', { name: 'Workspaces' });
    await expect(switcher.getByRole('button', { name: 'Work', exact: true })).toHaveAttribute('aria-current', 'page');
    // The set's row stays folded: its folders are not repeated under it, since the sidebar shows
    // them. Each folder is still offered once below, to open on its own.
    await expect(switcher.getByRole('button', { name: 'Show folders in Work', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(switcher.getByRole('list', { name: 'Folders in Work' })).toHaveCount(0);
    await expect(switcher.getByRole('button', { name: 'A', exact: true })).toHaveCount(1);
    await expect(switcher.getByRole('button', { name: 'B', exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
    // Quit normally: a killed app may not have written its tabs to disk yet.
    await app.close();
  } finally {
    await stop(app);
  }

  // The named working set is stored settings, so the next launch opens onto it.
  ({ app, page } = await launch(home));
  try {
    await expect(page.getByRole('button', { name: /^Switch workspace, current: Work/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Edited in B.');
    // The set's tabs, from both folders, come back with it.
    await expect(page.getByRole('tab', { name: /A note/ })).toHaveCount(1);
    await expect(page.getByRole('tab', { name: /B note/ })).toHaveCount(1);

    // Deleting the set leaves its folders known; the root falls back to the open folder.
    await openVaultSettings(page);
    await page.getByRole('button', { name: 'Delete workspace Work', exact: true }).click();
    await expect(page.getByText('No folders added yet.')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Switch workspace, current: B/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Collapse Files', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open A', exact: true })).toHaveCount(0);
  } finally {
    await stop(app);
  }
});

test('a row in another folder of the set opens that folder first, then does what was asked', async () => {
  test.setTimeout(120_000);
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-local-workspace-switch-'));
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(join(home, 'A'));
  await mkdir(join(home, 'B', 'Plans'), { recursive: true });
  const vaultA = await realpath(join(home, 'A'));
  const vaultB = await realpath(join(home, 'B'));
  await writeFile(join(vaultA, 'A note.md'), '# A note\n\nOnly in A.');
  await writeFile(join(vaultB, 'Plans', 'Plan.md'), '# Plan\n\nIn B, under Plans.');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: {
      vaults: [{ id: 'vault-a', path: vaultA }, { id: 'vault-b', path: vaultB }],
      activeVaultId: 'vault-a',
      workspaces: [{ id: 'work', name: 'Work', vaultIds: ['vault-a', 'vault-b'] }],
      activeWorkspaceId: 'work',
    },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));

  const { app, page } = await launch(home);
  try {
    await expect(page.getByRole('button', { name: /^Switch workspace, current: Work/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide A notes', exact: true })).toBeVisible();

    // A sub-folder of B opens B, then shows that folder open in B's tree.
    await page.getByRole('button', { name: 'Open Plans in B', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Collapse Plans', exact: true })).toBeVisible();
    await expect(page.getByRole('treeitem', { name: 'Plan', exact: true })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Only in A.');

    // A new note asked for in a folder of B, while A is open, opens B and is written there.
    await page.getByRole('button', { name: 'Open A', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hide A notes', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'New note in Plans', exact: true }).click();
    const newNote = page.getByRole('dialog', { name: 'New Note' });
    await expect(newNote.getByRole('button', { name: 'Change location, current: Work / Plans' })).toBeVisible();
    await newNote.getByRole('textbox', { name: 'Title' }).fill('Next steps');
    await newNote.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(() => readdir(join(vaultB, 'Plans')).then((names) => names.sort())).toEqual(['Next steps.md', 'Plan.md']);
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Next steps/ })).toHaveCount(1);

    // From the switcher: A opened on its own leaves the set; then B of the set opens the set first,
    // and B in it once the set is open.
    await page.getByRole('button', { name: /^Switch workspace, current: Work/ }).click();
    let switcher = page.getByRole('dialog', { name: 'Workspaces' });
    await switcher.getByRole('button', { name: 'A', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Switch workspace, current: A/ })).toBeVisible();
    await page.getByRole('button', { name: /^Switch workspace, current: A/ }).click();
    switcher = page.getByRole('dialog', { name: 'Workspaces' });
    await switcher.getByRole('button', { name: 'Show folders in Work', exact: true }).click();
    await switcher.getByRole('button', { name: 'Open B in Work', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Switch workspace, current: Work/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open A', exact: true })).toBeVisible();
  } finally {
    await stop(app);
  }
});

test('undo takes a move back in the folder of the set where it was made', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-local-workspace-undo-'));
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  // What the move leaves in A is in B from the start.
  for (const folder of ['A/Archive', 'A/Trip', 'B/Archive/Trip']) await mkdir(join(home, folder), { recursive: true });
  const vaultA = await realpath(join(home, 'A'));
  const vaultB = await realpath(join(home, 'B'));
  await writeFile(join(vaultA, 'Trip', 'Map.md'), '# Map\n');
  await writeFile(join(vaultB, 'Archive', 'Trip', 'Other.md'), '# Other\n');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: {
      vaults: [{ id: 'vault-a', path: vaultA }, { id: 'vault-b', path: vaultB }],
      activeVaultId: 'vault-a',
      workspaces: [{ id: 'work', name: 'Work', vaultIds: ['vault-a', 'vault-b'] }],
      activeWorkspaceId: 'work',
    },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const list = async (folder: string) => (await readdir(folder)).filter((name) => !name.startsWith('.')).sort();

  const { app, page } = await launch(home);
  try {
    await expect(page.getByRole('button', { name: 'Hide A notes', exact: true })).toBeVisible();
    const row = (name: string) => page.getByRole('tree').getByRole('treeitem', { name, exact: true });
    const from = (await row('Trip').boundingBox())!;
    const to = (await row('Archive').first().boundingBox())!;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 48, from.y + from.height / 2, { steps: 2 });
    await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => list(vaultA)).toEqual(['Archive']);

    await page.getByRole('button', { name: 'Open B', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hide B notes', exact: true })).toBeVisible();
    await page.keyboard.press(`${primary}+z`);
    await page.getByRole('button', { name: 'Open A', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hide A notes', exact: true })).toBeVisible();
    await page.keyboard.press(`${primary}+z`);
    await expect.poll(() => list(vaultA)).toEqual(['Archive', 'Trip']);
    expect(await list(vaultB)).toEqual(['Archive']);
  } finally {
    await stop(app);
  }
});

test('long folders of a set show their rows wherever the list is scrolled to', async () => {
  test.setTimeout(120_000);
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-local-workspace-long-'));
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  for (const folder of ['A', 'B']) await mkdir(join(home, folder, 'Plans'), { recursive: true });
  const vaultA = await realpath(join(home, 'A'));
  const vaultB = await realpath(join(home, 'B'));
  // Notes list by when they last changed, newest first: 00 is each folder's first row and 79 its last.
  await Promise.all([vaultA, vaultB].flatMap((vault) => ['', 'Plans'].flatMap((folder) => Array.from({ length: 80 }, async (_, index) => {
    const name = `${folder || 'Top'} ${String(index).padStart(2, '0')}`;
    const file = join(vault, folder, `${name}.md`);
    await writeFile(file, `# ${name}\n`);
    // Plans 00 is the newest of all, so it is the note that opens.
    const changedAt = new Date(Date.UTC(2026, 0, folder ? 2 : 1, 12, 0, -index));
    await utimes(file, changedAt, changedAt);
  }))));
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: {
      vaults: [{ id: 'vault-a', path: vaultA }, { id: 'vault-b', path: vaultB }],
      activeVaultId: 'vault-a',
      workspaces: [{ id: 'work', name: 'Work', vaultIds: ['vault-a', 'vault-b'] }],
      activeWorkspaceId: 'work',
    },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));

  const { app, page } = await launch(home);
  try {
    const scroller = page.locator('aside .scroll-edges-source');
    const scrollTo = (top: number) => scroller.evaluate((element, offset) => { element.scrollTop = offset; }, top);
    // The tallest stretch of the list on screen with no row in it.
    const largestGap = () => scroller.evaluate((element) => {
      const view = element.getBoundingClientRect();
      const rows = [...element.querySelectorAll('.group\\/entity-row')].map((row) => row.getBoundingClientRect())
        .filter((row) => row.height > 0 && row.bottom > view.top && row.top < view.bottom).sort((left, right) => left.top - right.top);
      let filledTo = view.top;
      let gap = 0;
      for (const row of rows) {
        gap = Math.max(gap, row.top - filledTo);
        filledTo = Math.max(filledTo, row.bottom);
      }
      return Math.max(gap, view.bottom - filledTo);
    });
    const height = () => scroller.evaluate((element) => element.scrollHeight);

    await page.getByRole('button', { name: 'Expand all folders', exact: true }).click();
    // Two folders of 160 notes and a subfolder each.
    await expect.poll(height).toBeGreaterThan(320 * 34);
    const total = await height();
    for (const fraction of [0.1, 0.45, 0.5, 0.55, 0.9]) {
      await scrollTo(total * fraction);
      await expect.poll(largestGap, `scrolled to ${fraction}`).toBeLessThan(34);
    }
    await expect(page.getByRole('button', { name: 'Top 00', exact: true })).toHaveCount(0);

    // Closing A moves B's rows up without a scroll.
    await scrollTo(0);
    await page.getByRole('button', { name: 'Collapse A', exact: true }).click();
    await expect.poll(largestGap).toBeLessThan(34);
    await expect(page.getByRole('button', { name: 'Plans 00', exact: true })).toBeInViewport();
    // A row with focus keeps it while it is scrolled out of view.
    const plans = page.getByRole('button', { name: 'Open Plans in B', exact: true });
    await plans.focus();
    await scrollTo(total);
    // The list ends in some blank space.
    await expect.poll(largestGap).toBeLessThan(80);
    await expect(plans).not.toBeInViewport();
    await expect(plans).toBeFocused();
    await expect(page.getByRole('button', { name: 'Top 79', exact: true })).toBeInViewport();
  } finally {
    await stop(app);
  }
});

test('a note an agent edits in another folder waits in that folder', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-local-workspace-'));
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  for (const name of ['A', 'B']) {
    await mkdir(join(home, name));
    await writeFile(join(home, name, `${name} note.md`), `# ${name} note\n\nOnly in ${name}.`);
  }
  // As HackDesk writes it when the folder is added.
  await mkdir(join(home, 'B', '.hackdesk'));
  await writeFile(join(home, 'B', '.hackdesk', 'manifest.json'), JSON.stringify({ version: 1, vaultId: 'folder-b', notes: {} }));
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: {
      vaults: [{ id: 'vault-a', path: await realpath(join(home, 'A')) }, { id: 'vault-b', path: await realpath(join(home, 'B')) }],
      activeVaultId: 'vault-a',
      workspaces: [],
      activeWorkspaceId: null,
    },
    agentBridge: { enabled: true },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));

  const { app, page } = await launch(home);
  try {
    await expect(page.locator('.cm-content')).toContainText('Only in A.');
    const agent = await connectAgent(home);
    expect(await agent('edit', 'vault://folder-b/B%20note.md', '--old', 'Only', '--new', 'Edited')).toMatchObject({ code: 0, out: expect.stringContaining('another workspace') });
    await expect(page.getByRole('tab')).toHaveCount(1);

    expect((await agent('run', 'focus-workspace', '--workspace', 'local:folder-b')).code).toBe(0);
    await expect(page.getByRole('button', { name: 'Agent edits in B note' })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Edited in B.');
  } finally {
    await stop(app);
  }
});
