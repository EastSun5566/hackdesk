import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { definedEnvironment } from './fixtures/environment';
import { expectStays } from './fixtures/expect-stays';

import { ELECTRON_CHANNELS } from '../src/shared/channels';
import { defaultSettings, type EditorMode } from '../../src/lib/settings';
import { HACKDESK_THEME_PRESETS, resolveHackDeskTheme } from '../../src/lib/themes';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');
const primary = process.platform === 'darwin' ? 'Meta' : 'Control';
const teamNames = ['A very long workspace name for layout checks', 'Second Team'];

async function launchFixture(editorMode: EditorMode = 'helix', navigationFixtures = false, recordKeyboard = false, theme: 'dark' | 'light' = 'dark') {
  const testHome = await mkdtemp(join(tmpdir(), 'hackdesk-ui-'));
  const vault = join(testHome, 'vault');
  await mkdir(join(testHome, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  // The tree lists notes newest first, then by title. Every fixture note gets the same time, so
  // they list by title (Alpha, Beta, …) however far apart a slow machine wrote them.
  const fixtureTime = new Date(Date.UTC(2026, 0, 1));
  const writeFixtureNote = async (name: string, content: string) => {
    await writeFile(join(vault, `${name}.md`), content);
    await utimes(join(vault, `${name}.md`), fixtureTime, fixtureTime);
  };
  await writeFixtureNote('UI fixture', '# UI fixture\n\nTest note for layout checks.\n');
  if (navigationFixtures) {
    for (const folder of ['Projects/Sub', 'Folders only/Last']) await mkdir(join(vault, folder), { recursive: true });
    for (const name of ['Alpha', 'Beta', 'Gamma', ...Array.from({ length: 8 }, (_, i) => `Long document title number ${i}`), 'Projects/Sub/One', 'Projects/Sub/Two', 'Projects/Direct', 'Folders only/Last/Deep']) {
      await writeFixtureNote(name, `# ${name.split('/').at(-1)}\n\nFixture content.\n`);
    }
  }
  const settings = {
    ...defaultSettings,
    hackmdApiToken: 'fake-hackmd-token',
    appearance: { ...defaultSettings.appearance, theme },
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    editor: { mode: editorMode },
    // Teams are pinned by the user only; the layout and reorder checks need pinned rows.
    workspaceNavigation: { pinnedTeamIds: teamNames.map((_, index) => `fixture-team-${index}`) },
  };
  await writeFile(join(testHome, '.hackdesk', 'settings.json'), JSON.stringify(settings));
  await writeFile(join(testHome, 'fake-hackmd.json'), JSON.stringify({
    token: settings.hackmdApiToken,
    user: { id: 'fixture-user', name: 'Fixture User', userPath: 'fixture', email: 'fixture@example.com', photo: null, upgraded: false },
    nextId: 1,
    notes: [{
      id: 'remote-ui', title: 'Remote UI fixture', content: '# Remote UI fixture\n\nTest note for layout checks.', tags: ['playground'],
      description: 'Fixture description', revision: 1,
    }],
    trash: [],
    teams: teamNames.map((name, index) => ({ id: `fixture-team-${index}`, name, path: `fixture-team-${index}`, visibility: 'private' })),
  }));
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({
    args: [join(repoRoot, 'electron/e2e/fixtures/fake-hackmd.cjs'), `--user-data-dir=${join(testHome, 'user-data')}`, `--hackdesk-home=${testHome}`],
    cwd: repoRoot,
    env,
    // Local review recordings use the installed Playwright FFmpeg runtime.
    // CI keeps these behavior checks independent of browser/video downloads.
    recordVideo: recordKeyboard && !process.env.CI ? { dir: test.info().outputPath('recordings'), size: { width: 1440, height: 900 } } : undefined,
  });
  // Until the fixture hands the app to the test, the test cannot end it: end it here if setup fails,
  // or it keeps running, and on Windows it keeps the worker from shutting down.
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByTestId('sidebar-footer').getByRole('button', { name: /^Account: Fixture User/ })).toBeVisible();
    await expect(page.getByRole('treeitem', { name: 'UI fixture', exact: true })).toBeVisible();
    return { app, page, vault };
  } catch (error) {
    await killApp(app);
    throw error;
  }
}

async function dismissBlockingConfirm(page: Page) {
  const dialog = page.getByRole('alertdialog');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!(await dialog.isVisible().catch(() => false))) return;
    const action = dialog.getByRole('button', { name: /^(Close|Close Tab|Close HackDesk)$/ }).first();
    if (await action.count()) await action.click();
    else await page.keyboard.press('Escape');
  }
}

async function stopApp(app: ElectronApplication, recordKeyboard = false) {
  if (recordKeyboard) {
    await dismissBlockingConfirm(await app.firstWindow());
    await app.close();
    return;
  }
  await killApp(app);
}

// Describes the focused element if its outer focus ring is cut off by a clipping ancestor.
async function clippedFocusRing(page: Page) {
  return page.evaluate(() => {
    if (document.documentElement.dataset.inputModality !== 'keyboard') return null;
    const element = document.activeElement as HTMLElement | null;
    if (!element || element === document.body) return null;
    const shadow = getComputedStyle(element).boxShadow;
    if (!shadow || shadow === 'none' || shadow.includes('inset')) return null;
    const rect = element.getBoundingClientRect();
    const ring = 2;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const clipsX = ['hidden', 'auto', 'scroll', 'clip'].includes(style.overflowX);
      const clipsY = ['hidden', 'auto', 'scroll', 'clip'].includes(style.overflowY);
      if (!clipsX && !clipsY) continue;
      const bounds = parent.getBoundingClientRect();
      if ((clipsX && (rect.left - ring < bounds.left - 0.5 || rect.right + ring > bounds.right + 0.5))
        || (clipsY && (rect.top - ring < bounds.top - 0.5 || rect.bottom + ring > bounds.bottom + 0.5))) {
        const name = element.getAttribute('aria-label') || element.id || element.getAttribute('placeholder') || element.getAttribute('name') || element.textContent?.trim().slice(0, 40) || '';
        return `${element.tagName.toLowerCase()}[${element.getAttribute('role') ?? ''}] "${name}"`;
      }
    }
    return null;
  });
}

async function clippedFocusRingsWhileTabbing(page: Page, steps: number) {
  const clipped = new Set<string>();
  for (let step = 0; step < steps; step++) {
    await page.keyboard.press('Tab');
    const found = await clippedFocusRing(page);
    if (found) clipped.add(found);
  }
  return [...clipped];
}

async function openWorkspaceSwitcher(page: Page) {
  const list = page.getByRole('dialog', { name: 'Workspaces' });
  if (!(await list.isVisible())) await page.getByRole('button', { name: /^Switch workspace, current: / }).click();
  await expect(list).toBeVisible();
  await list.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
  return list;
}

/**
 * Clicks a native menu item from the main process. macOS has one application menu; Linux and
 * Windows give each window its own (window.setMenu), which Electron cannot read back, so this
 * records the menus as they are attached and asks the app for a rebuild, which is synchronous.
 * `prefix` matches labels that carry a shortcut hint; `noAccelerator` checks that the item does
 * not register its key natively.
 */
async function clickNativeMenuItem(app: ElectronApplication, section: string, label: string, options: { prefix?: boolean; noAccelerator?: boolean } = {}) {
  await app.evaluate(({ BrowserWindow, Menu }, { section, label, prefix, noAccelerator }) => {
    let menu = process.platform === 'darwin' ? Menu.getApplicationMenu() : null;
    if (!menu) {
      const target = BrowserWindow.getFocusedWindow()
        ?? BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#/electron'));
      if (!target) throw new Error('No main window to read a menu from');
      const prototype = Object.getPrototypeOf(target) as { setMenu: (this: unknown, menu: Electron.Menu | null) => void };
      const setMenu = prototype.setMenu;
      prototype.setMenu = function (this: unknown, attached: Electron.Menu | null) {
        if (this === target) menu = attached;
        return setMenu.call(this, attached);
      };
      try {
        target.emit('page-title-updated', { preventDefault() {} }, target.getTitle());
      } finally {
        prototype.setMenu = setMenu;
      }
    }
    const item = menu?.items.find((candidate) => candidate.label === section)?.submenu?.items
      .find((candidate) => (prefix ? candidate.label.startsWith(label) : candidate.label === label));
    if (!item) throw new Error(`${section} › ${label} menu item is missing`);
    if (noAccelerator && item.accelerator) throw new Error('Context key registered natively');
    item.click(item, undefined, {});
  }, { section, label, prefix: options.prefix ?? false, noAccelerator: options.noAccelerator ?? false });
}

async function switchWorkspace(page: Page, name: string) {
  await (await openWorkspaceSwitcher(page)).getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Workspaces' })).toBeHidden();
}

function treeRow(page: Page, kind: 'note' | 'folder', name: string) {
  return page.locator(`[data-folder-tree-kind="${kind}"]`).filter({ has: page.getByRole('treeitem', { name, exact: true }) });
}

/** The folder a tree row sits in, as a screen reader hears it: the nearest row above it one level up. Null at the top level. */
function treeParentOf(page: Page, kind: 'note' | 'folder', name: string) {
  return page.evaluate(([rowKind, rowName]) => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-folder-tree-kind]')]
      .filter((row) => row.offsetHeight > 0)
      .map((row) => ({ kind: row.dataset.folderTreeKind, item: row.querySelector('[role="treeitem"]')! }));
    const level = (row: typeof rows[number]) => Number(row.item.getAttribute('aria-level'));
    const index = rows.findIndex((row) => row.kind === rowKind && row.item.getAttribute('aria-label') === rowName);
    if (index < 0) return 'missing';
    const parent = rows.slice(0, index).reverse().find((row) => level(row) === level(rows[index]) - 1);
    return parent?.kind === 'folder' ? parent.item.getAttribute('aria-label') : null;
  }, [kind, name] as const);
}

// Hints show after the primary key has been held for a moment (HINT_DELAY_MS in KeyboardNavigation).
async function holdPrimary(page: Page) {
  await page.keyboard.down(primary);
  // Holding the key for a while is the input itself; there is no event to wait for instead.
  // oxlint-disable-next-line playwright/no-wait-for-timeout
  await page.waitForTimeout(500);
}

// Hints cancel while the page is still changing, so hold the key again until they stay.
async function holdForHints(page: Page, target: Locator, ready = () => page.locator('[data-keyboard-navigation-overlay]').isVisible()) {
  await expect.poll(async () => {
    await page.keyboard.up(primary);
    await target.focus();
    await holdPrimary(page);
    return ready();
  }).toBe(true);
}

async function openFixtureNote(page: Page) {
  await switchWorkspace(page, 'vault');
  await page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name: 'UI fixture', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('Test note for layout checks.');
  // Opening a note also requests editor focus; let that finish before moving focus elsewhere.
  await expect(page.locator('.cm-content')).toBeFocused();
}

async function ensureKeyboardModality(page: Page) {
  await page.keyboard.press('Tab');
}

async function expectInsetFocus(locator: Locator, container = false, focusTarget: Locator = locator) {
  await focusTarget.focus();
  await ensureKeyboardModality(locator.page());
  await focusTarget.focus();
  await expect.poll(() => locator.evaluate((element) => getComputedStyle(element).boxShadow)).toContain('inset');
  // Verify that the focused field remains fully inside every clipping ancestor.
  await locator.scrollIntoViewIfNeeded();
  await expect.poll(() => locator.evaluate((element) => {
    const field = element.getBoundingClientRect();
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (!['hidden', 'auto', 'scroll', 'clip'].includes(style.overflowX)) continue;
      const bounds = parent.getBoundingClientRect();
      if (field.left < bounds.left || field.right > bounds.right || field.top < bounds.top || field.bottom > bounds.bottom) return false;
    }
    return true;
  }), { message: container ? 'Tag focus ring is inside its clipping ancestors' : 'Field focus ring is inside its clipping ancestors' }).toBe(true);
}

test('inline preview follows scrolling and reveals source without losing edits', async () => {
  const { app, page } = await launchFixture('standard');
  try {
    await openFixtureNote(page);
    const source = ['Before', ...Array.from({ length: 1000 }, (_, index) => `Line ${index}`), '**bottom** and [link](https://example.com)'].join('\n');
    const content = page.locator('.cm-content');
    await content.focus();
    await page.keyboard.press(`${primary}+a`);
    await page.keyboard.insertText(source);
    const lastLine = content.locator('.cm-line').filter({ hasText: 'bottom' });
    await expect(lastLine).toHaveText('**bottom** and [link](https://example.com)');
    await page.keyboard.press(`${primary}+Home`);
    // The editor renders only visible lines and measures them as they appear, so the bottom can move
    // after the first jump; keep scrolling until the last line is drawn.
    await expect(async () => {
      await page.locator('.cm-scroller').evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await expect(lastLine).toHaveText('bottom and link', { timeout: 500 });
    }).toPass();
    // The line's own syntax reveals with the cursor on it; a link's source only with the cursor in it.
    await lastLine.getByText('bottom', { exact: true }).click();
    await expect(lastLine).toHaveText('**bottom** and link');
    await page.keyboard.press(`${primary}+End`);
    await expect(lastLine).toHaveText('**bottom** and [link](https://example.com)');
    await page.keyboard.type(' edited');
    await expect(lastLine).toHaveText('**bottom** and link edited');
    await page.keyboard.press(`${primary}+z`);
    await expect(lastLine).toHaveText('**bottom** and [link](https://example.com)');
  } finally {
    await stopApp(app);
  }
});

test('palette enabled state and contrast survive real CSS in all built-in themes', async () => {
  const testInfo = test.info();
  const { app, page } = await launchFixture();
  try {
    await page.keyboard.press(`${primary}+p`);
    const input = page.getByRole('combobox', { name: 'Search notes and folders' });
    await input.fill('UI fixture');
    const noteOption = page.getByRole('option', { name: /^UI fixture\b/ }).first();
    await expect(noteOption).toHaveAttribute('data-disabled', 'false');
    await expect(noteOption).toHaveCSS('opacity', '1');
    await expect(noteOption).not.toHaveCSS('pointer-events', 'none');
    await page.mouse.move(0, 0);
    await noteOption.hover();
    await expect(noteOption).toHaveAttribute('aria-selected', 'true');
    await page.mouse.move(0, 0);

    for (const preset of HACKDESK_THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        await page.evaluate((theme) => {
          for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value);
        }, resolveHackDeskTheme({ presetId: preset.id, mode }));
        await input.press('Home');
        await expect(noteOption).toHaveAttribute('aria-selected', 'true');
        const ratios = () => noteOption.evaluate((item) => {
          const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
          const luminance = (values: number[]) => values.slice(0, 3).reduce((sum, value, index) => {
            const c = value / 255;
            return sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index];
          }, 0);
          const contrast = (color: string, background: number[]) => {
            const a = luminance(channels(color));
            const b = luminance(background);
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          };
          const base = channels(getComputedStyle(item.closest('[cmdk-root]')!).backgroundColor);
          const selected = channels(getComputedStyle(item).backgroundColor);
          const opacity = selected[3] ?? 1;
          const painted = selected.slice(0, 3).map((c, i) => c * opacity + base[i] * (1 - opacity));
          return Array.from(item.querySelectorAll('span.truncate')).map((text) => contrast(getComputedStyle(text).color, painted));
        });
        expect((await ratios()).length).toBeGreaterThan(0);
        await expect.poll(async () => Math.min(...await ratios()), { message: `${preset.id} ${mode}` }).toBeGreaterThanOrEqual(4.5);
      }
    }
    await page.evaluate((theme) => {
      for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value);
    }, resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'dark' }));
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('01-palette.png') });
    await noteOption.click();
    await expect(page.getByRole('dialog', { name: 'Quick Open' })).not.toBeVisible();
    await page.keyboard.press(`${primary}+k`);
    await page.getByRole('combobox').fill('New Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Command Palette' })).not.toBeVisible();
    await page.keyboard.press(`${primary}+k`);
    await page.getByRole('combobox').fill('Use Dark Theme');
    const disabled = page.getByRole('option', { name: /^Use Dark Theme\b/ });
    await expect(disabled).toHaveAttribute('aria-disabled', 'true');
    await expect(disabled).toHaveCSS('pointer-events', 'none');
    await page.getByRole('combobox').press('Home');
    await expect(disabled).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByRole('option', { name: /^Show Finder Results/ })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Command Palette' })).not.toBeVisible();
    await expect(page.getByPlaceholder('Search notes', { exact: true })).toHaveValue('Use Dark Theme');
  } finally {
    await stopApp(app);
  }
});

test('focus rings stay visible instead of being cut off by their containers', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    await ensureKeyboardModality(page);
    await page.getByRole('treeitem', { name: 'UI fixture', exact: true }).focus();
    const clipped = await clippedFocusRingsWhileTabbing(page, 60);
    const list = await openWorkspaceSwitcher(page);
    for (const row of await list.locator('[data-workspace-row]').all()) {
      await row.focus();
      const found = await clippedFocusRing(page);
      if (found) clipped.push(`switcher ${found}`);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${primary}+,`);
    await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('combobox', { name: 'Search settings' }).fill('a');
    clipped.push(...(await clippedFocusRingsWhileTabbing(page, 40)).map(found => `settings ${found}`));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${primary}+k`);
    clipped.push(...(await clippedFocusRingsWhileTabbing(page, 10)).map(found => `palette ${found}`));
    // Tabbing may leave focus on a palette control, where the first Escape only clears it.
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Command Palette' })).toBeHidden({ timeout: 500 });
    }).toPass();
    // Note Details, opened from the leader menu.
    await page.locator('.cm-content').focus();
    await page.keyboard.press(`${primary}+j`);
    await expect(page.getByRole('menu', { name: 'Commands' })).toBeVisible();
    await page.keyboard.press('v');
    await page.keyboard.press('d');
    const details = page.locator('[data-hackdesk-focus="inspector"]');
    await expect(details).toBeVisible();
    await details.locator('input, textarea, button').first().focus();
    clipped.push(...(await clippedFocusRingsWhileTabbing(page, 30)).map(found => `details ${found}`));
    expect(clipped).toEqual([]);
  } finally {
    await stopApp(app);
  }
});

