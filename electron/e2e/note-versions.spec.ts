import { ELECTRON_CHANNELS } from '../src/shared/channels';
import { HACKDESK_THEME_PRESETS, resolveHackDeskTheme } from '../../src/lib/themes';
import { expect, test, type HackDesk, type LaunchOptions } from './fixtures/hackdesk';

const NOTE = { id: 'remote-note', title: 'Roadmap', content: '# Roadmap\n\nShip v2 in November.\n' };

async function openVersionedNote(hackdesk: (options: LaunchOptions) => Promise<HackDesk>) {
  const desk = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [NOTE],
    hackmdState: {
      versions: {
        [NOTE.id]: [
          {
            id: 'v-2', name: 'Before launch', name_source: 'user', description: 'Plan agreed with the team.', created_at: Date.UTC(2026, 9, 14, 10, 30),
            created_by: { user_id: 'u-1', display_name: 'Ada', photo: null }, content: '# Roadmap\n\nShip v2 in October.\n',
          },
          { id: 'v-1', name: '', name_source: 'system', description: null, created_at: Date.UTC(2026, 9, 13, 8), created_by: null, content: '# Roadmap\n' },
        ],
      },
    },
  });
  const { page } = desk;
  await page.getByRole('treeitem', { name: 'Roadmap', exact: true }).dblclick();
  await expect(page.locator('.cm-content')).toContainText('Ship v2 in November.');
  return desk;
}

/** What was written to the note's versions. */
const writes = async ({ hackmdRequests }: HackDesk) => (await hackmdRequests())
  .filter(({ method, path }) => method !== 'GET' && path === `/v1/notes/${NOTE.id}/versions`).map(({ method, body }) => [method, body]);

test('compares a saved version and restores it into the editor', async ({ hackdesk }) => {
  const { app, page, hackmdRequests } = await openVersionedNote(hackdesk);
  const editor = page.locator('.cm-content');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Version History/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Version History' });
  await expect(dialog.getByRole('list', { name: 'Versions' }).getByRole('button')).toHaveText([
    /Current/, /Before launch.*Ada/, /Auto-saved/,
  ]);

  const changes = dialog.getByRole('region', { name: 'Before launch compared with Saved on HackMD' });
  await expect(changes).toContainText('Ship v2 in October.');
  await expect(changes).toContainText('Ship v2 in November.');
  expect((await hackmdRequests()).filter(({ path }) => path.endsWith('/versions/compare')).map(({ search }) => search)).toEqual(['?base=version%3Av-2&target=note_content']);
  const originalStyle = await page.locator('html').getAttribute('style');
  for (const preset of HACKDESK_THEME_PRESETS) {
    for (const mode of ['light', 'dark'] as const) {
      const tokens = resolveHackDeskTheme({ presetId: preset.id, mode });
      await page.evaluate((values) => { for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value); }, tokens);
      await expect.poll(() => changes.locator('pre').first().evaluate((element) => getComputedStyle(element).getPropertyValue('--comparison-background').trim())).toBe(tokens['--background-default']);
    }
  }
  const custom = resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'dark', customSeed: { primary: '#00a896', neutral: '#302d40' } });
  await page.evaluate((values) => { for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value); }, custom);
  await expect.poll(() => changes.locator('pre').first().evaluate((element) => getComputedStyle(element).getPropertyValue('--comparison-foreground').trim())).toBe(custom['--text-default']);
  await page.locator('html').evaluate((element) => (element as HTMLElement).style.setProperty('--font-size-editor', '2rem'));
  const largeFont = await changes.locator('pre').first().evaluate((element) => {
    const style = getComputedStyle(element);
    return { size: Number.parseFloat(style.fontSize), lineHeight: Number.parseFloat(style.lineHeight) };
  });
  expect(largeFont.size).toBe(32);
  expect(largeFont.lineHeight).toBeGreaterThanOrEqual(largeFont.size);
  await page.locator('html').evaluate((element, value) => value === null ? element.removeAttribute('style') : element.setAttribute('style', value), originalStyle);

  const split = dialog.getByRole('button', { name: 'Split view' });
  await expect(split).toBeVisible();
  await split.click();
  await expect(split).toHaveAttribute('aria-pressed', 'true');
  await expect(changes).toContainText('Ship v2 in November.');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(640, 700));
  await expect(split).toHaveCount(0);
  await expect(changes).toContainText('Ship v2 in October.');
  await changes.focus();
  await expect(changes).toBeFocused();
  await dialog.getByRole('button', { name: 'Plain text', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Original patch' })).toContainText('Ship v2 in November.');
  // Capture native copy requests without accessing the system clipboard.
  await app.evaluate(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (_event, text: string) => { (globalThis as { comparisonCopiedText?: string }).comparisonCopiedText = text; });
  }, ELECTRON_CHANNELS.appWriteClipboardText);
  await dialog.getByRole('button', { name: 'Copy full text' }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { comparisonCopiedText?: string }).comparisonCopiedText ?? '')).toContain('Ship v2 in October.');

  await dialog.getByRole('button', { name: 'Show changes' }).click();

  await dialog.getByRole('tab', { name: 'Full text' }).click();
  await expect(dialog.locator('pre.whitespace-pre-wrap', { hasText: 'Ship v2 in October.' }).first()).toBeVisible();

  await dialog.getByRole('button', { name: 'Restore into Editor' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editor).toContainText('Ship v2 in October.');
  await expect(page.getByRole('status', { name: 'Sync state: Unsaved' })).toBeVisible();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await hackmdRequests()).filter(({ method }) => method === 'PATCH').map(({ body }) => (body as { content: string }).content))
    .toEqual(['# Roadmap\n\nShip v2 in October.\n']);
});

