import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');

const NOTE = [
  '# Trip', '', 'Five days.', '',
  '## Getting there', '', 'Fly.', '',
  '### Tickets', '', 'Early.', '',
  '---', '',
  '## Stay', '', 'Central.', '',
  '## Days', '', ...Array.from({ length: 80 }, (_, index) => `Line ${index}\n`),
  '## Costs', '', 'Too much.', '',
].join('\n');

const outline = (page: Page) => page.getByRole('tree', { name: 'Outline' });
const row = (page: Page, name: string) => outline(page).getByRole('treeitem', { name, exact: true });
const rows = (page: Page) => outline(page).getByRole('treeitem').evaluateAll((items) => (
  items.map((item) => `${item.getAttribute('aria-level')} ${item.getAttribute('aria-label')}`)
));

async function drag(page: Page, name: string, onto: string, dx = 0) {
  const from = (await row(page, name).boundingBox())!;
  const to = (await row(page, onto).boundingBox())!;
  const x = from.x + 200;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, to.y + 40);
  await page.mouse.move(x + dx, to.y + 2);
  await expect(page.locator('[data-drop-line]')).toBeVisible();
  await page.mouse.up();
}

test('a note\'s outline goes to its sections and moves them, and undoes that', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hackdesk-outline-view-'));
  const vault = join(directory, 'vault');
  await mkdir(join(directory, '.hackdesk'), { recursive: true });
  await mkdir(vault, { recursive: true });
  await writeFile(join(vault, 'Trip.md'), NOTE);
  await writeFile(join(directory, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings, localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' }, onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(directory, 'user-data')}`, `--hackdesk-home=${directory}`], cwd: repoRoot, env });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const editor = page.locator('.cm-content');
    await expect(editor).toContainText('Getting there');

    // The outline takes the keyboard, and the app's own keys still work from it.
    await page.getByRole('button', { name: 'Show Outline' }).click();
    await expect(row(page, 'Trip')).toBeFocused();
    await expect(editor).toHaveCount(0);
    const before = ['1 Trip', '2 Getting there', '3 Tickets', '2 Stay', '2 Days', '2 Costs'];
    expect(await rows(page)).toEqual(before);

    // A drag moves the section with what is under it; held to the right, one level deeper.
    await drag(page, 'Costs', 'Getting there');
    await expect.poll(() => rows(page)).toEqual(['1 Trip', '2 Costs', '2 Getting there', '3 Tickets', '2 Stay', '2 Days']);
    await expect(row(page, 'Costs')).toBeFocused();
    await drag(page, 'Costs', 'Stay', 24);
    await expect.poll(() => rows(page)).toEqual(['1 Trip', '2 Getting there', '3 Tickets', '3 Costs', '2 Stay', '2 Days']);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => rows(page)).toEqual(['1 Trip', '2 Costs', '2 Getting there', '3 Tickets', '2 Stay', '2 Days']);
    await expect(row(page, 'Costs')).toBeFocused();
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => rows(page)).toEqual(['1 Trip', '2 Getting there', '3 Tickets', '2 Stay', '2 Costs', '2 Days']);

    // Going to a section brings the editor back there, with the keyboard; what the outline did can still be undone.
    await row(page, 'Days').click();
    await expect(editor).toBeFocused();
    await expect(editor.locator('.cm-line', { hasText: /Days$/ })).toBeInViewport();
    await page.getByRole('button', { name: 'Show Outline' }).click();
    await expect(row(page, 'Days')).toBeFocused();
    for (let step = 0; step < 3; step += 1) await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => rows(page)).toEqual(before);

    // Beside its editor, the outline follows the typing, and going to a section leaves it open. The note is as it
    // was saved again, so its draft goes just as it is split.
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(outline(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Show Outline' }).first().click();
    await expect(editor).toBeFocused();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('## Packing\n');
    await expect(row(page, 'Packing')).toBeVisible();
    await expect(editor.locator('.cm-line', { hasText: 'Five days.' })).toHaveCount(0);
    await row(page, 'Trip').click();
    await expect(editor.locator('.cm-line', { hasText: 'Five days.' })).toBeInViewport();
    await expect(row(page, 'Trip')).toBeFocused();

    // The editor beside it takes a move back, too, as one step.
    await row(page, 'Stay').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => rows(page)).toEqual(['1 Trip', '2 Stay', '2 Getting there', '3 Tickets', '2 Days', '2 Costs', '2 Packing']);
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => rows(page)).toEqual([...before, '2 Packing']);
  } finally {
    // The note has unsaved changes, which would hold the app open.
    await killApp(app);
  }
});