test('a keyboard-only tour of the main flows in light theme at a narrow window, with consistent motion', async () => {
  const { app, page } = await launchFixture('standard', true, false, 'light');
  try {
    await page.setViewportSize({ width: 900, height: 700 });
    const shot = (name: string) => page.screenshot({ animations: 'disabled', path: test.info().outputPath(`28-tour-${name}.png`) });
    const leader = async (keys: string) => {
      await page.keyboard.press(`${primary}+j`);
      await expect(page.getByRole('menu', { name: 'Commands' })).toBeVisible();
      for (const key of keys) await page.keyboard.press(key);
    };
    const trigger = page.getByRole('button', { name: /^Switch workspace, current: / });

    // Switch workspaces from the switcher, then return to the Local Vault.
    await page.keyboard.press(`${primary}+1`);
    await expect(trigger).toHaveAccessibleName('Switch workspace, current: My Workspace');
    await leader('gw');
    const switcher = page.getByRole('dialog', { name: 'Workspaces' });
    await expect(switcher.getByRole('button', { name: 'My Workspace', exact: true })).toBeFocused();
    // Arrow keys move between workspaces: My Workspace, then the local folder (History now lives
    // in the sidebar).
    await page.keyboard.press('ArrowDown');
    await expect(switcher.getByRole('button', { name: 'vault', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAccessibleName('Switch workspace, current: vault');

    // Search, move through results, open one.
    await page.keyboard.press('/');
    const search = page.getByRole('textbox', { name: 'Search notes' });
    await expect(search).toBeFocused();
    await page.keyboard.type('Alpha');
    await expect(page.getByRole('status').filter({ hasText: 'Alpha, 1 of 1' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: /^Alpha(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');
    await shot('search');

    // View options holds scope, sort and filters.
    await leader('gv');
    await expect(page.getByRole('menu').getByText('Search In')).toBeVisible();
    await shot('view-options');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // The header is one line: where the note lives, and its buttons.
    await page.locator('.cm-content').click();
    await expect(page.getByRole('navigation', { name: 'Note location' })).toHaveText(/^vault\s*\/\s*Alpha$/);
    await expect(page.getByRole('textbox', { name: 'Note title' })).toHaveCount(0);

    // Rename from the leader menu.
    await leader('nr');
    const rename = page.getByRole('dialog', { name: 'Rename Note' });
    await expect(rename.getByLabel('Title')).toBeFocused();
    await shot('rename');
    await page.keyboard.press(`${primary}+a`);
    await page.keyboard.type('Alpha renamed');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: /^Alpha renamed(?:, .+)?$/ })).toBeVisible();

    // Note Details slides in and out over the note, taking focus and returning it.
    await leader('vd');
    const details = page.locator('[data-active-pane="true"] [data-state]').filter({ has: page.getByRole('complementary', { name: 'Note details' }) });
    await expect(details).toHaveAttribute('data-state', 'open');
    expect(await details.evaluate(element => getComputedStyle(element).transitionDuration)).toBe('0.2s');
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[data-hackdesk-focus="inspector"]')))).toBe(true);
    await shot('details');
    await page.keyboard.press('Escape');
    await expect(details).toHaveAttribute('data-state', 'closed');
    await expect.poll(() => details.evaluate(element => getComputedStyle(element).opacity)).toBe('0');
    await expect(page.locator('[data-active-pane="true"] .cm-content')).toBeFocused();

    // The sidebar animates its width with the same panel motion.
    const sidebar = page.locator('#note-navigator-panel');
    expect(await sidebar.evaluate(element => getComputedStyle(element).transitionDuration)).toBe('0.2s');
    await page.keyboard.press(`${primary}+b`);
    await expect.poll(async () => (await sidebar.boundingBox())!.width).toBe(0);
    await page.keyboard.press(`${primary}+b`);
    await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeGreaterThan(200);

    // Split, then Hack Mode in and out.
    await page.locator('[data-active-pane="true"] .cm-content').click();
    await page.keyboard.press(`${primary}+\\`);
    await expect(page.locator('section[data-document-pane-id]')).toHaveCount(2);
    await page.keyboard.press(`${primary}+.`);
    await expect(page.locator('.app-chrome')).toHaveAttribute('data-hack-mode', 'true');
    await shot('hack-mode');
    await page.keyboard.press(`${primary}+.`);
    await expect(page.locator('.app-chrome')).not.toHaveAttribute('data-hack-mode');

    // F6 goes around the regions, even with the Hack Mode toast still showing.
    await expect(page.getByRole('region', { name: 'Notifications' }).getByText(/^Hack Mode/)).toBeVisible();
    // Both panes' editors are regions, so the pane tells them apart.
    const focusedZone = () => page.evaluate(() => {
      const zone = document.activeElement?.closest<HTMLElement>('[data-hackdesk-focus]')?.dataset.hackdeskFocus ?? '';
      const pane = document.activeElement?.closest<HTMLElement>('[data-document-pane-id]')?.dataset.documentPaneId;
      return zone === 'editor' && pane ? `editor ${pane}` : zone;
    });
    const visited: string[] = [await focusedZone()];
    for (let step = 0; step < 5; step++) {
      await page.keyboard.press('F6');
      // Focus moves after a frame; wait for it before pressing again.
      await expect.poll(focusedZone).not.toBe(visited.at(-1));
      visited.push(await focusedZone());
    }
    // Around once: the sidebar, the tabs, both editors and back to where it started.
    const [start, ...rest] = visited;
    expect(rest).toEqual(['navigator', 'tabs', 'editor note-pane-primary', start, 'navigator']);

    // A folder in the note's location opens it in the sidebar and moves focus there. Open a note
    // in a folder first, rather than relying on which note the fixture opened.
    await page.getByRole('textbox', { name: 'Search notes' }).focus();
    await page.keyboard.type('Deep');
    await expect(page.getByRole('status').filter({ hasText: 'Deep, 1 of 1' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: /^Deep(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');
    // A non-default sort reorders notes but keeps the folders; the location still reveals the folder.
    await page.getByRole('button', { name: 'View options' }).click();
    await page.getByRole('menu').getByText('Title A-Z', { exact: true }).click();
    await page.keyboard.press('Escape');
    const deepLocation = page.locator('[data-active-pane="true"]').getByRole('navigation', { name: 'Note location' });
    await expect(deepLocation).toHaveText(/Folders only\s*\/\s*Last\s*\/\s*Deep$/);
    await deepLocation.getByRole('button', { name: 'Last', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => {
      const item = document.activeElement?.closest('[data-folder-tree-folder-id]');
      return document.activeElement?.getAttribute('role') === 'treeitem' ? item?.textContent?.trim() ?? '' : '';
    })).toMatch(/^Last/);
    await shot('done');
  } finally {
    await app.evaluate(({ ipcMain }, channel) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => ({ confirmed: true }));
    }, ELECTRON_CHANNELS.appConfirm);
    await stopApp(app);
  }
});

test('workspace switcher rows, gap boundaries and full-height Settings workbench', async () => {
  const testInfo = test.info();
  const { app, page } = await launchFixture();
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    const list = await openWorkspaceSwitcher(page);
    const workspace = list.getByRole('button', { name: `${teamNames[0]}, private`, exact: true });
    const drag = list.getByRole('button', { name: `Reorder ${teamNames[0]}`, exact: true });
    const pin = list.getByRole('button', { name: `Unpin ${teamNames[0]}`, exact: true });
    await expect(list.getByRole('button', { name: 'vault', exact: true })).toBeFocused();
    await page.mouse.move(900, 600);
    const rowBounds = (await workspace.locator('..').boundingBox())!;
    expect(Math.abs((await workspace.boundingBox())!.width - rowBounds.width)).toBeLessThan(1);
    await expect(drag).toHaveCSS('opacity', '0');
    await expect(pin).toHaveCount(0);
    await expect(workspace).toContainText(process.platform === 'darwin' ? '⌘2' : 'Ctrl+2');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('10-switcher-idle.png') });
    await workspace.hover();
    await expect(drag).toHaveCSS('opacity', '1');
    await expect(pin).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('02-switcher-controls.png') });
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(page.getByRole('button', { name: /^Switch workspace, current: / })).toBeFocused();

    // Reorder has its own fixture: dnd-kit briefly suppresses clicks after a drop.
    await openFixtureNote(page);
    const sash = page.getByRole('button', { name: /^Resize sidebar.*Current width/ });
    await expect(sash).toHaveCount(1);
    // The sidebar's handle is the editor's border, with no gap of its own, so the sidebar sits as
    // far from the editor as from the window's edge. It is grabbed on that border.
    expect((await sash.boundingBox())!.width).toBe(0);
    const sidebar = page.locator('#note-navigator-panel');
    const sashBounds = (await sash.boundingBox())!;
    const initialWidth = (await sidebar.boundingBox())!.width;
    await page.mouse.move(sashBounds.x + 1, sashBounds.y + 100);
    await page.mouse.down();
    await page.mouse.move(sashBounds.x + 30, sashBounds.y + 100);
    await page.mouse.up();
    await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeGreaterThan(initialWidth);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('03-panel-boundaries.png') });
    await page.keyboard.press(`${primary}+\\`);
    const separator = page.getByRole('separator', { name: /Resize document panes/ });
    await expect(separator).toBeVisible();
    expect((await separator.boundingBox())!.width).toBe(6);
    await separator.focus();
    await page.keyboard.press('ArrowLeft');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('04-document-panes.png') });

    await page.keyboard.press(`${primary}+,`);
    for (const height of [900, 660]) {
      await page.setViewportSize({ width: 1440, height });
      await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCSS('height', `${Math.min(640, height - 64)}px`);
      const settingsSidebar = page.getByRole('complementary', { name: 'Settings sidebar' });
      const assertFullHeight = async () => {
        await expect.poll(() => settingsSidebar.evaluate((element) => {
          const own = element.getBoundingClientRect();
          const parent = element.parentElement!.getBoundingClientRect();
          return Math.abs(own.bottom - parent.bottom) + Math.abs(own.top - parent.top);
        })).toBeLessThan(1);
      };
      await page.getByRole('tab', { name: 'Shortcuts', exact: true }).click();
      await assertFullHeight();
      const dialogHeight = (await page.getByRole('dialog', { name: 'Settings' }).boundingBox())!.height;
      await page.getByRole('tab', { name: 'General', exact: true }).click();
      await assertFullHeight();
      expect((await page.getByRole('dialog', { name: 'Settings' }).boundingBox())!.height).toBe(dialogHeight);
    }
    await page.getByRole('tab', { name: 'Shortcuts', exact: true }).click();
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('05-settings.png') });
  } finally {
    await stopApp(app);
  }
});

