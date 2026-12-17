import type { Page } from '@playwright/test';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, primary, test } from './fixtures/hackdesk';

test.skip(process.platform !== 'linux', 'Only the Linux AppImage needs its own applications menu entry');

async function openSettings(page: Page, section: string) {
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press(`${primary}+,`);
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await dialog.getByRole('tab', { name: section, exact: true }).click();
  return dialog;
}

test('adds the AppImage to the applications menu from Settings, and removes it', async ({ hackdesk }) => {
  // What the AppImage runtime provides: the mounted image in APPDIR, the file itself in APPIMAGE.
  const mount = await mkdtemp(join(tmpdir(), 'hackdesk-appimage-mount-'));
  await writeFile(join(mount, 'hackdesk.desktop'), [
    '[Desktop Entry]',
    'Name=HackDesk',
    'Exec=AppRun %U',
    'Type=Application',
    'Icon=hackdesk',
    'StartupWMClass=hackdesk',
    'X-AppImage-Version=2.0.0',
    '',
  ].join('\n'));
  await writeFile(join(mount, 'hackdesk.png'), 'png');
  const appImage = join(mount, 'My Apps', 'HackDesk.AppImage');
  await mkdir(join(mount, 'My Apps'));
  process.env.APPDIR = mount;
  process.env.APPIMAGE = appImage;

  try {
    const { page, home } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    // The fixture points XDG_DATA_HOME into the test's home.
    const entryPath = join(home, 'xdg-data/applications/hackdesk.desktop');
    const iconPath = join(home, 'xdg-data/icons/hicolor/512x512/apps/hackdesk.png');
    const settings = await openSettings(page, 'General');

    await settings.getByRole('button', { name: 'Add to Menu' }).click();

    await expect(settings.getByText(/^HackDesk is in your applications menu/)).toBeVisible();
    const entry = await readFile(entryPath, 'utf8');
    expect(entry).toContain(`Exec="${appImage}" %U\n`);
    expect(entry).toContain(`TryExec=${appImage}\n`);
    expect(entry).toContain(`Icon=${iconPath}\n`);
    expect(entry).toContain('StartupWMClass=hackdesk\n');
    await expect(readFile(iconPath, 'utf8')).resolves.toBe('png');

    await settings.getByRole('button', { name: 'Remove' }).click();

    await expect(settings.getByRole('button', { name: 'Add to Menu' })).toBeVisible();
    await expect(stat(entryPath)).rejects.toThrow(/ENOENT/);
    await expect(stat(iconPath)).rejects.toThrow(/ENOENT/);
  } finally {
    delete process.env.APPDIR;
    delete process.env.APPIMAGE;
  }
});

test('shows no applications menu setting outside an AppImage', async ({ hackdesk }) => {
  const { page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
  const settings = await openSettings(page, 'General');

  await expect(settings.getByRole('heading', { name: 'Window' })).toBeVisible();
  await expect(settings.getByText('Show HackDesk in the applications menu')).toHaveCount(0);
});
