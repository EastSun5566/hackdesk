import type { ElectronApplication } from '@playwright/test';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, test } from './fixtures/hackdesk';

// scripts/e2e-linux-tray.sh runs this in its own D-Bus session, with a Python that has dbus and gi.
const python = process.env.HACKDESK_E2E_TRAY_PYTHON;
test.skip(process.platform !== 'linux' || !python, 'run scripts/e2e-linux-tray.sh');
// One panel owns the session's watcher name at a time, so the tests take turns.
test.describe.configure({ mode: 'serial' });

type HostEvent = { event: string; [field: string]: unknown };
type RegisteredItem = HostEvent & { iconSizes: number[][]; itemIsMenu: boolean; menu: string[] };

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
    /** A left click on the tray icon, or choosing a menu item by its label. */
    async send(command: 'activate' | `click ${string}`) {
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
    await expect.poll(() => windowVisible(app, '#/quick-capture')).toBe(true);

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