test('workspace keyboard reorder keeps focus and completes the drop', async () => {
  const { app, page } = await launchFixture();
  try {
    const drag = page.getByRole('button', { name: `Reorder ${teamNames[0]}`, exact: true });
    const teamList = (await openWorkspaceSwitcher(page)).getByTestId('workspace-switcher-team-list');
    await drag.focus();
    // KeyboardSensor attaches its listener in the next task; keyup models a real press.
    await drag.press('Space', { delay: 50 });
    await expect(drag).toHaveAttribute('aria-pressed', 'true');
    // The sensor reads arrow keys only once its listener is attached and the rows are measured, both
    // after the drag starts; on a busy machine a press right after pickup moves nothing. Press until
    // the row moves: with two teams, a second press cannot carry it past the last row.
    const row = drag.locator('xpath=ancestor::li');
    await expect(async () => {
      await page.keyboard.press('ArrowDown', { delay: 50 });
      expect(await row.evaluate(element => element.style.transform)).toMatch(/translate3d\(0px, (?!0px)[\d.]+px/);
    }).toPass();
    // The picked-up row moves at once, but the row it is over is set in an effect after that render;
    // a drop before then lands on the row itself. The other row makes way only once it is set.
    const otherRow = teamList.getByRole('listitem').nth(1);
    await expect.poll(() => otherRow.evaluate(element => element.style.transform)).toMatch(/translate3d\(0px, -[\d.]+px/);
    await expect(teamList.getByRole('listitem')).toHaveCount(2);
    await expect(drag).toBeFocused();
    await page.keyboard.press('Space');
    await expect(drag).not.toHaveAttribute('aria-pressed', 'true');
    await expect(teamList.getByRole('listitem').first()).toContainText('Second Team');
    await expect(drag).toBeFocused();
  } finally {
    await stopApp(app);
  }
});

test('the sidebar scrollbar remains clickable beside the resize handle', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    await page.setViewportSize({ width: 1100, height: 420 });
    await page.evaluate(() => { document.documentElement.dataset.scrollbars = 'classic'; });
    const scroller = page.locator('#note-navigator-panel .scroll-edges-source').first();
    await expect.poll(() => scroller.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    const bounds = (await scroller.boundingBox())!;
    const point = { x: bounds.x + bounds.width - 4, y: bounds.y + bounds.height - 12 };
    expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.edge-sash')), point)).toBe(false);
    await page.mouse.click(point.x, point.y);
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  } finally {
    await stopApp(app);
  }
});

test('workspace pointer reorder starts on a stable handle and completes the drop', async () => {
  const { app, page } = await launchFixture();
  try {
    const teamList = (await openWorkspaceSwitcher(page)).getByTestId('workspace-switcher-team-list');
    const drag = page.getByRole('button', { name: `Reorder ${teamNames[0]}`, exact: true });
    const target = page.getByRole('button', { name: 'Second Team, private', exact: true });
    await drag.focus();
    await expect(drag).toBeVisible();
    // Locator hover waits for a stable target before mouse coordinates are sampled.
    await drag.hover();
    const start = (await drag.boundingBox())!;
    const end = (await target.boundingBox())!;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2 + 8);
    await expect(drag).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(start.x + start.width / 2, end.y + end.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(drag).not.toHaveAttribute('aria-pressed', 'true');
    await expect(teamList.getByRole('listitem').first()).toContainText('Second Team');
  } finally {
    await stopApp(app);
  }
});

test('one sidebar switches workspaces from its title, with Trash and Settings near the bottom', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    const trigger = page.getByRole('button', { name: /^Switch workspace, current: / });
    await expect(trigger).toHaveAccessibleName('Switch workspace, current: vault');
    const footer = page.getByTestId('sidebar-footer');
    // Trash belongs to HackMD workspaces: it isn't offered in a Local Vault.
    await expect(page.getByTestId('sidebar-trash-row')).toHaveCount(0);
    // Holding the key also shows which number opens which workspace, beside the sidebar. Hints and the
    // card cancel while the page still changes, so check them together in one look.
    const peekShortcut = process.platform === 'darwin' ? '⌘2' : 'Ctrl+2';
    await holdForHints(page, trigger, () => page.evaluate(({ name, shortcut }) => {
      const hints = document.querySelectorAll('[data-navigation-hint="workspace:switcher"]').length;
      const card = document.querySelector('[data-workspace-peek]');
      const row = card?.querySelectorAll('li')[1]?.textContent ?? '';
      const sidebar = document.getElementById('note-navigator-panel')!.getBoundingClientRect();
      return hints === 1 && row.includes(name) && row.includes(shortcut) && card!.getBoundingClientRect().left >= sidebar.right;
    }, { name: teamNames[0], shortcut: peekShortcut }));
    const peek = page.locator('[data-workspace-peek]');
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('24-workspace-peek.png') });
    await page.keyboard.up(primary);
    await expect(peek).toHaveCount(0);
    await switchWorkspace(page, `${teamNames[0]}, private`);
    await expect(trigger).toHaveAccessibleName(`Switch workspace, current: ${teamNames[0]}`);
    await page.keyboard.press(`${primary}+1`);
    await expect(trigger).toHaveAccessibleName('Switch workspace, current: My Workspace');

    // Trash opens in the sidebar, from its row above the account; Escape goes back to the notes.
    await page.getByTestId('sidebar-trash-row').getByRole('button', { name: 'My Trash' }).click();
    await expect(page.getByRole('button', { name: 'Back to notes' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Back to notes' })).toHaveCount(0);
    await footer.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    // Settings keeps its focus trap until its closing animation ends, then returns focus to where it
    // was opened from. A switcher opened before that loses its focus to both.
    await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toHaveCount(0);

    await page.keyboard.press(`${primary}+b`);
    await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeVisible();
    // The collapsed sidebar stays mounted so its width animates, but nothing in it can be reached.
    await expect(page.locator('#note-navigator-panel')).toHaveAttribute('inert', '');
    await expect.poll(async () => (await page.locator('#note-navigator-panel').boundingBox())!.width).toBe(0);
    await page.keyboard.press(`${primary}+b`);
    await expect(trigger).toBeVisible();

    // The leader menu opens the switcher from the keyboard; arrows move and Enter switches.
    await page.keyboard.press(`${primary}+j`);
    await page.keyboard.press('g');
    await page.keyboard.press('w');
    const list = page.getByRole('dialog', { name: 'Workspaces' });
    await expect(list.getByRole('button', { name: 'My Workspace', exact: true })).toBeFocused();
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('23-workspace-switcher.png') });
    // History lives in the sidebar now; arrows move only between workspace rows.
    await page.keyboard.press('ArrowDown');
    await expect(list.getByRole('button', { name: 'vault', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(list).toBeHidden();
    await expect(trigger).toHaveAccessibleName('Switch workspace, current: vault');
    await expect(page.getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();
  } finally {
    await stopApp(app);
  }
});

test('tab drag, keyboard actions, persistence and pane isolation', async () => {
  const { app, page } = await launchFixture('standard', true);
  const testInfo = test.info();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchWorkspace(page, 'vault');
    // A sidebar pick opens a preview tab that the next pick replaces; a double-click keeps the tab.
    const activeTabSegment = page.locator('[data-hackdesk-focus="tabs"][data-active-tab-segment="true"]');
    const openNote = async (name: string) => {
      await page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name, exact: true }).dblclick();
      await expect(activeTabSegment.getByRole('tab', { name: new RegExp(`^${name}(?:, .+)?$`) })).toHaveAttribute('aria-selected', 'true');
    };
    const strip = activeTabSegment.getByRole('navigation', { name: 'Open documents' });
    const labels = () => strip.locator('[data-tab-title]').allTextContents();
    const dragTab = async (from: string, to: string, cancel = false) => {
      const source = (await strip.getByRole('tab', { name: new RegExp(`^${from}(?:, .+)?$`) }).boundingBox())!;
      const target = (await strip.getByRole('tab', { name: new RegExp(`^${to}(?:, .+)?$`) }).boundingBox())!;
      await page.mouse.move(source.x + 10, source.y + source.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
    };
    // The vault initially opens its first note; close that tab before arranging a known strip.
    await expect(page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();
    await strip.getByRole('button', { name: /^Close / }).first().click();
    for (const name of ['Alpha', 'Beta', 'Gamma']) await openNote(name);
    await expect(page.locator('.cm-content')).toContainText('# Gamma');
    await page.mouse.move(0, 0);
    const closeActiveTab = strip.getByRole('button', { name: 'Close Gamma', exact: true });
    await expect(closeActiveTab).toHaveCSS('opacity', '1');
    const closeBounds = (await closeActiveTab.boundingBox())!;
    expect(Math.min(closeBounds.width, closeBounds.height)).toBeGreaterThanOrEqual(24);
    const closeInactiveTab = strip.getByRole('button', { name: 'Close Alpha', exact: true });
    await expect(closeInactiveTab).toHaveCSS('opacity', '0');
    await strip.getByRole('tab', { name: /^Alpha(?:, .+)?$/ }).hover();
    await expect(closeInactiveTab).toHaveCSS('opacity', '1');
    // The strip scrolls sideways only; the 40px title bar leaves no room for a vertical scrollbar.
    expect(await strip.evaluate(element => element.scrollHeight > element.clientHeight && getComputedStyle(element).overflowY !== 'hidden')).toBe(false);
    // Radius and small text come from the shared scale; text-2xs follows the 14px UI font size.
    const gammaTab = strip.getByRole('tab', { name: /^Gamma(?:, .+)?$/ });
    await expect(gammaTab.locator('xpath=ancestor::li[1]')).toHaveCSS('border-radius', '6px');
    await expect(closeActiveTab).toHaveCSS('border-radius', '4px');
    await expect(page.locator('.text-2xs').first()).toHaveCSS('font-size', '10px');
    await dragTab('Alpha', 'Gamma');
    await expect.poll(labels).toEqual(['Beta', 'Gamma', 'Alpha']);
    await expect(strip.getByRole('tab', { name: /^Gamma(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');
    await dragTab('Alpha', 'Beta', true);
    await expect.poll(labels).toEqual(['Beta', 'Gamma', 'Alpha']);
    await expect(strip.getByRole('tab', { name: /^Gamma(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');

    // Verify drag persistence before testing keyboard actions independently.
    // dnd-kit briefly suppresses native clicks after a pointer drag ends,
    // including the click generated by an immediate Enter keypress.
    await expect.poll(() => page.evaluate(() => Object.entries(localStorage).some(([key, value]) => key.startsWith('hackdesk_note_workspace:') && JSON.parse(value).panes[0].tabIds.map((id: string) => JSON.parse(value).tabs[id].title).join(',') === 'Beta,Gamma,Alpha'))).toBe(true);
    await page.reload();
    await expect.poll(labels).toEqual(['Beta', 'Gamma', 'Alpha']);
    await expect(page.locator('.cm-content')).toContainText('# Gamma');
    await page.getByRole('button', { name: 'Pane actions' }).press('Enter');
    await page.getByRole('menuitem', { name: 'Move Tab Left', exact: true }).press('Enter');
    await expect.poll(labels).toEqual(['Gamma', 'Beta', 'Alpha']);
    await page.getByRole('button', { name: 'Pane actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Move Tab Left', exact: true })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => Object.entries(localStorage).some(([key, value]) => key.startsWith('hackdesk_note_workspace:') && JSON.parse(value).panes[0].tabIds.map((id: string) => JSON.parse(value).tabs[id].title).join(',') === 'Gamma,Beta,Alpha'))).toBe(true);
    await page.reload();
    await expect.poll(labels).toEqual(['Gamma', 'Beta', 'Alpha']);
    await expect(strip.getByRole('tab', { name: /^Gamma(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press(`${primary}+\\`);
    await expect(page.getByRole('separator', { name: /Resize document panes/ })).toBeVisible();
    await openNote('UI fixture');
    const firstPaneNote = () => page.locator('section[data-document-pane-id]').first().locator('.cm-content').innerText();
    const firstPaneText = await firstPaneNote();
    await dragTab('UI fixture', 'Gamma');
    await expect.poll(labels).toEqual(['UI fixture', 'Gamma']);
    expect(await firstPaneNote()).toBe(firstPaneText);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('08-tab-reorder.png') });
    await strip.getByRole('button', { name: 'Close Gamma', exact: true }).click();
    await expect.poll(labels).toEqual(['UI fixture']);
    await expect(strip.getByRole('tab', { name: /^UI fixture(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');
    // A long strip must scroll while dragging towards its edge.
    for (let i = 0; i < 8; i++) await openNote(`Long document title number ${i}`);
    await strip.evaluate(element => { element.scrollLeft = 0; });
    const longTab = strip.getByRole('tab', { name: /^Long document title number 0(?:, .+)?$/ });
    await longTab.scrollIntoViewIfNeeded();
    const source = (await longTab.boundingBox())!;
    const bounds = (await strip.boundingBox())!;
    const initialScroll = await strip.evaluate(element => element.scrollLeft);
    await page.mouse.move(source.x + 10, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width - 5, source.y + source.height / 2, { steps: 15 });
    await expect.poll(() => strip.evaluate(element => element.scrollLeft)).toBeGreaterThan(initialScroll);
    await page.keyboard.press('Escape');
    await page.mouse.up();
  } finally {
    await stopApp(app);
  }
});

test('tree guides connect mixed children and end at the last folder row', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    for (const name of ['Projects', 'Sub', 'Folders only', 'Last']) {
      const expand = page.getByRole('button', { name: `Expand ${name}`, exact: true });
      if (await expand.count()) await expand.click();
    }
    // A row has a guide for each level above it, and each runs unbroken from a folder's first row to its last.
    const assertGuides = async (rowCount: number) => {
      const { rows, problems } = await page.getByRole('tree', { name: 'Folders and notes' }).evaluate((tree) => {
        const shown = (element: HTMLElement) => element.offsetHeight > 0;
        const guides = [...tree.querySelectorAll<HTMLElement>('[data-tree-guide]')].filter(shown).map((guide) => guide.getBoundingClientRect());
        const columns = [...new Set(guides.map((guide) => Math.round(guide.x)))].sort((left, right) => left - right);
        const rows = [...tree.querySelectorAll<HTMLElement>('[data-folder-tree-row-id]')].filter(shown)
          .map((row) => ({ name: row.dataset.folderTreeRowId, box: row.getBoundingClientRect(), level: Number(row.querySelector('[role="treeitem"]')!.getAttribute('aria-level')) }));
        const problems = guides.filter((guide) => Math.abs(guide.width - 1) > 0.1).map(() => 'Guide is not 1px');
        rows.forEach((row, index) => {
          for (let depth = 0; depth < row.level - 1; depth += 1) {
            const next = rows[index + 1];
            const end = next && next.level - 1 > depth ? next.box.top : row.box.bottom;
            let covered = row.box.top;
            for (const guide of guides.filter((candidate) => Math.round(candidate.x) === columns[depth]).sort((left, right) => left.top - right.top)) {
              if (guide.top <= covered + 0.1) covered = Math.max(covered, guide.bottom);
            }
            if (covered < end - 0.5) problems.push(`${row.name} has a gap in guide ${depth}`);
          }
        });
        return { rows: rows.length, problems };
      });
      expect(problems).toEqual([]);
      expect(rows).toBe(rowCount);
    };
    // Four folders and their four notes, the twelve notes at the top level, and the workspace row.
    await expect(page.locator('[data-folder-tree-kind="tag-group"]')).toHaveCount(0);
    await assertGuides(21);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('09-tree-guides.png') });
    await page.getByRole('button', { name: 'Collapse Last', exact: true }).click();
    await assertGuides(20);
    await page.getByRole('button', { name: 'Expand Last', exact: true }).click();
    await assertGuides(21);
  } finally {
    await stopApp(app);
  }
});

test('collapsing the sidebar slides its content out to the left without nudging the sidebar', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // Slowed, so a frame mid-collapse can be measured.
    await page.addStyleTag({ content: '#note-navigator-panel { transition-duration: 1500ms !important; }' });
    const measure = () => page.evaluate(() => {
      const panel = document.getElementById('note-navigator-panel')!.getBoundingClientRect();
      const row = document.querySelector('#note-navigator-panel [data-folder-tree-row-id]')!.getBoundingClientRect();
      const card = document.querySelector('section[data-document-pane-id]')!.getBoundingClientRect();
      return { panelX: panel.x, panelRight: panel.right, rowRight: row.right, cardX: card.x };
    });
    const before = await measure();
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    // Partway through the slowed collapse.
    await expect.poll(async () => (await measure()).panelRight).toBeLessThan(before.panelRight - 20);
    const during = await measure();
    expect(during.panelX).toBe(before.panelX);
    expect(during.panelRight).toBeLessThan(before.panelRight);
    // The content keeps its place against the sidebar's right edge, so it slides out with it.
    expect(during.panelRight - during.rowRight).toBeCloseTo(before.panelRight - before.rowRight, 0);
    await expect.poll(async () => (await measure()).cardX).toBe(6);
  } finally {
    await stopApp(app);
  }
});

test('rows share one hover card and one context menu, and the workspace row keeps its own', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    const card = page.locator('[data-row-card]');
    // A note row's card follows the pointer from row to row.
    await page.getByRole('treeitem', { name: 'Alpha', exact: true }).hover();
    await expect(card).toContainText('Alpha');
    await page.getByRole('treeitem', { name: 'Beta', exact: true }).hover();
    await expect(card).toContainText('Beta');
    await expect(card).not.toContainText('Alpha');
    // The card stays while the pointer is on it, and goes once the pointer leaves both.
    await card.hover();
    // Staying open has no event to wait for: keep checking while a close, and its exit transition, could happen.
    await expectStays(() => card.getAttribute('data-open'), '', 500);
    await expect(card).toContainText('Beta');
    await page.mouse.move(0, 0);
    await expect(card).toHaveCount(0);

    // Each row's menu is its own, and Escape returns to the row it opened from.
    const alpha = page.getByRole('treeitem', { name: 'Alpha', exact: true });
    await alpha.click({ button: 'right' });
    await expect(card).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Duplicate Note' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(alpha).toBeFocused();

    const projects = page.locator('[data-folder-tree-kind="folder"]').filter({ has: page.getByRole('treeitem', { name: 'Projects', exact: true }) });
    await page.getByRole('treeitem', { name: 'Projects', exact: true }).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'New Note Inside' })).toBeVisible();
    await expect(projects.locator('.entity-row-menu')).toHaveCSS('opacity', '1');
    await expect(page.getByRole('menuitem', { name: 'Duplicate Note' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // The workspace row's menu is its own, not a row menu on top of it.
    const filesRow = page.getByRole('treeitem', { name: 'Files', exact: true });
    await filesRow.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'New Folder' })).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    // Focus returns to the row after the menu closes; wait for it so it cannot land after the next focus.
    await expect(filesRow).toBeFocused();

    // Keyboard focus shows a note row's card as hovering does, and it follows the arrow keys.
    await page.mouse.move(0, 0);
    await alpha.focus();
    // The tree tracks the focused row in state; arrow keys move from it once it has caught up.
    await expect(alpha).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('treeitem', { name: 'Beta', exact: true })).toBeFocused();
    await expect(card).toContainText('Beta');
    // Leaving the list puts the card away.
    await page.keyboard.press('F6');
    await expect(card).toHaveCount(0);
  } finally {
    await stopApp(app);
  }
});

test('dropping a folder or a note on the workspace row moves it to the top level', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    for (const name of ['Projects', 'Sub']) {
      const expand = page.getByRole('button', { name: `Expand ${name}`, exact: true });
      if (await expand.count()) await expand.click();
    }
    const rootRow = page.locator('[data-folder-tree-kind="root"]');
    const dragOntoRoot = async (kind: 'note' | 'folder', name: string) => {
      const sourceRow = page.locator(`[data-folder-tree-kind="${kind}"]`).filter({ has: page.getByRole('treeitem', { name, exact: true }) });
      const source = (await sourceRow.getByRole('treeitem', { name, exact: true }).boundingBox())!;
      const target = (await rootRow.boundingBox())!;
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
      await expect(sourceRow, `${name} is dragging`).toHaveAttribute('data-hackdesk-dragging');
      await page.mouse.up();
    };
    const parentOf = (kind: 'note' | 'folder', name: string) => treeParentOf(page, kind, name);

    expect(await parentOf('folder', 'Sub')).toBe('Projects');
    await dragOntoRoot('folder', 'Sub');
    await expect.poll(() => parentOf('folder', 'Sub')).toBeNull();

    expect(await parentOf('note', 'Direct')).toBe('Projects');
    await dragOntoRoot('note', 'Direct');
    await expect.poll(() => parentOf('note', 'Direct')).toBeNull();

    // With the tree scrolled, the workspace row stays pinned on top and still takes the drop.
    for (const name of ['Folders only', 'Last']) {
      const expand = page.getByRole('button', { name: `Expand ${name}`, exact: true });
      if (await expand.count()) await expand.click();
    }
    await page.setViewportSize({ width: 1100, height: 420 });
    const scroller = page.locator('aside .scroll-edges-source');
    // Scroll so Deep sits just under the pinned workspace row.
    await page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name: 'Deep', exact: true }).evaluate(element => {
      const scrollArea = element.closest<HTMLElement>('.scroll-edges-source')!;
      scrollArea.scrollTop += element.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top - 60;
    });
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(40);
    expect(await parentOf('note', 'Deep')).toBe('Last');
    await dragOntoRoot('note', 'Deep');
    await expect.poll(() => parentOf('note', 'Deep')).toBeNull();

    // There is no separate drop area below the tree any more.
    await expect(page.getByText('Move to top level')).toHaveCount(0);
  } finally {
    await stopApp(app);
  }
});

test('with translucency on, the pinned workspace row stays clear and the list masks its edges instead of painting fades', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    for (const name of ['Projects', 'Sub', 'Folders only', 'Last']) {
      const expand = page.getByRole('button', { name: `Expand ${name}`, exact: true });
      if (await expand.count()) await expand.click();
    }
    await page.setViewportSize({ width: 1100, height: 420 });
    // The window material itself needs macOS; what the page does over it is the same everywhere.
    await page.evaluate(() => {
      document.documentElement.dataset.windowVibrancy = '';
      document.documentElement.dataset.sidebarTranslucency = 'medium';
    });
    const scroller = page.locator('aside .scroll-edges-source');
    const measure = () => scroller.evaluate((element) => {
      const pinned = element.querySelector<HTMLElement>('[data-folder-tree-kind="root"]')!;
      const rows = element.querySelector<HTMLElement>('.sidebar-pinned-rows')!;
      return {
        // How far into the rows the mask hides them, and where the pinned row's bottom edge lies.
        cut: Number.parseFloat(getComputedStyle(rows).getPropertyValue('--pinned-rows-cut')),
        edge: pinned.getBoundingClientRect().bottom - rows.getBoundingClientRect().top,
        mask: getComputedStyle(rows).maskImage,
        pinnedBackground: getComputedStyle(pinned).backgroundColor,
        topFade: getComputedStyle(element.querySelector('.edge-fade-top')!).display,
        bottomFade: getComputedStyle(element.querySelector('.edge-fade-bottom')!).display,
        // The list's own mask: its bottom edge fades while rows lie past it, and the pinned row's
        // cut, not this mask, fades the top.
        maskTop: Number.parseFloat(getComputedStyle(element).getPropertyValue('--sidebar-fade-top')),
        maskBottom: Number.parseFloat(getComputedStyle(element).getPropertyValue('--sidebar-fade-bottom')),
        scrollerMask: getComputedStyle(element).maskImage,
      };
    });

    // At rest the rows start below the pinned row and nothing is masked.
    let state = await measure();
    expect(state.edge).toBeLessThanOrEqual(0);
    expect(state.cut).toBe(0);
    expect(state.mask).toContain('linear-gradient');
    // Rows lie past the bottom edge: masked there, with no opaque fade painted over the material.
    expect(state.bottomFade).toBe('none');
    expect(state.scrollerMask).toContain('linear-gradient');
    await expect.poll(async () => (await measure()).maskBottom).toBe(32);
    expect(state.maskTop).toBe(0);

    // Scrolled, the pinned row paints nothing (the material shows through it, as around it) and the
    // rows are cut exactly at its bottom edge; no opaque fade is drawn over them either.
    // The end of the list too: the cut must keep tracking 1:1 far from the range's start.
    for (const top of [20, 60, Number.MAX_SAFE_INTEGER]) {
      const scrolled = await scroller.evaluate((element, offset) => {
        element.scrollTo({ top: offset });
        return element.scrollTop;
      }, top);
      await expect.poll(async () => (await measure()).edge).toBeGreaterThan(scrolled - 10);
      // The timeline catches up on the next frame.
      await expect.poll(async () => {
        const { cut, edge } = await measure();
        return Math.abs(cut - edge);
      }).toBeLessThan(1);
    }
    state = await measure();
    expect(state.pinnedBackground).toBe('rgba(0, 0, 0, 0)');
    expect(state.topFade).toBe('none');
    expect(state.maskTop).toBe(0);
    // At the end of the list nothing lies past the bottom edge, so it is not faded.
    await expect.poll(async () => (await measure()).maskBottom).toBe(0);
  } finally {
    await stopApp(app);
  }
});

