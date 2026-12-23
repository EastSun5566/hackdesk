import type { ElectronApplication } from '@playwright/test';
import { ELECTRON_CHANNELS } from '../src/shared/channels';
import { HACKDESK_THEME_PRESETS, resolveHackDeskTheme } from '../../src/lib/themes';
import { expect, test, type HackDesk, type LaunchOptions } from './fixtures/hackdesk';

type Fixture = { compares: string[][]; createdVersions: unknown[]; updatedVersions: unknown[] };

const NOTE = { id: 'remote-note', title: 'Roadmap', content: '# Roadmap\n\nShip v2 in November.\n' };

/** The fake HackMD keeps the note, and its versions are answered here. */
async function openVersionedNote(hackdesk: (options: LaunchOptions) => Promise<HackDesk>) {
  const desk = await hackdesk({ settings: { hackmdApiToken: 'fake-hackmd-token' }, fakeHackmd: true, hackmdNotes: [NOTE] });
  const { app, page } = desk;
  await app.evaluate(({ ipcMain }, { channels, current }) => {
    const replace = (channel: string, handler: Parameters<typeof ipcMain.handle>[1]) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, handler);
    };
    type FixtureVersion = {
      id: string; name: string; nameSource: string; description: string | null; createdAtMillis: number;
      createdBy: { userId: string; displayName: string; photo: null } | null; contentAvailable: boolean;
    };
    const versions: FixtureVersion[] = [
      {
        id: 'v-2', name: 'Before launch', nameSource: 'user', description: 'Plan agreed with the team.',
        createdAtMillis: Date.UTC(2026, 9, 14, 10, 30), createdBy: { userId: 'u-1', displayName: 'Ada', photo: null }, contentAvailable: true,
      },
      {
        id: 'v-1', name: '', nameSource: 'system', description: null,
        createdAtMillis: Date.UTC(2026, 9, 13, 8), createdBy: null, contentAvailable: true,
      },
    ];
    const contents: Record<string, string> = {
      'v-2': '# Roadmap\n\nShip v2 in October.\n',
      'v-1': '# Roadmap\n',
    };
    const fixture = { compares: [] as string[][], createdVersions: [] as unknown[], updatedVersions: [] as unknown[] };
    (globalThis as { versionsFixture?: typeof fixture }).versionsFixture = fixture;
    replace(channels.hackmdListNoteVersions, () => ({ versions, page: 1, totalPages: 1, total: versions.length }));
    replace(channels.hackmdCreateNoteVersion, (_event, _noteId: string, input: { name: string; description?: string; base?: string }) => {
      fixture.createdVersions.push(input);
      const named = input.base?.startsWith('version:') ? versions.find((version) => `version:${version.id}` === input.base) : null;
      if (named) {
        Object.assign(named, { name: input.name, nameSource: 'user', description: input.description ?? null });
        return { status: 'created', version: { ...named } };
      }
      if (fixture.createdVersions.length > 1) {
        return { status: 'no_content_change', latestVersionId: 'v-3' };
      }
      const version = {
        id: 'v-3', name: input.name, nameSource: 'user', description: input.description ?? null,
        createdAtMillis: Date.UTC(2026, 9, 15, 7), createdBy: { userId: 'fixture-user', displayName: 'Fixture', photo: null }, contentAvailable: true,
      };
      versions.unshift(version);
      contents['v-3'] = current;
      return { status: 'created', version };
    });
    replace(channels.hackmdUpdateNoteVersion, (_event, _noteId: string, versionId: string, input: { name: string; description: string }) => {
      fixture.updatedVersions.push([versionId, input]);
      const version = versions.find((candidate) => candidate.id === versionId)!;
      Object.assign(version, { name: input.name, description: input.description || null });
      return { ...version };
    });
    replace(channels.hackmdGetNoteVersion, (_event, _noteId: string, versionId: string) => ({
      ...versions.find((version) => version.id === versionId), content: contents[versionId],
    }));
    replace(channels.hackmdCompareNoteVersions, (_event, _noteId: string, base: string, target: string) => {
      fixture.compares.push([base, target]);
      return { unifiedDiff: '@@ -1,3 +1,3 @@\n # Roadmap\n \n-Ship v2 in October.\n+Ship v2 in November.\n' };
    });
  }, { channels: ELECTRON_CHANNELS, current: NOTE.content });
  await page.getByRole('treeitem', { name: 'Roadmap', exact: true }).dblclick();
  await expect(page.locator('.cm-content')).toContainText('Ship v2 in November.');
  return desk;
}

function readFixture(app: ElectronApplication) {
  return app.evaluate(() => (globalThis as unknown as { versionsFixture: Fixture }).versionsFixture);
}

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
  expect((await readFixture(app)).compares).toEqual([['version:v-2', 'note_content']]);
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
  const { app, page } = await openVersionedNote(hackdesk);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Version History/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Version History' });

  await dialog.getByRole('button', { name: 'Save Version…' }).click();
  const form = dialog.getByRole('form', { name: 'Save version' });
  await form.getByLabel('Name').fill('Launch plan');
  await form.getByRole('button', { name: 'Save Version' }).click();

  await expect(form).toHaveCount(0);
  const rows = dialog.getByRole('list', { name: 'Versions' }).getByRole('button');
  await expect(rows.nth(1)).toHaveText(/Launch plan.*Fixture/);
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');

  // Saving again without changes is explained instead of failing.
  await dialog.getByRole('button', { name: 'Save Version…' }).click();
  await form.getByLabel('Name').fill('Launch plan again');
  await form.getByRole('button', { name: 'Save Version' }).click();
  await expect(form.getByRole('status')).toContainText('nothing new to save');
  expect((await readFixture(app)).createdVersions).toEqual([{ name: 'Launch plan' }, { name: 'Launch plan again' }]);
});

test('names an auto-saved version and edits a named one', async ({ hackdesk }) => {
  const { app, page } = await openVersionedNote(hackdesk);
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

  const fixture = await readFixture(app);
  expect(fixture.createdVersions).toEqual([{ name: 'Draft A', base: 'version:v-1' }]);
  expect(fixture.updatedVersions).toEqual([['v-2', { name: 'Launch v2', description: 'Plan agreed with the team.' }]]);
});