test('saves the current content as a named version', async ({ hackdesk }) => {
  const desk = await openVersionedNote(hackdesk);
  const { page } = desk;
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Version History/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Version History' });

  await dialog.getByRole('button', { name: 'Save Version…' }).click();
  const form = dialog.getByRole('form', { name: 'Save version' });
  await form.getByLabel('Name').fill('Launch plan');
  await form.getByRole('button', { name: 'Save Version' }).click();

  await expect(form).toHaveCount(0);
  const rows = dialog.getByRole('list', { name: 'Versions' }).getByRole('button');
  await expect(rows.nth(1)).toHaveText(/Launch plan.*Fake User/);
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');

  // Saving again without changes is explained instead of failing.
  await dialog.getByRole('button', { name: 'Save Version…' }).click();
  await form.getByLabel('Name').fill('Launch plan again');
  await form.getByRole('button', { name: 'Save Version' }).click();
  await expect(form.getByRole('status')).toContainText('nothing new to save');
  expect(await writes(desk)).toEqual([['POST', { base: 'note_content', name: 'Launch plan' }], ['POST', { base: 'note_content', name: 'Launch plan again' }]]);
});

test('names an auto-saved version and edits a named one', async ({ hackdesk }) => {
  const desk = await openVersionedNote(hackdesk);
  const { page } = desk;
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Version History/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Version History' });
  const rows = dialog.getByRole('list', { name: 'Versions' }).getByRole('button');

  await rows.filter({ hasText: 'Auto-saved' }).click();
  await dialog.getByRole('button', { name: 'Name Version…' }).click();
  const nameForm = dialog.getByRole('form', { name: 'Name version' });
  await nameForm.getByLabel('Name').fill('Draft A');
  await nameForm.getByRole('button', { name: 'Name Version' }).click();
  await expect(nameForm).toHaveCount(0);
  await expect(rows.filter({ hasText: 'Draft A' })).toHaveAttribute('aria-current', 'true');

  await rows.filter({ hasText: 'Before launch' }).click();
  await dialog.getByRole('button', { name: 'Edit…' }).click();
  const editForm = dialog.getByRole('form', { name: 'Edit version' });
  await expect(editForm.getByLabel('Description')).toHaveValue('Plan agreed with the team.');
  await editForm.getByLabel('Name').fill('Launch v2');
  await editForm.getByRole('button', { name: 'Save Changes' }).click();
  await expect(editForm).toHaveCount(0);
  await expect(dialog.getByRole('heading', { name: 'Launch v2' })).toBeVisible();

  expect(await writes(desk)).toEqual([
    ['POST', { base: 'version:v-1', name: 'Draft A' }], ['PATCH', { base: 'version:v-2', name: 'Launch v2', description: 'Plan agreed with the team.' }],
  ]);
});