test('a folder dropped on the middle of another moves inside it, on its top edge before it', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    for (const name of ['Projects', 'Sub']) {
      const expand = page.getByRole('button', { name: `Expand ${name}`, exact: true });
      if (await expand.count()) await expand.click();
    }
    const folderRow = (name: string) => treeRow(page, 'folder', name);
    const parentOf = (name: string) => treeParentOf(page, 'folder', name);
    const topLevelFolders = () => page.locator('[data-folder-tree-kind="folder"] [role="treeitem"][aria-level="2"]')
      .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')));
    // Drags `name` onto `target` at `fraction` of its row's height; checks the mark, then drops.
    // Wait for sortable layout transitions before measuring the target after the drag starts.
    const dragFolder = async (name: string, target: string, fraction: number, mark: string) => {
      const source = (await folderRow(name).getByRole('treeitem', { name, exact: true }).boundingBox())!;
      const targetRow = folderRow(target);
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
      await page.mouse.down();
      await page.mouse.move(source.x + source.width / 2 + 8, source.y + source.height / 2, { steps: 2 });
      await expect(folderRow(name)).toHaveAttribute('data-hackdesk-dragging');
      await targetRow.hover({ trial: true });
      const bounds = (await targetRow.boundingBox())!;
      // A fast move must update the target even when there is no second move within that row.
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height * fraction);
      await expect(targetRow).toHaveAttribute('data-drop-placement', mark);
      await page.mouse.up();
      await expect(targetRow).not.toHaveAttribute('data-drop-placement');
    };

    expect(await parentOf('Folders only')).toBeNull();
    await dragFolder('Folders only', 'Projects', 0.5, 'inside');
    await expect.poll(() => parentOf('Folders only')).toBe('Projects');

    expect(await parentOf('Sub')).toBe('Projects');
    await dragFolder('Sub', 'Projects', 0.1, 'before');
    // A local vault lists folders by name, so only the move to the top level shows.
    await expect.poll(() => parentOf('Sub')).toBeNull();
    await expect.poll(topLevelFolders).toEqual(['Projects', 'Sub']);
  } finally {
    await stopApp(app);
  }
});

test('tree rows drag by their title, with no grip on hover', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    const row = (kind: 'note' | 'folder', name: string) => treeRow(page, kind, name);
    const alpha = row('note', 'Alpha');
    const projects = row('folder', 'Projects');
    await alpha.hover();
    await expect(alpha.locator('.lucide-grip-vertical')).toHaveCount(0);
    await projects.hover();
    await expect(projects.getByRole('button', { name: 'Drag Projects', exact: true })).toHaveCSS('opacity', '0');

    // A folder starts dragging from its title; Escape cancels.
    const folderBox = (await projects.getByRole('treeitem', { name: 'Projects', exact: true }).boundingBox())!;
    await page.mouse.move(folderBox.x + folderBox.width / 2, folderBox.y + folderBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(folderBox.x + folderBox.width / 2, folderBox.y + folderBox.height / 2 + 30, { steps: 6 });
    await expect(projects).toHaveAttribute('data-hackdesk-dragging');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(projects).not.toHaveAttribute('data-hackdesk-dragging');

    // A note dropped on a folder by its title moves into it.
    const source = (await alpha.getByRole('treeitem', { name: 'Alpha', exact: true }).boundingBox())!;
    const target = (await projects.getByRole('treeitem', { name: 'Projects', exact: true }).boundingBox())!;
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
    await page.mouse.up();
    // Moving a note opens the folder it went to.
    await expect.poll(() => treeParentOf(page, 'note', 'Alpha')).toBe('Projects');
  } finally {
    await stopApp(app);
  }
});

test('folders and notes move with the keyboard', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    // Picks the row up, moves it up one place, and puts it down.
    const moveUp = async (kind: 'note' | 'folder', name: string) => {
      const row = treeRow(page, kind, name);
      await row.getByRole('treeitem', { name, exact: true }).focus();
      await row.getByRole('button', { name: `Drag ${name}`, exact: true }).focus();
      await page.keyboard.press('Space');
      await expect(row).toHaveAttribute('data-hackdesk-dragging');
      // dnd-kit starts listening for the arrow keys a task after the drag starts, with no event for it.
      const dragging = () => row.evaluate((element) => element.hasAttribute('data-hackdesk-dragging'));
      await expectStays(dragging, true, 200);
      await page.keyboard.press('ArrowUp');
      // The next key must not arrive before the move is measured, for which there is no event either.
      await expectStays(dragging, true, 400);
      await page.keyboard.press('Space');
      await expect(row).not.toHaveAttribute('data-hackdesk-dragging');
    };

    // Picked up, the first note at the top level is already over the folder above it, Projects; one
    // more up is Folders only.
    await moveUp('note', 'Alpha');
    await expect.poll(() => treeParentOf(page, 'note', 'Alpha')).toBe('Folders only');

    // Up from Projects' first subfolder is Projects' own place, at the top level.
    await page.getByRole('button', { name: 'Expand Projects', exact: true }).click();
    expect(await treeParentOf(page, 'folder', 'Sub')).toBe('Projects');
    await moveUp('folder', 'Sub');
    await expect.poll(() => treeParentOf(page, 'folder', 'Sub')).toBeNull();
  } finally {
    await stopApp(app);
  }
});

test('a folder longer than the sidebar works from end to end', async () => {
  const { app, page, vault } = await launchFixture('standard', true);
  try {
    await mkdir(join(vault, 'Archive'));
    const time = new Date(Date.UTC(2026, 0, 1));
    await Promise.all(Array.from({ length: 200 }, async (_, index) => {
      const file = join(vault, 'Archive', `Entry ${String(index).padStart(3, '0')}.md`);
      await writeFile(file, `# Entry ${String(index).padStart(3, '0')}\n`);
      await utimes(file, time, time);
    }));
    await switchWorkspace(page, 'vault');
    await page.getByRole('button', { name: 'Expand Archive', exact: true }).click();
    const item = (name: string) => page.getByRole('tree').getByRole('treeitem', { name, exact: true });
    const scroller = page.locator('aside .scroll-edges-source');

    // The keyboard reaches both ends, and the row it lands on is in view.
    await item('Archive').focus();
    await page.keyboard.press('End');
    await expect(item('UI fixture')).toBeFocused();
    await expect(item('UI fixture')).toBeInViewport({ ratio: 1 });
    await expect(item('Entry 199')).toHaveAttribute('aria-level', '3');
    expect(await treeParentOf(page, 'note', 'Alpha')).toBeNull();
    await page.keyboard.press('Home');
    await expect(item('Files')).toBeFocused();
    await expect(item('Archive')).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('ArrowDown');
    await expect(item('Archive')).toBeFocused();
    await expect(item('Archive')).toBeInViewport({ ratio: 1 });

    // A focused row keeps focus while it is scrolled out of view, and the arrow keys go on from it.
    await page.keyboard.press('ArrowDown');
    await expect(item('Entry 000')).toBeFocused();
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(item('UI fixture')).toBeInViewport();
    await page.keyboard.press('ArrowDown');
    await expect(item('Entry 001')).toBeFocused();
    await expect(item('Entry 001')).toBeInViewport({ ratio: 1 });

    // Going back to a note's tab scrolls the tree to its row.
    await item('Entry 001').dblclick();
    await expect(page.locator('.cm-content')).toContainText('Entry 001');
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await item('Alpha').dblclick();
    await expect(page.locator('.cm-content')).toContainText('Alpha');
    await expect(item('Entry 001')).not.toBeInViewport();
    await page.getByRole('tab', { name: /Entry 001/ }).click();
    await expect(item('Entry 001')).toBeInViewport({ ratio: 1 });

    // A note dropped beside the folder's last notes goes into it, with the folder's own row far above.
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(item('Beta')).toBeInViewport({ ratio: 1 });
    // At the bottom, so the folder's last note is not under the pinned workspace row, however low the window is.
    await item('Beta').evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await expect(item('Entry 199')).toBeInViewport({ ratio: 1 });
    const source = (await item('Beta').boundingBox())!;
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    // Far enough to start the drag, then onto the target wherever the rows are by then.
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2 - 8, { steps: 2 });
    const target = (await item('Entry 199').boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 });
    await expect(page.getByTestId('note-drop-folder-highlight')).toHaveCount(1);
    await page.mouse.up();
    await item('Archive').focus();
    await expect.poll(() => treeParentOf(page, 'note', 'Beta')).toBe('Archive');
  } finally {
    await stopApp(app);
  }
});

test('notes can drop in a folder note area and back to the root blank space', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    const row = (kind: 'note' | 'folder', name: string) => treeRow(page, kind, name);
    const parentOf = (name: string) => treeParentOf(page, 'note', name);
    const dragTo = async (sourceName: string, target: Locator, horizontalRatio = 0.5, whileOver?: () => Promise<void>) => {
      const sourceBox = (await row('note', sourceName).getByRole('treeitem', { name: sourceName, exact: true }).boundingBox())!;
      const targetBox = (await target.boundingBox())!;
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(targetBox.x + targetBox.width * horizontalRatio, targetBox.y + targetBox.height / 2, { steps: 12 });
      await whileOver?.();
      await page.mouse.up();
    };
    const tree = page.getByTestId('folder-navigator-tree');

    await dragTo('Alpha', row('folder', 'Projects').getByRole('treeitem', { name: 'Projects', exact: true }));
    await expect.poll(() => parentOf('Alpha')).toBe('Projects');
    // Over the margin left of the folder's notes, the whole folder (row and notes) lights up.
    await dragTo('Beta', row('note', 'Alpha').getByRole('treeitem', { name: 'Alpha', exact: true }), 0.02, async () => {
      const highlight = page.getByTestId('note-drop-folder-highlight');
      await expect(highlight).toHaveCount(1);
      const highlightBox = (await highlight.boundingBox())!;
      const folderBox = (await row('folder', 'Projects').boundingBox())!;
      const alphaBox = (await row('note', 'Alpha').boundingBox())!;
      expect(highlightBox.y).toBeLessThanOrEqual(folderBox.y + 1);
      expect(highlightBox.y + highlightBox.height).toBeGreaterThanOrEqual(alphaBox.y + alphaBox.height - 1);
      expect(highlightBox.x).toBeLessThanOrEqual(folderBox.x + 1);
    });
    await expect.poll(() => parentOf('Beta')).toBe('Projects');
    await dragTo('Gamma', row('note', 'Alpha').getByRole('treeitem', { name: 'Alpha', exact: true }), 0.98);
    await expect.poll(() => parentOf('Gamma')).toBe('Projects');

    await dragTo('Beta', page.getByTestId('tree-top-level'), 0.5, async () => {
      const highlight = page.getByTestId('note-drop-root-highlight');
      await expect(highlight).toHaveCount(1);
      // The pointer is in the blank strip at the bottom of the scroll area, so dnd-kit may
      // autoscroll the tree mid-check: measure both rects in the same frame.
      const { highlightBox, treeBox } = await tree.evaluate((treeElement) => {
        const highlightElement = treeElement.querySelector('[data-testid="note-drop-root-highlight"]')!;
        return { highlightBox: highlightElement.getBoundingClientRect().toJSON(), treeBox: treeElement.getBoundingClientRect().toJSON() };
      });
      expect(highlightBox.y).toBeLessThanOrEqual(treeBox.y + 1);
      expect(highlightBox.height).toBeGreaterThanOrEqual(treeBox.height - 1);
    });
    await expect.poll(() => parentOf('Beta')).toBeNull();
  } finally {
    await stopApp(app);
  }
});

for (const editorMode of ['standard', 'vim', 'helix', 'emacs', 'kakoune'] as const) {
  test(`Note Details focus and toast layering in ${editorMode} mode`, async () => {
    const testInfo = test.info();
    const { app, page } = await launchFixture(editorMode);
    try {
      await switchWorkspace(page, 'My Workspace');
      await page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name: 'Remote UI fixture', exact: true }).click();
      await page.getByRole('button', { name: 'Expand note details', exact: true }).click();
      await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('06-note-details.png') });
      await page.getByRole('button', { name: 'Note settings', exact: true }).click();
      const noteSettingsDialog = page.getByRole('dialog', { name: 'Note Settings' });
      await expect(noteSettingsDialog).toBeVisible();
      const tags = noteSettingsDialog.getByRole('textbox', { name: 'Tags', exact: true });
      await tags.focus();
      await expectInsetFocus(tags.locator('..'), true, tags);
      const removeTag = noteSettingsDialog.getByRole('button', { name: 'Remove playground tag', exact: true });
      const removeBounds = (await removeTag.boundingBox())!;
      expect(Math.min(removeBounds.width, removeBounds.height)).toBeGreaterThanOrEqual(24);
      const description = noteSettingsDialog.getByLabel('Description', { exact: true });
      await description.focus();
      await expectInsetFocus(description);
      const folder = noteSettingsDialog.getByRole('combobox', { name: 'Folder', exact: true });
      await page.keyboard.press('Tab');
      await folder.focus();
      await expectInsetFocus(folder);
      await noteSettingsDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(noteSettingsDialog).toBeHidden();

      await page.getByRole('button', { name: 'Share note', exact: true }).click();
      const shareDialog = page.getByRole('dialog', { name: 'Share Note' });
      await expect(shareDialog).toBeVisible();
      const permalink = shareDialog.getByLabel('Permalink', { exact: true });
      await permalink.focus();
      await expectInsetFocus(permalink.locator('..'), true, permalink);
      const read = shareDialog.getByRole('radiogroup', { name: 'Read access', exact: true }).getByRole('radio', { name: 'Private', exact: true });
      await page.keyboard.press('Tab');
      await read.focus();
      await expectInsetFocus(read);
      await shareDialog.locator('form').getByRole('button', { name: 'Close', exact: true }).click();
      await expect(shareDialog).toBeHidden();

      await page.getByRole('button', { name: 'Collapse note details', exact: true }).click();
      await openFixtureNote(page);
      await page.locator('.cm-content').click();
      await page.keyboard.press(`${primary}+f`);
      await expect(page.locator('.cm-panel.cm-search')).toBeVisible();
      await expect(page.locator('.cm-editor')).toHaveCSS('isolation', 'isolate');
      // Save uses real filesystem IPC. Routine saves are quiet; Rename Note confirms with a real
      // notification. It saves right away, from the leader menu in every editor mode.
      await page.keyboard.press(`${primary}+j`);
      await page.keyboard.press('n');
      await page.keyboard.press('r');
      const rename = page.getByRole('dialog', { name: 'Rename Note' });
      await rename.getByLabel('Title').fill(`UI fixture ${editorMode}`);
      await rename.getByRole('button', { name: 'Rename', exact: true }).click();
      const notification = page.getByRole('status').filter({ hasText: `Renamed to “UI fixture ${editorMode}”.` });
      await expect(notification).toBeVisible();
      const bottomPanels = page.locator('.cm-panels-bottom');
      // Find floats as a card over the note, so its top panel container has no height of its own.
      const panels = await bottomPanels.count() ? bottomPanels : page.locator('.cm-panel.cm-search');
      // Force overlap with the real panel regardless of window geometry. Move
      // only the viewport; leave every z-index and stacking context untouched.
      const panel = (await panels.boundingBox())!;
      const viewport = page.getByLabel('Notifications', { exact: true });
      const viewportHeight = (await viewport.boundingBox())!.height;
      await viewport.evaluate((element, top) => {
        element.style.bottom = 'auto';
        element.style.top = `${top}px`;
      }, panel.y + panel.height - viewportHeight - 4);
      const toastBounds = (await notification.boundingBox())!;
      const panelBounds = (await panels.boundingBox())!;
      const left = Math.max(toastBounds.x, panelBounds.x);
      const right = Math.min(toastBounds.x + toastBounds.width, panelBounds.x + panelBounds.width);
      const top = Math.max(toastBounds.y, panelBounds.y);
      const bottom = Math.min(toastBounds.y + toastBounds.height, panelBounds.y + panelBounds.height);
      expect(right - left).toBeGreaterThan(0);
      expect(bottom - top).toBeGreaterThan(0);
      expect(await notification.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), {
        x: (left + right) / 2, y: (top + bottom) / 2,
      })).toBe(true);
      await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('07-toast-status.png') });
    } finally {
      await stopApp(app);
    }
  });
}

