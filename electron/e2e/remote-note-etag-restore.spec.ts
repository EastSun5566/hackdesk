import { _electron as electron, type ElectronApplication } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ELECTRON_CHANNELS } from '../src/shared/channels';
import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';
import { expect, test } from './fixtures/hackdesk';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');

type Fixture = { restores: string[] };

async function launchWithRemoteNote() {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-remote-etag-'));
  await mkdir(join(home, '.hackdesk'));
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify(defaultSettings));
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  const page = await app.firstWindow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Replace remote IPC only, so no credentials or network are needed.
  await app.evaluate(({ ipcMain }, { channels, settings }) => {
    const replace = (channel: string, handler: Parameters<typeof ipcMain.handle>[1]) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, handler);
    };
    const note = {
      id: 'remote-note', shortId: 'remote-note', title: 'Remote', content: 'Saved remote body', teamPath: null,
      tags: [], description: '', permalink: null, publishLink: 'https://hackmd.io/remote-note', folderPaths: [],
      readPermission: 'owner', writePermission: 'owner', createdAtMillis: null, updatedAtMillis: 1,
      lastChangeUser: null, publishedAtMillis: null, publishType: 'edit', tagsUpdatedAtMillis: null,
      titleUpdatedAtMillis: null, userPath: null, etag: 'W/"1"',
    };
    const fixture = { restores: [] as string[], deleted: false };
    (globalThis as { remoteNoteFixture?: typeof fixture }).remoteNoteFixture = fixture;
    replace(channels.settingsGet, () => ({
      ...settings, hasHackmdApiToken: true, hasAppearanceSettings: true,
      shouldShowHackmdOnboarding: false, hasLocalVault: false,
      hackmdCliConfig: { hasAccessToken: false, hasCustomEndpoint: false },
    }));
    replace(channels.hackmdGetCurrentUser, () => ({ source: 'remote', data: {
      id: 'fixture-user', name: 'Fixture', username: 'fixture', email: null, photo: null, teams: [], upgraded: false,
    } }));
    replace(channels.hackmdListTeams, () => ({ source: 'remote', data: [] }));
    replace(channels.hackmdListNotes, () => ({ source: 'remote', data: fixture.deleted ? [] : [{ ...note }] }));
    replace(channels.hackmdGetNote, () => ({ source: 'remote', data: { ...note } }));
    replace(channels.appConfirm, () => ({ confirmed: true }));
    replace(channels.providersCall, (_event, _scheme: string, method: string) => { if (method === 'deleteNote') fixture.deleted = true; });
    replace(channels.hackmdRestoreNote, (event, noteId: string) => {
      fixture.restores.push(noteId);
      fixture.deleted = false;
      event.sender.send(channels.hackmdDidChange, { workspace: null, lists: ['notes', 'trash'], noteIds: [noteId] });
    });
    for (const channel of [channels.hackmdListFolders, channels.hackmdListHistory]) {
      replace(channel, () => ({ source: 'remote', data: [] }));
    }
    replace(channels.hackmdGetFolderOrder, () => ({ source: 'remote', data: {} }));
  }, { channels: ELECTRON_CHANNELS, settings: defaultSettings });
  await page.reload();
  return { app, page };
}

function readFixture(app: ElectronApplication) {
  return app.evaluate(() => (globalThis as unknown as { remoteNoteFixture: Fixture }).remoteNoteFixture);
}

test('checks HackMD with the ETag before each save', async ({ hackdesk }) => {
  const { page, hackmdRequests } = await hackdesk({ settings: { hackmdApiToken: 'fake-hackmd-token' }, fakeHackmd: true });
  const editor = page.locator('.cm-content');
  await page.getByRole('treeitem', { name: 'Alpha', exact: true }).dblclick();
  await expect(editor).toContainText('Alpha body');
  const requests = async () => (await hackmdRequests()).filter(({ path }) => path === '/v1/notes/note-alpha');
  const writes = async () => (await requests()).filter(({ method }) => method === 'PATCH').length;

  await editor.fill('First edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(writes).toBe(1);
  await expect(page.getByRole('tab', { name: /^Alpha\b/ }).locator('[data-sync-state="saved"]')).toBeVisible();
  await editor.fill('Second edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(writes).toBe(2);

  // The second save sends the ETag the note got with the first one.
  const all = await requests();
  const checks = all.flatMap(({ method }, index) => (method === 'PATCH' ? [all[index - 1]] : []));
  expect(checks.map(({ method, ifNoneMatch }) => [method, ifNoneMatch])).toEqual([
    ['GET', 'W/"note-alpha-1"'], ['GET', 'W/"note-alpha-2"'],
  ]);
});

test('restores a deleted personal note from the toast', async () => {
  const { app, page } = await launchWithRemoteNote();
  try {
    await expect(page.locator('.cm-content')).toContainText('Saved remote body');
    const noteRow = page.getByRole('treeitem', { name: 'Remote', exact: true });
    await expect(noteRow).toBeVisible();

    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: /Delete/ }).click();
    const deleteDialog = page.getByRole('alertdialog', { name: 'Delete Note' });
    await expect(deleteDialog).toContainText('Moves the note to HackMD trash. You can undo this right after deleting.');
    await deleteDialog.getByRole('button', { name: 'Delete' }).click();
    await expect(noteRow).toHaveCount(0);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Restored “Remote”.')).toBeVisible();
    await expect(noteRow).toBeVisible();
    expect((await readFixture(app)).restores).toEqual(['remote-note']);
  } finally {
    await killApp(app);
  }
});
