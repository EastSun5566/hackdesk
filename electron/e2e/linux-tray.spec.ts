import type { ElectronApplication } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { defaultSettings } from '../../src/lib/settings';
import { expect, openPluginsPage, primary, test } from './fixtures/hackdesk';
import { turnOnPlugin, writePluginFiles } from './fixtures/user-plugins';

// scripts/e2e-linux-tray.sh runs this in its own D-Bus session, with a Python that has dbus and gi.
const python = process.env.HACKDESK_E2E_TRAY_PYTHON;
test.skip(process.platform !== 'linux' || !python, 'run scripts/e2e-linux-tray.sh');
// One panel owns the session's watcher name at a time, so the tests take turns.
test.describe.configure({ mode: 'serial' });

type HostEvent = { event: string; [field: string]: unknown };
type RegisteredItem = HostEvent & { iconSizes: number[][]; itemIsMenu: boolean; menu: string[] };
type Notification = HostEvent & { summary: string; body: string; actions: string[] };

/** Starts the stand-in panel tray, which HackDesk registers its tray icon with. */
async function startPanelTray() {
  const child = spawn(python!, [join(import.meta.dirname, 'fixtures', 'status-notifier-host.py')], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const events: HostEvent[] = [];
  createInterface({ input: child.stdout }).on('line', line => events.push(JSON.parse(line) as HostEvent));
  const waitFor = async <T extends HostEvent>(event: string, after = 0) => {
    await expect.poll(() => events.slice(after).some(e => e.event === event || e.event === 'error'), { timeout: 15_000 }).toBe(true);
    const found = events.slice(after).find(e => e.event === event || e.event === 'error')!;
    if (found.event === 'error') throw new Error(`Panel tray: ${String(found.message)}`);
    return found as T;
  };
  await waitFor('ready');
  return {
    item: () => waitFor<RegisteredItem>('registered'),
    /** What the menu has now. */
    async menu() {
      const after = events.length;
      child.stdin.write('menu\n');
      return (await waitFor<HostEvent & { menu: string[] }>('menu', after)).menu;
    },
    /** The desktop notifications sent so far. */
    notifications: () => events.filter((e): e is Notification => e.event === 'notified'),
    /** A left click on the tray icon, choosing a menu item by its label, or a click on the last notification. */
    async send(command: 'activate' | 'open-notification' | `click ${string}`) {
      const after = events.length;
      child.stdin.write(`${command}\n`);
      await waitFor('done', after);
    },
    async stop() {
      // The next test's panel can own the watcher name only once this one has left the bus.
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise(done => child.once('exit', done));
      child.kill();
      await exited;
    },
  };
}

function windowVisible(app: ElectronApplication, route: string) {
  return app.evaluate(({ BrowserWindow }, part) => BrowserWindow.getAllWindows()
    .some(window => window.webContents.getURL().includes(part) && window.isVisible()), route);
}

/** Closes every main window with its close button, the way a user does. */
async function closeMainWindows(app: ElectronApplication) {
  // Deferred, so the call returns before the app can quit.
  await app.evaluate(({ BrowserWindow }) => {
    setImmediate(() => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.webContents.getURL().includes('#/electron')) window.close();
      }
    });
  });
}

test('HackDesk shows in a Linux panel tray with a sharp icon and its menu', async ({ hackdesk }) => {
  const panel = await startPanelTray();
  try {
    await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    const item = await panel.item();
    // A real 64 px picture, not a 16 px one upscaled, which the panel scales down to its 22 to 32 px
    // (or HiDPI) size.
    expect(item.iconSizes).toEqual([[64, 64]]);
    // A left click goes to the app rather than opening the menu.
    expect(item.itemIsMenu).toBe(false);
    expect(item.menu).toEqual(['Quick Hack (Ctrl+Alt+H)', 'Show HackDesk', 'separator', 'Quit']);
  } finally { await panel.stop(); }
});

test('the tray opens Quick Hack, and a left click brings HackDesk back when only Quick Hack is open', async ({ hackdesk }) => {
  const panel = await startPanelTray();
  try {
    const { app, page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    await expect(page.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    await panel.item();

    await panel.send('click Quick Hack (Ctrl+Alt+H)');
    await expect.poll(() => windowVisible(app, '#/popup/')).toBe(true);

    // With Quick Hack on screen, closing the main window keeps HackDesk running.
    await app.evaluate(({ BrowserWindow }) => {
      setImmediate(() => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (window.webContents.getURL().includes('#/electron')) window.close();
        }
      });
    });
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(false);

    await panel.send('activate');
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(true);
  } finally { await panel.stop(); }
});