test('keyboard foundation separates focus from selection and protects drafts', async () => {
  const { app, page } = await launchFixture('standard', true, true);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchWorkspace(page, 'vault');
    const tree = page.getByRole('tree', { name: 'Folders and notes' });
    const alpha = tree.getByRole('treeitem', { name: 'Alpha', exact: true });
    const beta = tree.getByRole('treeitem', { name: 'Beta', exact: true });
    // Keep Alpha's tab: a single pick opens a preview tab that the next pick would replace.
    await alpha.dblclick();
    await expect(page.getByRole('tab', { name: 'Alpha', exact: true })).toBeVisible();
    await beta.focus();
    await expect(page.locator('.cm-content')).toContainText('# Alpha');
    await beta.press('Enter');
    await expect(page.locator('.cm-content')).toContainText('# Beta');
    const firstTab = page.getByRole('tab', { name: /^Alpha(?:, .+)?$/ });
    const secondTab = page.getByRole('tab', { name: /^Beta(?:, .+)?$/ });
    await secondTab.focus();
    await secondTab.press('ArrowLeft');
    await expect(firstTab).toBeFocused();
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.cm-content')).toContainText('# Beta');
    await firstTab.press('Enter');
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');
    const panelId = await firstTab.getAttribute('aria-controls');
    const panel = page.getByRole('tabpanel');
    await expect(panel).toHaveAttribute('id', panelId!);
    await expect(panel).toHaveAttribute('aria-labelledby', (await firstTab.getAttribute('id'))!);
    // A saved tab is named by its title alone.
    await expect(firstTab).toHaveAccessibleName('Alpha');

    const projects = tree.getByRole('treeitem', { name: 'Projects', exact: true });
    await projects.focus();
    // Native Tab traversal enters on the node, then visits its owned controls.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(projects).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: /^(Expand|Collapse) Projects$/ })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Drag Projects', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(projects).toBeFocused();
    await projects.press('ArrowRight');
    await expect(projects).toHaveAttribute('aria-expanded', 'true');
    await projects.press('ArrowRight');
    await expect(tree.getByRole('treeitem', { name: 'Sub', exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Collapse Projects', exact: true }).click();
    await expect(projects).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.cm-content')).toContainText('# Alpha');
    await alpha.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(alpha).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Drag Alpha', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(alpha).toBeFocused();
    await alpha.press('End');
    await expect(tree.getByRole('treeitem').last()).toBeFocused();
    await page.screenshot({ path: test.info().outputPath('11-tree-keyboard-focus.png'), animations: 'disabled' });
    await writeFile(test.info().outputPath('tree-accessibility.yml'), await tree.ariaSnapshot());

    // Enter on Close goes through the existing draft-confirmation flow.
    await page.locator('.cm-content').fill('Unsaved keyboard navigation draft');
    await expect(firstTab).toHaveAccessibleName('Alpha, Unsaved');
    const close = page.getByRole('button', { name: 'Close Alpha', exact: true });
    await close.focus();
    await close.press('Enter');
    const closeDialog = page.getByRole('alertdialog');
    await expect(closeDialog.getByRole('button', { name: 'Keep Editing' })).toBeVisible();
    await closeDialog.getByRole('button', { name: 'Keep Editing' }).click();
    await expect(firstTab).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText('Unsaved keyboard navigation draft');
    await close.press('Enter');
    await closeDialog.getByRole('button', { name: 'Close Tab' }).click();
    await expect(firstTab).toHaveCount(0);
    await expect(secondTab).toBeFocused();
    await page.screenshot({ path: test.info().outputPath('12-tab-keyboard-focus.png'), animations: 'disabled' });
  } finally { await stopApp(app, false); }
});

test('pane promotion and workspace restore do not replay editor commands', async () => {
  const { app, page } = await launchFixture('standard', true, true);
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openFixtureNote(page);
    await page.getByRole('button', { name: 'Pane actions', exact: true }).press('Enter');
    await page.getByRole('menuitem', { name: 'Split Right', exact: true }).press('Enter');
    const panes = page.locator('[data-document-pane-id][data-active-pane]');
    const left = panes.first();
    const right = panes.last();
    await expect(page.locator('.cm-content')).toHaveCount(2);
    // Count picker requests without leaving native file dialogs open in CI.
    await page.evaluate(() => {
      const original = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== 'file') return original.call(this);
        this.dataset.pickerRequests = String(Number(this.dataset.pickerRequests ?? 0) + 1);
      };
    });
    const attachViaMenu = () => clickNativeMenuItem(app, 'File', 'Attach Image…');
    await left.locator('.cm-content').focus();
    await page.keyboard.press(`${primary}+f`);
    await expect(left.locator('.cm-search')).toBeVisible();
    await left.getByRole('button', { name: 'Close search', exact: true }).click();
    await attachViaMenu();
    await expect(left.locator('input[type="file"]')).toHaveAttribute('data-picker-requests', '1');
    await left.locator('.cm-content').focus();
    await page.keyboard.press('F6');
    await expect(right.locator('.cm-content')).toBeFocused();
    await expect(right.locator('.cm-search')).toHaveCount(0);
    await expect(right.locator('input[type="file"]')).not.toHaveAttribute('data-picker-requests');
    await attachViaMenu();
    await expect(right.locator('input[type="file"]')).toHaveAttribute('data-picker-requests', '1');
    await page.screenshot({ path: test.info().outputPath('14-pane-command-isolation.png'), animations: 'disabled' });
    await left.locator('.cm-content').click();
    await expect(left.locator('.cm-search')).toHaveCount(0);
    await expect(left.locator('input[type="file"]')).toHaveAttribute('data-picker-requests', '1');
    await switchWorkspace(page, 'My Workspace');
    await switchWorkspace(page, 'vault');
    await expect(page.locator('.cm-content')).toHaveCount(2);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.locator('.cm-search')).toHaveCount(0);
    for (const input of await page.locator('input[type="file"]').all()) {
      await expect(input).not.toHaveAttribute('data-picker-requests');
    }
  } finally { await stopApp(app, false); }
});

for (const mode of ['standard', 'vim', 'helix', 'emacs', 'kakoune'] as const) {
  test(`F6 cycles both panes and restores focus in ${mode}`, async () => {
    test.setTimeout(120_000);
    const { app, page } = await launchFixture(mode, true, false);
    try {
      await page.setViewportSize({ width: 1600, height: 900 });
      await openFixtureNote(page);
      await page.getByRole('button', { name: 'Pane actions', exact: true }).press('Enter');
      await page.getByRole('menuitem', { name: 'Split Right', exact: true }).press('Enter');
      const editors = page.locator('.cm-content');
      await expect(editors).toHaveCount(2);
      const activeTabSegment = page.locator('[data-hackdesk-focus="tabs"][data-active-tab-segment="true"]');
      const tree = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
      await tree.focus();
      await page.keyboard.press('F6');
      await expect(activeTabSegment.getByRole('tab', { name: /^UI fixture(?:, .+)?$/ })).toBeFocused();
      await page.keyboard.press('F6');
      await expect(editors.first()).toBeFocused();
      await expect(editors.first().locator('xpath=ancestor::section[@data-active-pane][1]')).toHaveAttribute('data-active-pane', 'true');
      await page.keyboard.press('F6');
      await expect(editors.last()).toBeFocused();
      await page.keyboard.press('F6');
      await expect(tree).toBeFocused();
      await page.keyboard.press('Shift+F6');
      await expect(editors.last()).toBeFocused();
      // A field is remembered on return, while collapsed regions are skipped.
      const search = page.getByPlaceholder('Search notes', { exact: true });
      await search.focus();
      await page.keyboard.press('F6');
      await expect(activeTabSegment.getByRole('tab').first()).toBeFocused();
      await page.keyboard.press('Shift+F6');
      await expect(search).toBeFocused();
      await editors.last().focus();
      await page.keyboard.press('Control+d');
      await expect(search).not.toBeFocused();
      await page.keyboard.press('?');
      await expect(page.getByRole('dialog', { name: 'Keyboard Shortcuts', exact: true })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.getByRole('toolbar', { name: 'Application controls', exact: true }).getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
      await editors.last().focus();
      await page.keyboard.press('F6');
      await expect(activeTabSegment.getByRole('tab').first()).toBeFocused();
      await page.screenshot({ path: test.info().outputPath(`13-f6-${mode}.png`), animations: 'disabled' });
    } finally {
      // Typing ? intentionally dirties Standard mode. Approve only fixture
      // cleanup after the behavior checks; quit confirmation is tested separately.
      await app.evaluate(({ ipcMain }, channel) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => ({ confirmed: true }));
      }, ELECTRON_CHANNELS.appConfirm);
      await stopApp(app, false);
    }
  });
}

test('shortcut help is searchable in light and dark and restores focus', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const note = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    await note.focus();
    await page.keyboard.press('?');
    const help = page.getByRole('dialog', { name: 'Keyboard Shortcuts', exact: true });
    await expect(help).toBeVisible();
    await expect(help.getByPlaceholder('Search keyboard shortcuts')).toBeFocused();
    await expect(help.getByRole('button', { name: 'Current Region: Sidebar' })).toHaveAttribute('aria-pressed', 'true');
    await help.getByRole('button', { name: 'All Actions' }).click();
    await help.getByPlaceholder('Search keyboard shortcuts').fill('half page');
    await expect(help.getByText('Scroll Half Page Down', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('14-shortcut-help-dark.png'), animations: 'disabled' });
    await page.evaluate(theme => { for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value); }, resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'light' }));
    await expect(help.getByText('Scroll Half Page Down', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('16-shortcut-help-light.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
    await expect(note).toBeFocused();
  } finally { await stopApp(app); }
});

test('character shortcuts preserve text input and half-page scrolling preserves the note', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const note = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    const help = page.getByRole('dialog', { name: 'Keyboard Shortcuts', exact: true });
    await note.focus();
    await page.keyboard.press('/');
    const search = page.getByPlaceholder('Search notes', { exact: true });
    await expect(search).toBeFocused();
    await expect(page.locator('[data-search-shortcut]')).toHaveText('/');
    await page.keyboard.type('?/');
    await expect(search).toHaveValue('?/');
    await expect(help).toHaveCount(0);
    await search.fill('');

    // Focused scroll region moves half a page without changing the active note.
    await note.focus();
    const before = await note.evaluate(element => {
      let parent = element.parentElement;
      while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
      if (!parent) throw new Error('Missing navigator scroll region');
      Object.assign(parent.style, { maxHeight: '120px', minHeight: '120px' });
      parent.scrollTop = 0;
      return { top: parent.scrollTop, height: parent.clientHeight };
    });
    await page.keyboard.press('Control+d');
    const after = await note.evaluate(element => {
      let parent = element.parentElement;
      while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
      return parent!.scrollTop;
    });
    expect(after).toBeCloseTo(before.height / 2, 0);
    await expect(page.locator('.cm-content')).toContainText('Test note for layout checks.');
  } finally { await stopApp(app); }
});

test('saved shortcut preferences update hints and disable character shortcuts', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const note = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    const help = page.getByRole('dialog', { name: 'Keyboard Shortcuts', exact: true });
    const search = page.getByPlaceholder('Search notes', { exact: true });
    await note.focus();
    await page.keyboard.press('?');
    await help.getByRole('button', { name: 'Customize in Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    await expect(help).toHaveCount(0);
    await expect(settings).toBeVisible();
    await expect(settings.getByRole('tab', { name: 'Shortcuts', exact: true })).toHaveAttribute('aria-selected', 'true');
    await settings.getByRole('switch', { name: 'Enable ?, / and Space outside text editing' }).uncheck();
    const filter = settings.getByPlaceholder('Search shortcuts', { exact: true });
    await filter.fill('Focus Note Finder');
    const binding = settings.getByRole('button', { name: 'Set shortcut for Focus Note Finder', exact: true });
    await binding.click(); await page.keyboard.press(`${primary}+e`);
    // Shortcuts save at once; closing keeps them.
    await settings.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(settings).toBeHidden();
    // Closed, the search icon names its shortcut in its tooltip.
    await expect.poll(async () => page.locator('label:has(input[name="noteSearch"])').getAttribute('title')).toBe(`Search notes (${process.platform === 'darwin' ? '⌘E' : 'Ctrl+E'})`);
    const shortcutsButton = page.getByRole('note', { name: 'Keys you can press' }).getByRole('button', { name: /Shortcuts/ });
    await expect(shortcutsButton.locator('kbd')).toHaveCount(0);
    await shortcutsButton.click();
    await expect(help).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
    await note.focus(); await page.keyboard.press('?');
    await expect(help).toHaveCount(0);
    await page.keyboard.press('/'); await expect(search).not.toBeFocused();
    await page.keyboard.press(`${primary}+e`); await expect(search).toBeFocused();
    await page.screenshot({ path: test.info().outputPath('15-custom-search-hint.png'), animations: 'disabled' });
  } finally { await stopApp(app); }
});

test('native help and palette region commands restore Workbench focus', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const help = page.getByRole('dialog', { name: 'Keyboard Shortcuts', exact: true });
    // A native menu still exposes help from the editor, without registering ?.
    await page.locator('.cm-content').focus();
    await clickNativeMenuItem(app, 'Help', 'Keyboard Shortcuts', { prefix: true, noAccelerator: true });
    await expect(help).toBeVisible();
    await expect(help.getByRole('button', { name: 'Current Region: Editor' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.press(`${primary}+k`);
    await page.getByRole('combobox', { name: 'Search commands' }).fill('Next Workbench Region');
    await page.getByRole('option', { name: /^Next Workbench Region / }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[data-hackdesk-focus="navigator"]')))).toBe(true);
  } finally { await stopApp(app); }
});

async function useNavigationCode(page: Page, id: string) {
  const hint = page.locator('[data-navigation-hint]');
  const target = page.locator(`[data-navigation-hint="${id}"]`);
  await expect(target).toHaveCount(1, { timeout: 10_000 });
  const code = await target.getAttribute('data-navigation-code');
  if (!code) throw new Error(`Missing navigation code for ${id}`);
  for (const letter of code) await page.keyboard.press(letter);
  await expect(hint).toHaveCount(0);
}

test('a quick Cmd chord in a note moves the cursor without flashing navigation hints', async () => {
  const { app, page } = await launchFixture('standard');
  try {
    await openFixtureNote(page);
    const overlay = page.locator('[data-keyboard-navigation-overlay]');
    await page.locator('.cm-content').click();
    await page.keyboard.press('Home');
    await page.keyboard.down(primary);
    await page.keyboard.press(process.platform === 'darwin' ? 'ArrowRight' : 'End');
    await expectStays(() => overlay.count(), 0, 600);
    await page.keyboard.up(primary);
    await expect(page.locator('.cm-content')).toBeFocused();
  } finally { await stopApp(app); }
});

test('navigation codes are stable, prefix-free and do not overlap', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const note = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    await holdForHints(page, note);
    const overlay = page.locator('[data-keyboard-navigation-overlay]');
    const hints = await page.locator('[data-navigation-code]').evaluateAll(elements => elements.map(element => ({ id: element.getAttribute('data-navigation-hint'), code: element.getAttribute('data-navigation-code')! })));
    expect(new Set(hints.map(hint => hint.code)).size).toBe(hints.length);
    for (const a of hints) for (const b of hints) if (a.id !== b.id) expect(a.code.startsWith(b.code)).toBe(false);
    const boxes = await page.locator('[data-navigation-hint]').evaluateAll(elements => elements.map(element => { const rect = element.getBoundingClientRect(); return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }; }));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      expect(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top, `Hint ${i} overlaps ${j}`).toBe(false);
    }
    await page.screenshot({ path: test.info().outputPath('17-held-navigation-dark.png'), animations: 'disabled' });
    const finderCode = await page.locator('[data-navigation-hint="finder"]').getAttribute('data-navigation-code');
    await page.keyboard.press(finderCode![0]);
    await expect.poll(() => page.locator('[data-navigation-code]').evaluateAll(elements => elements.every(element => element.getAttribute('data-navigation-code')!.startsWith(elements[0].getAttribute('data-navigation-code')![0])))).toBe(true);
    await page.keyboard.press('Backspace');
    await useNavigationCode(page, 'finder');
    await expect(page.getByPlaceholder('Search notes', { exact: true })).toBeFocused();
    await page.keyboard.up(primary);
    await note.focus(); await holdPrimary(page);
    await expect(page.locator('[data-navigation-hint="finder"]')).toHaveAttribute('data-navigation-code', finderCode!);
    await page.keyboard.press('Escape'); await expect(overlay).toHaveCount(0);
    await page.keyboard.up(primary);
  } finally { await stopApp(app); }
});

test('navigation focuses buttons before Enter and preserves fixed shortcuts', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const note = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    await note.focus();
    await holdPrimary(page);
    const saveHint = page.locator('[data-navigation-hint$=":save-note"]');
    // Saved notes disable Save; mutation controls are never activated by hints.
    await expect(saveHint).toHaveCount(0);
    const collapseHint = page.locator('[data-navigation-hint="toolbar::Application controls:toggle-navigator"]');
    const collapseCode = await collapseHint.getAttribute('data-navigation-code');
    const navigator = page.locator('[data-hackdesk-focus="navigator"]');
    const width = (await navigator.boundingBox())!.width;
    for (const letter of collapseCode!) await page.keyboard.press(letter);
    await expect(page.getByRole('toolbar', { name: 'Application controls' }).getByRole('button', { name: 'Collapse sidebar', exact: true })).toBeFocused();
    expect((await navigator.boundingBox())!.width).toBe(width);
    await page.keyboard.up(primary); await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeVisible();
    await page.keyboard.press(`${primary}+b`);
    await expect(page.getByRole('button', { name: 'Collapse sidebar', exact: true })).toBeVisible();

    await note.focus(); await holdPrimary(page);
    await page.keyboard.press('b'); await page.keyboard.up(primary);
    await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeVisible();
    await page.keyboard.press(`${primary}+b`);
    await expect(page.getByRole('button', { name: 'Collapse sidebar', exact: true })).toBeVisible();
  } finally { await stopApp(app); }
});

