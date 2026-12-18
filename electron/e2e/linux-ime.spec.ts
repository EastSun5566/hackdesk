import { _electron as electron, expect, test } from '@playwright/test';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';

const run = promisify(execFile);
const repoRoot = resolve(import.meta.dirname, '../..');

// scripts/e2e-linux-ime.sh runs this once on X11 and once on Wayland.
const display = process.env.HACKDESK_IME;
test.skip(process.platform !== 'linux' || (display !== 'x11' && display !== 'wayland'), 'run scripts/e2e-linux-ime.sh');

/** Starts fcitx5 with Chewing on its own D-Bus session, switched on in every window. */
async function startFcitx(home: string) {
  const config = join(home, '.config');
  await mkdir(join(config, 'fcitx5'), { recursive: true });
  await writeFile(join(config, 'fcitx5', 'profile'), [
    '[Groups/0]', 'Name=Default', 'Default Layout=us', 'DefaultIM=chewing',
    '[Groups/0/Items/0]', 'Name=keyboard-us', 'Layout=',
    '[Groups/0/Items/1]', 'Name=chewing', 'Layout=',
    '[GroupOrder]', '0=Default', '',
  ].join('\n'));
  await writeFile(join(config, 'fcitx5', 'config'), ['[Behavior]', 'ActiveByDefault=True', 'ShareInputState=All', ''].join('\n'));
  const { stdout } = await run('dbus-launch', ['--sh-syntax']);
  const bus = /DBUS_SESSION_BUS_ADDRESS='([^']+)'/.exec(stdout)![1];
  const busPid = Number(/DBUS_SESSION_BUS_PID=(\d+);/.exec(stdout)![1]);
  const fcitx = spawn('fcitx5', ['--replace'], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: config, DBUS_SESSION_BUS_ADDRESS: bus },
    stdio: 'ignore',
  });
  // fcitx5 answers on its controller once it is up.
  await expect.poll(() => run('dbus-send', [
    '--session', '--dest=org.fcitx.Fcitx5', '--print-reply', '/controller', 'org.fcitx.Fcitx.Controller1.State',
  ], { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: bus } }).then(() => true, () => false), {
    timeout: 20_000, message: 'fcitx5 never started',
  }).toBe(true);
  return {
    bus,
    stop() {
      fcitx.kill('SIGKILL');
      process.kill(busPid, 'SIGKILL');
    },
  };
}

/** Presses keys as a keyboard does, so the input method gets them first. */
async function press(...keys: string[]) {
  for (const key of keys) {
    await (display === 'wayland' ? run('wtype', ['-k', key]) : run('xdotool', ['key', key]));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test(`Zhuyin typed through fcitx5 lands in the note (${display})`, async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-ime-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(vault, 'IME.md'), '# IME\n\nstart\n');
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const fcitx = await startFcitx(home);
  const env: Record<string, string> = { ...definedEnvironment(process.env), DBUS_SESSION_BUS_ADDRESS: fcitx.bus };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  if (display === 'wayland') {
    // No X server to fall back to: the input method must come through the compositor.
    delete env.DISPLAY;
  } else {
    Object.assign(env, { GTK_IM_MODULE: 'fcitx', XMODIFIERS: '@im=fcitx' });
  }
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  try {
    const page = await app.firstWindow();
    if (display === 'x11') {
      // Xvfb has no window manager to focus the window, and the keys go to the X window with focus.
      await run('xdotool', ['search', '--sync', '--onlyvisible', '--pid', String(app.process().pid), '.', 'windowfocus', '--sync']);
    }
    await page.locator('.cm-line', { hasText: 'start' }).click();
    await page.keyboard.press('End');
    const lines = await page.locator('.cm-line').count();
    await page.evaluate(() => {
      const ime = { starts: 0, committed: '' };
      Object.assign(window, { ime });
      document.addEventListener('compositionstart', () => { ime.starts += 1; });
      document.addEventListener('compositionend', (event) => { ime.committed += event.data; });
    });
    const ime = () => page.evaluate(() => (window as unknown as { ime: { starts: number, committed: string } }).ime);

    // ㄋㄧˇ ㄏㄠˇ, then Enter picks the candidates: 你好. The editor's input context reaches fcitx5 a
    // moment after it takes focus, and a key before that goes in as a letter: take it back and retry.
    await expect(async () => {
      await press('s');
      await expect.poll(async () => (await ime()).starts, { timeout: 1_000 }).toBe(1).catch(async (error: unknown) => {
        await press('BackSpace');
        throw error;
      });
    }).toPass({ timeout: 20_000 });
    await press('u', '3', 'c', 'l', '3', 'Return');

    await expect.poll(async () => (await ime()).committed).toBe('你好');
    await expect(page.locator('.cm-line', { hasText: 'start' })).toHaveText('start你好');
    // Enter only chose the candidates; it did not also start a new line.
    await expect(page.locator('.cm-line')).toHaveCount(lines);
  } finally {
    app.process().kill('SIGKILL');
    fcitx.stop();
  }
});