test('Quit in the tray menu quits HackDesk', async ({ hackdesk }) => {
  const panel = await startPanelTray();
  try {
    const { app, page } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    await expect(page.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    await panel.item();
    const child = app.process();
    const exited = new Promise<number | null>(done => child.once('exit', code => done(code)));

    await panel.send('click Quit');
    expect(await exited).toBe(0);
  } finally { await panel.stop(); }
});

test('with Keep running in the tray turned on, closing the window leaves HackDesk in the tray, and says so once', async ({ hackdesk }) => {
  const panel = await startPanelTray();
  try {
    const { app, page, readSettings } = await hackdesk({ vault: { 'Note.md': '# Note\n' } });
    await expect(page.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();
    await panel.item();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(async () => {
      if (!(await dialog.isVisible())) await page.keyboard.press(`${primary}+,`);
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    await dialog.getByRole('tab', { name: 'General', exact: true }).click();
    const keepRunning = dialog.getByRole('switch', { name: 'Keep running in the tray' });
    await keepRunning.click();
    await expect(keepRunning).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    let exited = false;
    app.process().once('exit', () => { exited = true; });

    await closeMainWindows(app);
    // The notice is recorded once HackDesk has sent it.
    await expect.poll(async () => (await readSettings()).tray).toEqual({ keepRunning: true, hintShown: true });
    expect(exited).toBe(false);
    await expect.poll(() => panel.notifications().length, { message: 'Electron sends Linux notifications through libnotify4' })
      .toBe(1);
    expect(panel.notifications()[0]).toMatchObject({
      summary: 'HackDesk is still running',
      body: 'Closed windows leave HackDesk in the tray. Press Ctrl+Alt+H for Quick Hack, or quit from the tray icon\'s menu.',
    });
    expect(await windowVisible(app, '#/electron')).toBe(false);

    // Clicking the notification brings HackDesk back, as the tray icon does.
    await panel.send('open-notification');
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(true);
    // A window answers a close only once its page has loaded.
    const reopened = app.windows().find(window => window.url().includes('#/electron') && window !== page)!;
    await expect(reopened.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();

    // The next time it stays in the tray without a word.
    await closeMainWindows(app);
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(false);
    await new Promise(done => setTimeout(done, 1000));
    expect(panel.notifications()).toHaveLength(1);
    expect(exited).toBe(false);

    await panel.send('activate');
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(true);
  } finally { await panel.stop(); }
});

test('the timer in the plugin guide goes on after the window closed, and says when it ends', async ({ hackdesk }) => {
  const guide = await readFile(join(import.meta.dirname, '../../docs/plugin-api.md'), 'utf8');
  const part = (heading: string, language: string) => guide.split(`\n## ${heading}\n`)[1].split(`\`\`\`${language}\n`)[1].split('```')[0];
  const json = (heading: string) => JSON.parse(part(heading, 'json')) as object;
  const panel = await startPanelTray();
  try {
    const { app, page, home } = await hackdesk({
      vault: { 'Note.md': '# Note\n' },
      settings: { tray: { keepRunning: true, hintShown: true } },
    });
    const folder = join(home, '.hackdesk/plugins/me.daily');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'plugin.json'), JSON.stringify({
      id: 'me.daily', version: '0.1.0', api: '1', title: 'Daily',
      ...json('An item in the status line'), ...json('Work without a window'),
    }));
    await writeFile(join(folder, 'ui.tsx'), part('An item in the status line', 'tsx').replace('25 * 60_000', '8_000'));
    await writeFile(join(folder, 'main.ts'), part('Work without a window', 'ts'));
    await panel.item();
    await openPluginsPage({ page });
    await page.getByRole('switch', { name: 'Daily' }).click();
    await page.getByRole('button', { name: 'Turn On' }).click();
    await expect(page.getByRole('switch', { name: 'Daily' })).toBeChecked();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByRole('button', { name: /^0:0\d$/ })).toBeVisible();

    await closeMainWindows(app);
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(false);
    expect(panel.notifications()).toEqual([]);
    await expect.poll(() => panel.notifications(), { timeout: 15_000 }).toMatchObject([{ summary: 'Time for a break.' }]);
    // Clicking it brings HackDesk back, where the timer has stopped.
    await panel.send('open-notification');
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(true);
    const reopened = app.windows().find(window => window.url().includes('#/electron') && window !== page)!;
    await expect(reopened.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
  } finally { await panel.stop(); }
});

test('plugins put commands in the tray menu, which run without a window or bring one back', async ({ hackdesk }) => {
  const panel = await startPanelTray();
  const own = ['Quick Hack (Ctrl+Alt+H)', 'Show HackDesk', 'separator'];
  try {
    const desk = await hackdesk({
      vault: { 'Note.md': '# Note\n' },
      settings: { tray: { keepRunning: true, hintShown: true } },
    });
    const commands = [['count', 'Count Files'], ['ask', 'Ask'], ['fail', 'Fail']].map(([name, title]) => ({ id: `me.tray.${name}`, title }));
    await writePluginFiles(desk.home, 'me.tray', {
      'plugin.json': JSON.stringify({
        id: 'me.tray', version: '0.1.0', api: '1', title: 'Files', permissions: ['background'],
        contributes: { commands, slots: commands.map(({ id }) => ({ slot: 'menu.tray', command: id })) },
      }),
      'main.ts': `import { definePlugin } from '@hackdesk/plugin/main';
export default definePlugin((hd) => {
  hd.commands.handle('me.tray.count', () => hd.ui.notify('3 files'));
  hd.commands.handle('me.tray.fail', () => { throw new Error('The disk is full.'); });
});`,
      'ui.tsx': `import { definePlugin } from '@hackdesk/plugin';
export default definePlugin((hd) => {
  hd.commands.handle('me.tray.ask', async () => { await hd.ui.pick({ title: 'Which day?', items: [{ id: 'today', title: 'Today' }] }); });
});`,
    });
    await panel.item();
    expect(await panel.menu()).toEqual([...own, 'Quit']);
    await turnOnPlugin(desk, 'Files');
    const withPlugin = [...own, 'Count Files', 'Ask', 'Fail', 'separator', 'Quit'];
    await expect.poll(panel.menu).toEqual(withPlugin);
    // They are there again when HackDesk starts. Until its icon is, the panel has none to ask.
    const { app, page } = await desk.restart();
    await expect(async () => expect(await panel.menu()).toEqual(withPlugin)).toPass({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();

    await closeMainWindows(app);
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(false);
    await panel.send('click Count Files');
    await expect.poll(() => panel.notifications().length).toBe(1);
    expect(panel.notifications()[0]).toMatchObject({ summary: '3 files' });
    await panel.send('click Fail');
    await expect.poll(() => panel.notifications().length).toBe(2);
    expect(panel.notifications()[1]).toMatchObject({ summary: 'Fail failed', body: 'The disk is full.' });
    expect(await windowVisible(app, '#/electron')).toBe(false);

    await panel.send('click Ask');
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(true);
    const reopened = app.windows().find(window => window.url().includes('#/electron') && window !== page)!;
    await expect(reopened.getByRole('dialog', { name: 'Which day?' })).toBeVisible();
    await reopened.keyboard.press('Escape');

    const settings = await openPluginsPage({ page: reopened });
    await settings.getByRole('switch', { name: 'Files' }).click();
    await expect.poll(panel.menu).toEqual([...own, 'Quit']);
  } finally { await panel.stop(); }
});

test('Quick Hack leaves the tray menu and its notification when it is turned off, also after a restart', async ({ hackdesk }) => {
  const panel = await startPanelTray();
  const without = ['Show HackDesk', 'separator', 'Quit'];
  try {
    const desk = await hackdesk({
      vault: { 'Note.md': '# Note\n' },
      settings: { tray: { keepRunning: true }, shortcuts: { 'hackdesk.quick-hack.popup': 'control+alt+j' } },
    });
    await panel.item();
    const settings = await openPluginsPage(desk);
    await settings.getByRole('switch', { name: 'Quick Hack', exact: true }).click();
    await expect.poll(panel.menu).toEqual(without);
    const { app, page } = await desk.restart();
    await expect(async () => expect(await panel.menu()).toEqual(without)).toPass({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^Switch workspace, current: / })).toBeVisible();

    await closeMainWindows(app);
    await expect.poll(() => panel.notifications().length).toBe(1);
    expect(panel.notifications()[0].body).toBe('Closed windows leave HackDesk in the tray. Quit from the tray icon\'s menu.');
  } finally { await panel.stop(); }
});

test('opened at login with Start in background on, HackDesk waits in the tray until clicked', async ({ hackdesk }) => {
  const panel = await startPanelTray();
  try {
    const { app, home } = await hackdesk.inBackground({
      vault: { 'Note.md': '# Note\n' },
      args: ['--hackdesk-login'],
      settings: {
        startup: { startInBackground: true },
        // As HackDesk saved it before the tray's settings had a place of their own.
        tray: undefined,
        quickCapture: { ...defaultSettings.quickCapture, keepRunningInTray: true },
      },
    });
    await panel.item();
    const mainLog = async () => {
      const logs = join(home, 'user-data', 'logs');
      const runs = await readdir(logs).catch(() => []);
      return (await Promise.all(runs.map(run => readFile(join(logs, run, 'main.log'), 'utf8').catch(() => '')))).join('\n');
    };

    await expect.poll(mainLog).toContain('opened at login; started in the background');
    expect(await windowVisible(app, '#/electron')).toBe(false);

    await panel.send('activate');
    await expect.poll(() => windowVisible(app, '#/electron')).toBe(true);
  } finally { await panel.stop(); }
});