test('navigation hints cancel for popups, blur and IME', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const note = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    const overlay = page.locator('[data-keyboard-navigation-overlay]');
    await page.keyboard.press(`${primary}+k`);
    await expect(page.getByRole('dialog', { name: 'Command Palette', exact: true })).toBeVisible();
    await holdPrimary(page); await expect(overlay).toHaveCount(0); await page.keyboard.up(primary); await page.keyboard.press('Escape');

    await note.focus(); await holdPrimary(page);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(overlay).toHaveCount(0); await page.keyboard.up(primary);
    await note.focus(); await holdPrimary(page);
    await page.evaluate(() => window.dispatchEvent(new CompositionEvent('compositionstart')));
    await expect(overlay).toHaveCount(0); await page.keyboard.up(primary);
  } finally { await stopApp(app); }
});

for (const mode of ['standard', 'vim', 'helix', 'emacs', 'kakoune'] as const) {
  test(`held navigation preserves editor bindings and reaches both panes in ${mode}`, async () => {
    const { app, page } = await launchFixture(mode, true);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openFixtureNote(page);
      await page.getByRole('button', { name: 'Pane actions', exact: true }).press('Enter');
      await page.getByRole('menuitem', { name: 'Split Right', exact: true }).press('Enter');
      const editors = page.locator('.cm-content');
      await expect(editors).toHaveCount(2);
      const before = await editors.allTextContents();
      await editors.last().focus();
      await holdPrimary(page);
      await expect(page.locator('[data-keyboard-navigation-overlay]')).toBeAttached();
      // Without safe letters in this editor, codes stay hidden and nothing explains it, to keep the editor quiet.
      if (!(await page.locator('[data-navigation-code]').count())) {
        await expect(page.locator('[data-keyboard-navigation-overlay]')).not.toContainText('No safe navigation keys');
      } else {
        const id = await page.locator('[data-navigation-hint^="editor:"]').first().getAttribute('data-navigation-hint');
        await useNavigationCode(page, id!);
        await expect(editors.first()).toBeFocused();
      }
      await page.keyboard.up(primary);
      // Navigation from a Workbench region remains available even if the active editor exhausts safe keys.
      await page.getByRole('button', { name: /^Switch workspace, current: / }).focus();
      await holdPrimary(page);
      const editorHints = page.locator('[data-navigation-hint^="editor:"]');
      await expect(editorHints).toHaveCount(2);
      await useNavigationCode(page, (await editorHints.first().getAttribute('data-navigation-hint'))!);
      await expect(editors.first()).toBeFocused();
      await page.keyboard.up(primary);
      await expect(page.locator('[data-keyboard-navigation-overlay]')).toHaveCount(0);
      await expect(editors.first()).toHaveText(before[0]);
      await expect(editors.last()).toHaveText(before[1]);
    } finally { await stopApp(app); }
  });
}

test('navigation follows visible tabs and tree targets and cancels changed contexts', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    // Keep the fixture's tab, so opening Beta from the tree adds a tab instead of reusing it.
    await page.getByRole('tab', { name: /^UI fixture(?:, .+)?$/ }).dblclick();
    const ui = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    await ui.focus(); await holdPrimary(page);
    const betaRow = page.locator('[data-folder-tree-kind="note"]').filter({has:page.getByRole('treeitem',{name:'Beta',exact:true})});
    const betaId = await betaRow.getAttribute('data-folder-tree-row-id');
    await useNavigationCode(page, `tree:${betaId}`); await page.keyboard.up(primary);
    await expect(page.locator('.cm-content')).toContainText('# Beta');
    const uiTab = page.getByRole('tab', { name: /^UI fixture(?:, .+)?$/ });
    await uiTab.scrollIntoViewIfNeeded(); await uiTab.focus(); await holdPrimary(page);
    await useNavigationCode(page, `tab:${await uiTab.getAttribute('data-navigation-tab-id')}`); await page.keyboard.up(primary);
    await expect(uiTab).toHaveAttribute('aria-selected','true');
    await expect(page.locator('.cm-content')).toContainText('Test note for layout checks.');
    // Horizontally clipped tabs receive no code; scrolling changes the target set and cancels the hold.
    const tabNav = page.getByRole('navigation', { name: 'Open documents', exact: true });
    await tabNav.evaluate(element => { element.style.flex = 'none'; element.style.width = '100px'; element.scrollLeft = 0; });
    await ui.focus(); await holdPrimary(page);
    const tabHints = await page.locator('[data-navigation-hint^="tab:"]').count();
    expect(tabHints).toBeLessThan(await page.getByRole('tablist', { name: 'Open documents', exact: true }).getByRole('tab').count());
    await tabNav.evaluate(element => { element.scrollLeft = element.scrollWidth; });
    await expect(page.locator('[data-keyboard-navigation-overlay]')).toHaveCount(0);
    await page.keyboard.up(primary);
    await tabNav.evaluate(element => { element.style.flex = ''; element.style.width = ''; });
    await page.getByRole('treeitem',{name:'Projects',exact:true}).scrollIntoViewIfNeeded();
    const projects = page.getByRole('treeitem',{name:'Projects',exact:true});
    const folderId = await projects.evaluate(element=>element.closest('[data-folder-tree-row-id]')!.getAttribute('data-folder-tree-row-id'));
    await projects.focus(); await holdPrimary(page);
    await useNavigationCode(page, `tree:${folderId}`); await page.keyboard.up(primary);
    await expect(projects).toBeFocused();
    await page.keyboard.press(`${primary}+Shift+n`);
    const createNoteDialog = page.getByRole('dialog', {name:'New Note',exact:true});
    await expect(createNoteDialog.getByText('vault / Projects',{exact:true})).toBeVisible();
    await createNoteDialog.getByRole('button',{name:'Cancel',exact:true}).click();
    // Each hold fixes its visible target set; collapsing a folder cancels it.
    await projects.focus(); await holdPrimary(page);
    await page.getByRole('button', {name:'Collapse Projects',exact:true}).evaluate(element => (element as HTMLButtonElement).click());
    await expect(page.locator('[data-keyboard-navigation-overlay]')).toHaveCount(0);
    await page.keyboard.up(primary);
    await projects.press('ArrowRight'); await holdPrimary(page);
    await page.evaluate(()=>document.querySelector('[data-folder-tree-ignore-keyboard]')?.setAttribute('data-hackdesk-dragging','true'));
    await expect(page.locator('[data-keyboard-navigation-overlay]')).toHaveCount(0);
    await page.keyboard.up(primary);
    await page.evaluate(()=>document.querySelector('[data-hackdesk-dragging]')?.removeAttribute('data-hackdesk-dragging'));
    for (const mode of ['light', 'dark'] as const) {
      await page.evaluate(theme => {
        for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value);
      }, resolveHackDeskTheme({ presetId: 'hackmd-neo', mode }));
      await projects.focus();
      await holdPrimary(page);
      await expect(page.locator('[data-navigation-hint="finder"]')).toBeVisible();
      if (mode === 'light') await page.screenshot({ path: test.info().outputPath('18-held-navigation-light.png'), animations: 'disabled' });
      await page.keyboard.up(primary);
    }
  } finally { await stopApp(app); }
});

test('navigation codes avoid saved custom shortcuts', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const note = page.getByRole('treeitem', { name: 'UI fixture', exact: true });
    await page.keyboard.press(`${primary}+,`);
    const settings = page.getByRole('dialog',{name:'Settings',exact:true});
    await settings.getByRole('tab',{name:'Shortcuts',exact:true}).click();
    await settings.getByPlaceholder('Search shortcuts',{exact:true}).fill('New Note');
    await settings.getByRole('button',{name:'Set shortcut for New Note',exact:true}).click();
    await page.keyboard.press(`${primary}+e`);
    // The override saves at once; closing keeps it.
    await settings.getByRole('button',{name:'Close',exact:true}).click();
    await expect(settings).toBeHidden(); await note.focus(); await holdPrimary(page);
    await expect.poll(async () => page.locator('[data-navigation-code]').evaluateAll(elements=>elements.map(element=>element.getAttribute('data-navigation-code'))).then(collected=>collected.every(code=>!code?.includes('e')))).toBe(true);
    await expect(page.locator('[data-navigation-hint="finder"]')).toHaveAttribute('data-navigation-code', /^[a-z]{2,3}$/);
    await page.keyboard.up(primary);
  } finally { await stopApp(app); }
});

test('onboarding stays compact at wide and narrow window sizes', async () => {
  const { app, page } = await launchFixture('standard');
  try {
    await app.evaluate(({ ipcMain }, { channel, settings }) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => ({ ...settings, hasHackmdApiToken: false, hasAppearanceSettings: true,
        hasLocalVault: false, shouldShowHackmdOnboarding: true,
        hackmdCliConfig: { hasAccessToken: false, hasCustomEndpoint: false } }));
    }, { channel: ELECTRON_CHANNELS.settingsGet, settings: defaultSettings });
    await page.reload();
    await expect(page.locator('.cm-content')).toBeVisible();
    await page.keyboard.press(`${primary}+s`);
    await page.getByRole('button', { name: 'HackMD', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect HackMD', exact: true });
    for (const width of [1440, 400]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(dialog).toBeVisible();
      await expect.poll(() => dialog.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const targetWidth = Math.min(400, innerWidth - 32);
        return Math.abs(bounds.width - targetWidth)
          + Math.abs(bounds.left + bounds.width / 2 - innerWidth / 2);
      })).toBeLessThan(2);
    }
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('20-onboarding-compact.png') });
  } finally { await stopApp(app); }
});

test('classic horizontal scrollbars do not clip tabs and focus still scrolls the strip', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await switchWorkspace(page, 'vault');
    // A double-click keeps each tab instead of reusing the preview tab, so the strip fills up.
    for (const name of ['Alpha', 'Beta', 'Gamma']) {
      await page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name, exact: true }).dblclick();
      await expect(page.getByRole('tab', { name: new RegExp(`^${name}(?:, .+)?$`) })).toHaveAttribute('aria-selected', 'true');
    }
    const strip = page.getByRole('navigation', { name: 'Open documents' });
    await strip.evaluate(element => { element.style.flex = 'none'; element.style.width = '240px'; });
    await page.addStyleTag({ content: 'nav[aria-label="Open documents"] { scrollbar-color: auto; } nav[aria-label="Open documents"]::-webkit-scrollbar { height: 14px; }' });
    await expect.poll(() => strip.evaluate(element => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0);
    const tabs = strip.getByRole('tab');
    await tabs.first().focus();
    await page.keyboard.press('End');
    await expect(tabs.last()).toBeFocused();
    await expect.poll(() => strip.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    await expect.poll(() => strip.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return Array.from(element.querySelectorAll('[data-tab-id]')).every(tab => {
        const rect = tab.getBoundingClientRect();
        return rect.height >= 24 && rect.top >= bounds.top && rect.bottom <= bounds.top + element.clientHeight;
      });
    })).toBe(true);
    await page.keyboard.press('Home');
    await expect(tabs.first()).toBeFocused();
    await expect.poll(() => strip.evaluate(element => element.scrollLeft)).toBe(0);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('21-tabs-classic-scrollbar.png') });
  } finally { await stopApp(app); }
});

test('Settings search jumps to fields and held navigation stays inside the dialog', async () => {
  const { app, page } = await launchFixture('standard');
  try {
    await page.keyboard.press(`${primary}+,`);
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    const search = dialog.getByRole('combobox', { name: 'Search settings', exact: true });
    await expect(search).toBeFocused();
    await dialog.getByLabel('Window title', { exact: true }).fill('Unsaved fixture title');
    await search.fill('editor font');
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('23-settings-search.png') });
    await dialog.getByRole('option', { name: 'Editor font, Appearance', exact: true }).click();
    await expect(dialog.getByLabel('Editor font', { exact: true })).toBeFocused();
    await search.fill('primary');
    await search.press('Enter');
    await expect(dialog.locator('#theme-seed-primary')).toBeFocused();
    await expect(dialog.getByRole('button', { name: 'Customize colors', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await search.fill('font');
    const options = dialog.getByRole('listbox', { name: 'Settings search results' }).getByRole('option');
    await search.press('ArrowDown');
    await search.press('ArrowDown');
    await expect(search).toBeFocused();
    await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
    const third = (await options.nth(2).getAttribute('aria-label'))!.split(', ')[0];
    await search.press('Enter');
    await expect(dialog.getByLabel(third, { exact: true })).toBeFocused();
    await search.fill('window title');
    await search.press('Enter');
    await expect(dialog.getByLabel('Window title', { exact: true })).toBeFocused();
    await expect(dialog.getByLabel('Window title', { exact: true })).toHaveValue('Unsaved fixture title');
    await holdPrimary(page);
    const hints = page.locator('[data-navigation-hint]');
    await expect(page.locator('[data-navigation-hint="settings:general:settings-title"]')).toBeVisible();
    expect(await hints.evaluateAll(elements => elements.every(element => element.getAttribute('data-navigation-hint')?.startsWith('settings:')))).toBe(true);
    expect(await page.locator('[data-workspace-shortcut]').count()).toBe(0);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('22-settings-navigation.png') });
    await useNavigationCode(page, 'settings:general:settings-title');
    await page.keyboard.up(primary);
    await expect(dialog.getByLabel('Window title', { exact: true })).toBeFocused();
    await dialog.getByRole('tab', { name: 'Appearance', exact: true }).click();
    await expect(dialog).toHaveAttribute('data-navigation-page', 'appearance');
    const preset = dialog.getByRole('combobox', { name: 'Theme preset' });
    // Changing the visible target set cancels a hold. Finish the tab's scroll/focus first.
    await preset.scrollIntoViewIfNeeded();
    await preset.focus();
    await expect(preset).toBeFocused();
    await holdPrimary(page);
    await expect(hints.first()).toBeVisible();
    await preset.evaluate(element => (element as HTMLElement).click());
    await expect(page.getByRole('listbox')).toBeVisible();
    await expect(page.locator('[data-keyboard-navigation-overlay]')).toHaveCount(0);
    await page.keyboard.up(primary);
    await page.keyboard.press('Escape');
  } finally { await stopApp(app); }
});

test('Hack Mode leaves only the active note, centered, until the same key is pressed again', async () => {
  const { app, page } = await launchFixture('vim', true);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFixtureNote(page);
    await page.getByRole('button', { name: 'Pane actions', exact: true }).press('Enter');
    await page.getByRole('menuitem', { name: 'Split Right', exact: true }).press('Enter');
    await expect(page.locator('.cm-content')).toHaveCount(2);
    const sidebar = page.locator('#note-navigator-panel');
    const sidebarWidth = (await sidebar.boundingBox())!.width;
    const chrome = [
      page.getByRole('toolbar', { name: 'Application controls' }),
      page.locator('[data-hackdesk-focus="tabs"]').first(),
      page.locator('[data-hackdesk-focus="tabs"]').last(),
      sidebar,
      page.getByRole('note', { name: 'Keys you can press' }),
      page.locator('[data-active-pane="true"] header').first(),
    ];

    const editor = page.locator('[data-active-pane="true"] .cm-content');
    await editor.click();
    await page.keyboard.press(`${primary}+.`);
    await expect(page.locator('.app-chrome')).toHaveAttribute('data-hack-mode', 'true');
    for (const part of chrome) await expect(part).toBeHidden();
    await expect(page.locator('section[data-document-pane-id]:visible')).toHaveCount(1);
    await expect(editor).toBeFocused();
    // The note's column is centered in the window.
    await expect.poll(async () => {
      const box = (await editor.boundingBox())!;
      return Math.abs(box.x + box.width / 2 - 720);
    }).toBeLessThan(16);
    // The pane's tab bar stays as a blank strip, so the window can still be dragged, and the accent line clears.
    await expect(page.locator('.pane-tab-bar:visible')).toHaveCount(1);
    await expect(page.locator('.pane-tab-bar:visible')).toHaveCSS('height', '40px');
    await expect.poll(() => page.locator('[data-active-pane="true"]').evaluate(element => getComputedStyle(element, '::before').backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    // Vim's Escape stays with the editor.
    await page.keyboard.press('Escape');
    await expect(page.locator('.app-chrome')).toHaveAttribute('data-hack-mode', 'true');
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('27-hack-mode.png') });

    await page.keyboard.press(`${primary}+.`);
    await expect(page.locator('.app-chrome')).not.toHaveAttribute('data-hack-mode');
    for (const part of chrome) await expect(part).toBeVisible();
    await expect(page.locator('section[data-document-pane-id]:visible')).toHaveCount(2);
    expect((await sidebar.boundingBox())!.width).toBe(sidebarWidth);

    // The leader menu enters it too, and toggling the sidebar leaves it with the sidebar shown. The
    // leader runs it here because vim keeps Ctrl+B, the sidebar key on Linux, for scrolling.
    await editor.click();
    const leader = async (keys: string) => {
      await page.keyboard.press(`${primary}+j`);
      await expect(page.getByRole('menu', { name: 'Commands' })).toBeVisible();
      for (const key of keys) await page.keyboard.press(key);
    };
    await leader('vf');
    await expect(page.locator('.app-chrome')).toHaveAttribute('data-hack-mode', 'true');
    await leader('vs');
    await expect(page.locator('.app-chrome')).not.toHaveAttribute('data-hack-mode');
    await expect(sidebar).toBeVisible();
  } finally {
    await stopApp(app);
  }
});

test('the workbench draws no divider lines at rest, and lines show only while content scrolls under them', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1100, height: 620 });
    await openFixtureNote(page);
    const pane = page.locator('[data-active-pane="true"]');
    const lineOpacity = (selector: string, pseudo: '::before' | '::after') => page.evaluate(([selector, pseudo]) => {
      const element = document.querySelector(selector);
      return element ? Number(getComputedStyle(element, pseudo).opacity) : -1;
    }, [selector, pseudo] as const);

    // The top bar, key hints and the sidebar's resize handle draw nothing of their own.
    const chrome = await page.evaluate(() => {
      const style = (selector: string) => getComputedStyle(document.querySelector(selector)!);
      return {
        topBar: style('.app-topbar').borderBottomWidth,
        keyHints: style('footer[aria-label="Keys you can press"]').borderTopWidth,
        sash: style('button[aria-label^="Resize sidebar"]').backgroundColor,
      };
    });
    expect(chrome).toEqual({ topBar: '0px', keyHints: '0px', sash: 'rgba(0, 0, 0, 0)' });

    // The note header shows its line only once the note scrolls under it.
    const header = '[data-active-pane="true"] header.scroll-edge-top';
    await expect.poll(() => lineOpacity(header, '::after')).toBe(0);
    await pane.locator('.cm-content').click();
    await page.keyboard.press(`${primary}+End`);
    await page.keyboard.insertText(Array.from({ length: 80 }, (_, line) => `Line ${line + 1}`).join('\n'));
    await expect.poll(() => lineOpacity(header, '::after')).toBe(1);
    await pane.locator('.cm-scroller').evaluate(scroller => scroller.scrollTo({ top: 0 }));
    await expect.poll(() => lineOpacity(header, '::after')).toBe(0);

    // The sidebar list fades at its edges while more content lies past the bottom.
    const list = page.locator('#note-navigator-panel .scroll-edges-source');
    const bottomFade = page.locator('#note-navigator-panel .edge-fade-bottom > *');
    await list.evaluate(element => element.scrollTo({ top: 0 }));
    await expect.poll(() => bottomFade.evaluate(element => Number(getComputedStyle(element).opacity))).toBeGreaterThan(0.5);
    await list.evaluate(element => element.scrollTo({ top: element.scrollHeight }));
    await expect.poll(() => bottomFade.evaluate(element => Number(getComputedStyle(element).opacity))).toBeLessThan(0.5);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('29-fewer-dividers.png') });

    // Split panes are two cards a gap apart; only the active one is outlined in the accent color.
    await page.keyboard.press(`${primary}+\\`);
    const panes = page.locator('[data-document-pane-id][data-active-pane]');
    await expect(panes).toHaveCount(2);
    const layout = await panes.evaluateAll(elements => elements.map(element => ({
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
      active: element.getAttribute('data-active-pane') === 'true',
      border: getComputedStyle(element).borderTopColor,
      radius: getComputedStyle(element).borderTopLeftRadius,
    })));
    expect(layout[1].left - layout[0].right).toBeGreaterThanOrEqual(4);
    expect(layout.every(card => card.radius !== '0px')).toBe(true);
    expect(layout.filter(card => card.active)).toHaveLength(1);
    expect(layout[0].border).not.toBe(layout[1].border);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('29-fewer-dividers-split.png') });
  } finally {
    await stopApp(app);
  }
});

test('nested splits and collapse preserve the surviving editor, selection, scroll and undo', async () => {
  const { app, page, vault } = await launchFixture('standard', true);
  try {
    const content = `# UI fixture\n\nTest note for layout checks.\n${Array.from({ length: 120 }, (_, index) => `Line ${index + 1}`).join('\n')}\n`;
    await writeFile(join(vault, 'UI fixture.md'), content);
    await page.setViewportSize({ width: 1600, height: 900 });
    await openFixtureNote(page);
    await page.keyboard.press(`${primary}+\\`);
    const panes = page.locator('section[data-document-pane-id]');
    await expect(panes).toHaveCount(2);
    const paneId = await page.locator('section[data-active-pane="true"]').getAttribute('data-document-pane-id');
    const pane = page.locator(`section[data-document-pane-id="${paneId}"]`);
    const editor = pane.locator('.cm-content');
    const scroller = pane.locator('.cm-scroller');
    const originalEditor = await editor.elementHandle();
    const marker = 'Unsaved before split';
    await editor.focus();
    await page.keyboard.press(`${primary}+End`);
    await page.keyboard.type(marker);
    await page.keyboard.press('Shift+Home');
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(marker);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    const readAnchor = () => scroller.evaluate(element => {
      const top = element.getBoundingClientRect().top;
      const line = Array.from(element.querySelectorAll('.cm-line')).find(line => line.getBoundingClientRect().bottom > top);
      if (!line) throw new Error('The editor has no visible line.');
      return { text: line.textContent, offset: line.getBoundingClientRect().top - top };
    });
    const anchorBefore = await readAnchor();

    await page.keyboard.press(`${primary}+Shift+\\`);
    await expect(panes).toHaveCount(3);
    expect(await editor.evaluate((element, original) => element === original, originalEditor)).toBe(true);
    // CodeMirror may remeasure line heights; preserve the reading position, rather than its estimated pixel total.
    await expect.poll(async () => (await readAnchor()).text).toBe(anchorBefore.text);
    await expect.poll(async () => (await readAnchor()).offset).toBeCloseTo(anchorBefore.offset, 0);
    // Return through the real focus command without a click changing the selection.
    await page.keyboard.press(`${primary}+j`);
    const menu = page.getByRole('menu', { name: 'Commands' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('p');
    await page.keyboard.press('k');
    await expect(menu).toBeHidden();
    await expect(editor).toBeFocused();
    await page.keyboard.type('Replacement');
    await expect(editor).toContainText('Replacement');
    await expect(editor).not.toContainText(marker);
    await page.keyboard.press(`${primary}+z`);
    await expect(editor).toContainText(marker);
    await page.keyboard.press(`${primary}+z`);
    await expect(editor).not.toContainText(marker);
    await page.keyboard.press(`${primary}+Shift+z`);
    await expect(editor).toContainText(marker);

    // Closing the new pane folds its parent split back into the original row.
    const newPane = panes.last();
    await newPane.locator('.cm-content').focus();
    await expect(newPane).toHaveAttribute('data-active-pane', 'true');
    await page.keyboard.press(`${primary}+w`);
    const closePane = page.getByRole('alertdialog');
    if (await closePane.isVisible().catch(() => false)) {
      await closePane.getByRole('button', { name: 'Close Tab' }).click();
    }
    await expect(panes).toHaveCount(2);
    expect(await editor.evaluate((element, original) => element === original, originalEditor)).toBe(true);
    await expect(editor).toBeFocused();
    await page.keyboard.press(`${primary}+z`);
    await expect(editor).not.toContainText(marker);
    await page.keyboard.press(`${primary}+Shift+z`);
    await expect(editor).toContainText(marker);
  } finally {
    await stopApp(app);
  }
});

test('Equalize updates flat and nested pane sizes and keeps the saved layout in sync', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openFixtureNote(page);
    const panes = page.locator('section[data-document-pane-id]');
    // The panels, not the cards: a top-row pane's tab bar is a little taller than a lower one's.
    const dimensions = () => panes.evaluateAll(elements => elements.map(element => {
      const { width, height } = (element.closest('[data-panel]') ?? element).getBoundingClientRect();
      return { width, height };
    }));
    const equalize = async () => {
      await page.keyboard.press(`${primary}+j`);
      await expect(page.getByRole('menu', { name: 'Commands' })).toBeVisible();
      await page.keyboard.press('p');
      await page.getByRole('menuitem', { name: /Equalize Pane Sizes/ }).click();
      await expect(page.getByRole('menu')).toBeHidden();
    };

    await page.keyboard.press(`${primary}+\\`);
    await expect(panes).toHaveCount(2);
    const horizontal = page.getByRole('separator', { name: /Resize document panes side by side/ });
    await horizontal.press('ArrowLeft');
    await expect.poll(async () => { const [a, b] = await dimensions(); return Math.abs(a.width - b.width); }).toBeGreaterThan(20);
    await equalize();
    await expect.poll(async () => { const [a, b] = await dimensions(); return Math.abs(a.width - b.width); }).toBeLessThan(2);

    await panes.last().locator('.cm-content').focus();
    await page.keyboard.press(`${primary}+Shift+\\`);
    await expect(panes).toHaveCount(3);
    // Resize one split with the pointer and the nested split with the keyboard.
    await horizontal.hover();
    const box = (await horizontal.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.getByRole('separator', { name: /Resize document panes stacked/ }).press('ArrowDown');
    await expect.poll(async () => {
      const [a, b, c] = await dimensions();
      return Math.abs(a.width - b.width) > 20 && Math.abs(b.height - c.height) > 20;
    }).toBe(true);

    const editors = page.locator('.cm-content');
    const originals = await editors.elementHandles();
    const editor = panes.last().locator('.cm-content');
    await editor.focus();
    await page.keyboard.press(`${primary}+End`);
    await page.keyboard.type(' equalize draft');
    // Hidden panes still need the new percentages when zoom is restored.
    await page.keyboard.press(`${primary}+Shift+Enter`);
    await expect(page.locator('section[data-document-pane-id]:visible')).toHaveCount(1);
    await equalize();
    await page.keyboard.press(`${primary}+Shift+Enter`);
    await expect(page.locator('section[data-document-pane-id]:visible')).toHaveCount(3);
    const expectEqualSizes = async () => expect.poll(async () => {
      const [a, b, c] = await dimensions();
      return Math.abs(a.width - b.width) < 2 && Math.abs(b.height - c.height) < 2;
    }).toBe(true);
    await expectEqualSizes();
    expect(await editors.evaluateAll((elements, previous) => elements.every((element, index) => element === previous[index]), originals)).toBe(true);
    await editor.focus();
    await page.keyboard.press(`${primary}+z`);
    await expect(editor).not.toContainText('equalize draft');
    await page.keyboard.press(`${primary}+Shift+z`);
    await expect(editor).toContainText('equalize draft');

    const savedState = () => page.evaluate(() => Object.entries(localStorage)
      .filter(([key]) => key.startsWith('hackdesk_note_workspace:local:'))
      .map(([, value]) => JSON.parse(value)).find(state => state.panes.length === 3));
    // The workspace is stored 250 ms after its last change.
    await expect(async () => {
      expect((await savedState())?.layout).toMatchObject({ sizes: [50, 50], children: [{ type: 'pane' }, { type: 'split', sizes: [50, 50] }] });
    }).toPass();
    const saved = await savedState();
    await page.reload();
    await expect(panes).toHaveCount(3);
    await expectEqualSizes();
    await expect(panes.last().locator('.cm-content')).toContainText('equalize draft');
    expect((await savedState()).layout).toEqual(saved.layout);
  } finally {
    await stopApp(app);
  }
});

test('panes split right and down, move by direction, and zoom without losing editor state', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openFixtureNote(page);
    // The menu closes before its command runs; callers also wait for the target pane's focus.
    const leader = async (keys: string) => {
      const menu = page.getByRole('menu', { name: 'Commands' });
      await page.keyboard.press(`${primary}+j`);
      await expect(menu).toBeVisible();
      for (const key of keys) await page.keyboard.press(key);
      await expect(menu).toBeHidden();
    };
    const panes = page.locator('section[data-document-pane-id]');
    const visiblePanes = page.locator('section[data-document-pane-id]:visible');
    const expectActivePane = async (paneId: string) => {
      const pane = page.locator(`section[data-document-pane-id="${paneId}"]`);
      await expect(pane).toHaveAttribute('data-active-pane', 'true');
      await expect(pane.locator('.cm-content')).toBeFocused();
    };

    // With one tab, next tab has nothing to do and says nothing.
    await page.locator('.cm-content').click();
    await page.keyboard.press(`${primary}+Alt+ArrowRight`);
    await expect(page.getByText('Open another tab first.')).toHaveCount(0);

    // Right, then down from the new pane: an L, with the left pane full height.
    await page.keyboard.press(`${primary}+\\`);
    await expect(panes).toHaveCount(2);
    await expect(page.locator('section[data-active-pane="true"] .cm-content')).toBeFocused();
    await page.keyboard.press(`${primary}+Shift+\\`);
    await expect(panes).toHaveCount(3);
    const boxes = await panes.evaluateAll(elements => elements.map(element => {
      const box = element.getBoundingClientRect();
      return { paneId: element.getAttribute('data-document-pane-id')!, x: Math.round(box.x), y: Math.round(box.y), height: Math.round(box.height) };
    }));
    const [left, top, bottom] = [...boxes].sort((a, b) => a.x - b.x || a.y - b.y);
    expect(top.x).toBe(bottom.x);
    expect(bottom.y).toBeGreaterThan(top.y);
    expect(left.height).toBeGreaterThan(top.height + bottom.height);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('30-panes-l.png') });

    // The Pane group moves focus by where panes are.
    await expectActivePane(bottom.paneId);
    await leader('pk');
    await expectActivePane(top.paneId);
    await leader('ph');
    await expectActivePane(left.paneId);
    await leader('pl');
    await expectActivePane(top.paneId);
    await leader('pj');
    await expectActivePane(bottom.paneId);

    // Control+Command+arrows move by direction too, on macOS.
    if (process.platform === 'darwin') {
      await page.keyboard.press('Control+Meta+ArrowUp');
      await expectActivePane(top.paneId);
      await page.keyboard.press('Control+Meta+ArrowLeft');
      await expectActivePane(left.paneId);
      await page.keyboard.press('Control+Meta+ArrowDown');
      await expectActivePane(left.paneId);
    } else {
      await leader('ph');
      await expectActivePane(left.paneId);
    }
    // Next tab runs on past a pane's last tab into the next pane, in reading order. Elsewhere the
    // test uses next tab's Ctrl+Tab, since Alt there also reaches the window's menu bar.
    const nextTab = process.platform === 'darwin' ? 'Meta+Alt+ArrowRight' : 'Control+Tab';
    await page.keyboard.press(nextTab);
    await expectActivePane(top.paneId);
    await page.keyboard.press(nextTab);
    await expectActivePane(bottom.paneId);

    // Zoom fills the editor area with the active pane; the others come back as they were.
    const editor = page.locator('section[data-active-pane="true"] .cm-content');
    await editor.click();
    await page.keyboard.press(`${primary}+End`);
    await page.keyboard.type(' zoomed edit');
    await page.keyboard.press(`${primary}+Shift+Enter`);
    await expect(visiblePanes).toHaveCount(1);
    await expect(page.getByText(/^Pane zoomed · Press/)).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('30-panes-zoomed.png') });
    await page.keyboard.press(`${primary}+Shift+Enter`);
    await expect(visiblePanes).toHaveCount(3);
    await expect(editor).toContainText('zoomed edit');
    // The editor kept its undo history through zoom.
    await editor.click();
    await page.keyboard.press(`${primary}+z`);
    await expect(editor).not.toContainText('zoomed edit');

    // Each pane's tab bar has unified zoom and equalize controls too. A zoomed-away pane keeps its bar mounted, hidden.
    const tabSegments = page.locator('[data-hackdesk-focus="tabs"]:visible');
    const activeTabSegment = page.locator('[data-hackdesk-focus="tabs"][data-active-tab-segment="true"]');
    await expect(tabSegments).toHaveCount(3);
    await expect(activeTabSegment.getByRole('button', { name: 'Equalize pane sizes' })).toBeVisible();
    await activeTabSegment.getByRole('button', { name: 'Zoom pane' }).click();
    await expect(visiblePanes).toHaveCount(1);
    await expect(tabSegments).toHaveCount(1);
    await activeTabSegment.getByRole('button', { name: 'Restore panes' }).click();
    await expect(visiblePanes).toHaveCount(3);
    await expect(tabSegments).toHaveCount(3);

    // Hack Mode leaves only the active pane of the nested split too.
    await page.keyboard.press(`${primary}+.`);
    await expect(visiblePanes).toHaveCount(1);
    await page.keyboard.press(`${primary}+.`);
    await expect(visiblePanes).toHaveCount(3);
  } finally {
    await stopApp(app);
  }
});

test('Note Details floats over the note and Escape returns to it', async () => {
  const { app, page } = await launchFixture('standard');
  try {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openFixtureNote(page);
    const editor = page.locator('.cm-content');
    const editorWidth = async () => (await page.locator('.cm-editor').boundingBox())!.width;
    const editorLeft = async () => (await page.locator('.cm-editor').boundingBox())!.x;
    const before = await editorWidth();
    const left = await editorLeft();

    // Closed, it waits past the right edge. Nothing around it may scroll sideways, or taking focus
    // while it slides in would scroll the whole note to the left.
    const sidewaysScrollers = () => page.evaluate(() => {
      const toggle = document.querySelector('[data-active-pane="true"] [aria-controls][aria-label$="note details"]');
      const found: string[] = [];
      for (let element = document.getElementById(toggle?.getAttribute('aria-controls') ?? '')?.parentElement; element; element = element.parentElement) {
        element.scrollLeft = 40;
        if (element.scrollLeft > 0) found.push(`${element.tagName.toLowerCase()}.${element.className}`.slice(0, 80));
        element.scrollLeft = 0;
      }
      return found;
    });
    expect(await sidewaysScrollers()).toEqual([]);

    // Note Details opens from the leader menu over the editor, takes focus, and Escape returns to the note.
    await editor.click();
    await page.keyboard.press(`${primary}+j`);
    await expect(page.getByRole('menu', { name: 'Commands' })).toBeVisible();
    await page.keyboard.press('v');
    await page.keyboard.press('d');
    const details = page.getByRole('complementary', { name: 'Note details' });
    await expect(details).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[data-hackdesk-focus="inspector"]')))).toBe(true);
    expect(await editorWidth()).toBe(before);
    // Taking focus while it slides in does not scroll the note sideways.
    await expectStays(editorLeft, left, 300);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('25-note-details-overlay.png') });
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(editor).toBeFocused();
  } finally {
    await stopApp(app);
  }
});

test('the key hint bar follows focus, fades while typing, and can be hidden', async () => {
  const { app, page } = await launchFixture('standard');
  try {
    await openFixtureNote(page);
    const bar = page.getByRole('note', { name: 'Keys you can press' });
    const tree = page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name: 'UI fixture', exact: true });
    await tree.focus();
    await expect(tree).toBeFocused();
    await expect(bar).toHaveAttribute('data-key-hint-context', 'navigator');
    await expect(bar).toContainText('Open');
    await expect(bar).toContainText('New note');

    await page.locator('.cm-content').click();
    await expect(bar).toHaveAttribute('data-key-hint-context', 'editor');
    await page.keyboard.press('End');
    await page.keyboard.type(' typed');
    await expect(bar).toHaveAttribute('data-typing', 'true');
    await page.mouse.move(400, 300);
    await page.mouse.move(420, 320);
    await expect(bar).not.toHaveAttribute('data-typing');
    await expect(bar).toContainText('Open note');

    await bar.getByRole('button', { name: /Shortcuts/ }).click();
    await expect(page.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.keyboard.press(`${primary}+Shift+P`);
    await page.getByRole('combobox').fill('hide key hints');
    await page.getByRole('option', { name: /^Hide Key Hints/ }).click();
    await expect(bar).toHaveCount(0);
  } finally { await stopApp(app); }
});

test('the leader menu runs commands from a few letters with Space or the leader shortcut', async () => {
  const { app, page } = await launchFixture('standard');
  try {
    await openFixtureNote(page);
    const tree = page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name: 'UI fixture', exact: true });
    await tree.focus();

    // Space on a tree item opens the menu instead of the note.
    await page.keyboard.press('Space');
    const menu = page.getByRole('menu', { name: 'Commands' });
    await expect(menu).toBeVisible();
    await expect(page.getByRole('note', { name: 'Keys you can press' })).toContainText('Esc');
    await page.keyboard.press('t');
    await expect(page.getByRole('menu', { name: 'Commands › Tab' })).toBeVisible();
    await page.keyboard.press('Backspace');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(tree).toBeFocused();

    // In the editor, Space types and the leader shortcut opens the menu.
    await page.locator('.cm-content').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' x');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('.cm-content')).toContainText('x');
    await page.keyboard.press(`${primary}+j`);
    await page.keyboard.press('p');
    await page.keyboard.press('s');
    await expect(page.locator('[data-active-pane]')).toHaveCount(2);

    await page.keyboard.press(`${primary}+j`);
    await page.keyboard.press('v');
    await page.keyboard.press('k');
    await expect(page.getByRole('note', { name: 'Keys you can press' })).toHaveCount(0);
  } finally { await stopApp(app); }
});

test('pane tab bar drag-to-split, separator equalize, and drag-to-pane move', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchWorkspace(page, 'vault');
    const tabSegments = page.locator('[data-hackdesk-focus="tabs"]');
    const activeTabSegment = page.locator('[data-hackdesk-focus="tabs"][data-active-tab-segment="true"]');
    const strip = activeTabSegment.getByRole('navigation', { name: 'Open documents' });
    await expect(page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name: 'Alpha', exact: true })).toBeVisible();
    for (const name of ['Alpha', 'Beta']) {
      await page.locator('[data-folder-tree-kind="note"]').getByRole('treeitem', { name, exact: true }).dblclick();
      await expect(strip.getByRole('tab', { name: new RegExp(`^${name}(?:, .+)?$`) })).toHaveAttribute('aria-selected', 'true');
    }

    // Drag Beta tab from top bar onto the right edge of the pane to split into two panes.
    const pane = page.locator('section[data-document-pane-id]').first();
    const paneBox = (await pane.boundingBox())!;
    const tabBox = (await strip.getByRole('tab', { name: /^Beta(?:, .+)?$/ }).boundingBox())!;
    await page.mouse.move(tabBox.x + 12, tabBox.y + tabBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(paneBox.x + paneBox.width - 12, paneBox.y + paneBox.height / 2, { steps: 14 });
    await expect(page.locator('[data-drop-preview-kind="pane-edge"][data-drop-preview-direction="right"]')).toBeVisible();
    await page.mouse.up();

    const panes = page.locator('section[data-document-pane-id]');
    await expect(panes).toHaveCount(2);
    await expect(panes.nth(1)).toHaveAttribute('data-active-pane', 'true');
    await expect(tabSegments).toHaveCount(2);
    // Each pane's tab bar sits right above its own card, as wide as it.
    for (const index of [0, 1]) {
      const bar = (await page.locator('[data-pane-tab-bar]').nth(index).boundingBox())!;
      const card = (await panes.nth(index).boundingBox())!;
      expect(Math.abs(bar.x - card.x)).toBeLessThan(2);
      expect(Math.abs(bar.width - card.width)).toBeLessThan(2);
      expect(Math.abs(bar.y + bar.height - card.y)).toBeLessThan(2);
    }
    await expect(tabSegments.nth(0).getByRole('tab', { name: /^Alpha(?:, .+)?$/ })).toBeVisible();
    await expect(tabSegments.nth(1).getByRole('tab', { name: /^Beta(?:, .+)?$/ })).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('31-two-segment-topbar.png') });

    // Drag the pane separator off-center, then double-click it to equalize panes back to ~50/50.
    const separator = page.getByRole('separator', { name: /Resize document panes/ });
    const sepBox = (await separator.boundingBox())!;
    await page.mouse.move(sepBox.x + sepBox.width / 2, sepBox.y + sepBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sepBox.x + 140, sepBox.y + sepBox.height / 2, { steps: 8 });
    await page.mouse.up();

    await expect.poll(async () => {
      const left = (await panes.nth(0).boundingBox())!;
      const right = (await panes.nth(1).boundingBox())!;
      return Math.abs(left.width - right.width);
    }).toBeGreaterThan(80);

    const movedSepBox = (await separator.boundingBox())!;
    await page.mouse.dblclick(movedSepBox.x + movedSepBox.width / 2, movedSepBox.y + movedSepBox.height / 2);
    await expect.poll(async () => {
      const left = (await panes.nth(0).boundingBox())!;
      const right = (await panes.nth(1).boundingBox())!;
      return Math.abs(left.width - right.width);
    }).toBeLessThan(12);

    // Clicking the unified Equalize button in the active top-bar segment also equalizes panes.
    const equalSepBox = (await separator.boundingBox())!;
    await page.mouse.move(equalSepBox.x + equalSepBox.width / 2, equalSepBox.y + equalSepBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(equalSepBox.x - 140, equalSepBox.y + equalSepBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => {
      const left = (await panes.nth(0).boundingBox())!;
      const right = (await panes.nth(1).boundingBox())!;
      return Math.abs(left.width - right.width);
    }).toBeGreaterThan(80);

    await activeTabSegment.getByRole('button', { name: 'Equalize pane sizes' }).click();
    await expect.poll(async () => {
      const left = (await panes.nth(0).boundingBox())!;
      const right = (await panes.nth(1).boundingBox())!;
      return Math.abs(left.width - right.width);
    }).toBeLessThan(12);

    // Drag Beta from the right top-bar segment into the center of the left pane to move it back and collapse the 2nd pane.
    const leftPaneBox = (await panes.nth(0).boundingBox())!;
    const betaTabBox = (await strip.getByRole('tab', { name: /^Beta(?:, .+)?$/ }).boundingBox())!;
    await page.mouse.move(betaTabBox.x + 12, betaTabBox.y + betaTabBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(leftPaneBox.x + leftPaneBox.width / 2, leftPaneBox.y + leftPaneBox.height / 2, { steps: 14 });
    await expect(page.locator('[data-drop-preview-kind="pane-center"]')).toBeVisible();
    await page.mouse.up();

    await expect(panes).toHaveCount(1);
    await expect(tabSegments).toHaveCount(1);
    await expect(strip.getByRole('tab', { name: /^Alpha(?:, .+)?$/ })).toBeVisible();
    await expect(strip.getByRole('tab', { name: /^Beta(?:, .+)?$/ })).toBeVisible();
  } finally {
    await stopApp(app);
  }
});

test('a pane split below gets its own tab bar, and the sidebar title bar keeps the window controls', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openFixtureNote(page);
    await page.getByRole('button', { name: 'Pane actions', exact: true }).press('Enter');
    await page.getByRole('menuitem', { name: 'Split Down', exact: true }).press('Enter');
    const panes = page.locator('section[data-document-pane-id]');
    await expect(panes).toHaveCount(2);

    const bars = page.locator('[data-pane-tab-bar]');
    await expect(bars).toHaveCount(2);
    await expect(bars.nth(0)).toHaveAttribute('data-pane-tab-bar-row', 'top');
    await expect(bars.nth(1)).toHaveAttribute('data-pane-tab-bar-row', 'inner');
    // Only the top row is part of the window's title bar.
    expect(await bars.nth(0).evaluate(element => getComputedStyle(element).getPropertyValue('-webkit-app-region'))).toBe('drag');
    expect(await bars.nth(1).evaluate(element => getComputedStyle(element).getPropertyValue('-webkit-app-region'))).not.toBe('drag');
    const upper = (await panes.nth(0).boundingBox())!;
    const lowerBar = (await bars.nth(1).boundingBox())!;
    const lower = (await panes.nth(1).boundingBox())!;
    expect(lowerBar.y).toBeGreaterThanOrEqual(upper.y + upper.height);
    expect(Math.abs(lowerBar.y + lowerBar.height - lower.y)).toBeLessThan(2);
    await expect(bars.nth(1).getByRole('tab')).toHaveCount(1);

    // The sidebar's own title bar holds the window controls, collapsed or not: the toggle stays where it
    // was and the history buttons settle beside it, over room the top-left pane keeps for them.
    const sidebarColumn = page.locator('#note-navigator-panel').locator('..');
    const controls = page.getByRole('toolbar', { name: 'Application controls', exact: true });
    await expect(sidebarColumn.getByRole('toolbar', { name: 'Application controls', exact: true })).toBeVisible();
    const toggleBefore = (await controls.getByRole('button', { name: 'Collapse sidebar', exact: true }).boundingBox())!;
    await controls.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
    await expect(controls).toHaveCount(1);
    await expect(sidebarColumn.getByRole('toolbar', { name: 'Application controls', exact: true })).toBeVisible();
    const toggleAfter = (await controls.getByRole('button', { name: 'Expand sidebar', exact: true }).boundingBox())!;
    expect(toggleAfter.x).toBe(toggleBefore.x);
    expect(toggleAfter.y).toBe(toggleBefore.y);
    const forward = controls.getByRole('button', { name: 'Forward', exact: true });
    const firstTab = bars.nth(0).getByRole('tab').first();
    await expect.poll(async () => (await forward.boundingBox())!.x).toBeLessThan((await firstTab.boundingBox())!.x);
    // A divider sets the history buttons off from the toggle, fading in once they have settled there.
    const divider = controls.getByRole('separator');
    await expect(divider).toHaveCSS('opacity', '1');
    const dividerBox = (await divider.boundingBox())!;
    // Evenly spaced: as far from the toggle as from Back.
    const backBox = (await controls.getByRole('button', { name: 'Back', exact: true }).boundingBox())!;
    expect(dividerBox.x - (toggleAfter.x + toggleAfter.width)).toBe(8);
    expect(backBox.x - (dividerBox.x + dividerBox.width)).toBe(8);
    // Drawn on top of the pane's tab bar, so the pointer reaches them there (a disabled button lets
    // the pointer through to its own toolbar, still above the tab bar).
    expect(await forward.evaluate((button) => {
      const box = button.getBoundingClientRect();
      return button.closest('[role="toolbar"]')!.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('32-split-down-collapsed.png') });
    await controls.getByRole('button', { name: 'Expand sidebar', exact: true }).click();
    await expect(sidebarColumn.getByRole('toolbar', { name: 'Application controls', exact: true })).toBeVisible();
    await expect(controls).toHaveCount(1);
    await expect(controls.getByRole('separator')).toHaveCount(0);
  } finally {
    await stopApp(app);
  }
});

test('a note dragged from the sidebar opens in the pane, tab bar or new split it is dropped on', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchWorkspace(page, 'vault');
    const tree = page.locator('[data-folder-tree-kind="note"]');
    await tree.getByRole('treeitem', { name: 'Alpha', exact: true }).dblclick();
    const panes = page.locator('section[data-document-pane-id]');
    await expect(panes).toHaveCount(1);
    await expect(page.locator('[data-pane-tab-bar]').getByRole('tab', { name: /^Alpha(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');

    const dragRowTo = async (name: string, target: { x: number; y: number }, preview?: string) => {
      const row = (await tree.getByRole('treeitem', { name, exact: true }).boundingBox())!;
      await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x, target.y, { steps: 16 });
      if (preview) await expect(page.locator(preview)).toBeVisible();
      await page.mouse.up();
    };

    // Over the middle of the pane, the note's drag preview follows the pointer out of the sidebar.
    const pane = (await panes.first().boundingBox())!;
    const row = (await tree.getByRole('treeitem', { name: 'Beta', exact: true }).boundingBox())!;
    await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await page.mouse.down();
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2, { steps: 16 });
    await expect(page.locator('[data-drop-preview-kind="pane-center"]')).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('33-sidebar-note-drag-preview.png') });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('[data-drop-preview-kind]')).toHaveCount(0);
    await expect(panes).toHaveCount(1);
    await expect(page.locator('[data-pane-tab-bar]').getByRole('tab')).toHaveCount(1);

    // Held low over a pane, the note doesn't scroll the tree it came from (a short window, so it can scroll).
    await page.setViewportSize({ width: 1440, height: 480 });
    const scroller = page.locator('#note-navigator-panel .scroll-edges-source');
    expect(await scroller.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    const shortPane = (await panes.first().boundingBox())!;
    const gammaRow = (await tree.getByRole('treeitem', { name: 'Gamma', exact: true }).boundingBox())!;
    await page.mouse.move(gammaRow.x + gammaRow.width / 2, gammaRow.y + gammaRow.height / 2);
    await page.mouse.down();
    await page.mouse.move(shortPane.x + shortPane.width / 2, shortPane.y + shortPane.height - 16, { steps: 16 });
    await expect(page.locator('[data-drop-preview-kind="pane-edge"][data-drop-preview-direction="down"]')).toBeVisible();
    await expectStays(() => scroller.evaluate(element => element.scrollTop), 0, 800);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.setViewportSize({ width: 1440, height: 900 });

    // Onto the right edge of the pane: a new pane beside it, showing the note.
    await dragRowTo('Beta', { x: pane.x + pane.width - 12, y: pane.y + pane.height / 2 }, '[data-drop-preview-kind="pane-edge"][data-drop-preview-direction="right"]');
    await expect(panes).toHaveCount(2);
    await expect(panes.nth(1)).toHaveAttribute('data-active-pane', 'true');
    const bars = page.locator('[data-pane-tab-bar]');
    await expect(bars.nth(1).getByRole('tab', { name: /^Beta(?:, .+)?$/ })).toHaveAttribute('aria-selected', 'true');
    // The sidebar note stays where it was.
    await expect(tree.getByRole('treeitem', { name: 'Beta', exact: true })).toBeVisible();

    // Onto the left pane's tab bar: a tab there, kept rather than a preview.
    const leftBar = (await bars.nth(0).boundingBox())!;
    await dragRowTo('Beta', { x: leftBar.x + leftBar.width / 2, y: leftBar.y + leftBar.height / 2 });
    await expect(panes).toHaveCount(2);
    const leftTab = bars.nth(0).getByRole('tab', { name: /^Beta(?:, .+)?$/ });
    await expect(leftTab).toHaveAttribute('aria-selected', 'true');
    await expect(leftTab.locator('[data-tab-preview]')).toHaveCount(0);
    await expect(bars.nth(0).getByRole('tab')).toHaveCount(2);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('33-sidebar-note-dropped.png') });
  } finally {
    await stopApp(app);
  }
});

test('three panes each load their own note', async () => {
  const { app, page } = await launchFixture('standard', true);
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await switchWorkspace(page, 'vault');
    const tree = page.locator('[data-folder-tree-kind="note"]');
    const panes = page.locator('section[data-document-pane-id]');
    const activeBar = page.locator('[data-hackdesk-focus="tabs"][data-active-tab-segment="true"]');
    const open = async (name: string) => {
      await tree.getByRole('treeitem', { name, exact: true }).dblclick();
      await expect(page.locator('section[data-active-pane="true"]').getByRole('navigation', { name: 'Note location' })).toContainText(name);
    };
    const split = async (item: 'Split Right' | 'Split Down') => {
      await activeBar.getByRole('button', { name: 'Pane actions', exact: true }).click();
      // The previous menu may still be animating closed.
      await page.locator('[role="menu"]:not([data-closed])').getByRole('menuitem', { name: item, exact: true }).click();
    };

    await open('Alpha');
    await split('Split Right');
    await expect(panes).toHaveCount(2);
    await open('Beta');
    // With two tabs, splitting moves the active one (Beta) into the new pane, leaving Alpha behind.
    await split('Split Down');
    await expect(panes).toHaveCount(3);
    await panes.nth(1).locator('.cm-content').click();
    await open('Gamma');

    // Every pane shows its own note's editor; none falls back to the empty state.
    await expect.poll(() => panes.evaluateAll(sections => sections
      .map(section => section.querySelector('.cm-content')?.textContent?.match(/^# (Alpha|Beta|Gamma)/)?.[1] ?? 'none')
      .sort())).toEqual(['Alpha', 'Beta', 'Gamma']);
    await expect(page.getByText('No note selected', { exact: true })).toHaveCount(0);
  } finally {
    await stopApp(app);
  }
});
