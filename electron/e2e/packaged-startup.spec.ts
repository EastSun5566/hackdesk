import { chromium, expect, test } from '@playwright/test';
import { access, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';

import { defaultSettings } from '../../src/lib/settings';
import { LOCAL_IMAGE_PNG } from './fixtures/local-image';

const repoRoot = resolve(import.meta.dirname, '../..');
const productName = 'HackDesk';

// Read the binary path from the same package.json fields that
// `scripts/check-electron-fuses.ts` reads (single source of truth for
// where `electron-builder --dir` puts the unpacked output).
async function packagedBinaryPath(): Promise<string> {
  if (process.env.HACKDESK_PACKAGED_BINARY) return resolve(process.env.HACKDESK_PACKAGED_BINARY);
  const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'));
  const output = pkg.build.directories.output;
  if (process.platform === 'darwin') {
    return join(repoRoot, output, process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${productName}.app`, 'Contents', 'MacOS', productName);
  }
  if (process.platform === 'win32') return join(repoRoot, output, 'win-unpacked', `${productName}.exe`);
  if (process.platform === 'linux') {
    return join(repoRoot, output, process.arch === 'arm64' ? 'linux-arm64-unpacked' : 'linux-unpacked', pkg.name);
  }
  throw new Error(`Unsupported platform: ${process.platform}`);
}

/** Whether the renderers below `pid` run with Chromium's sandbox, read from their command lines. */
async function rendererSandbox(pid: number | undefined): Promise<string> {
  const { stdout } = await promisify(execFile)('ps', ['-eo', 'pid=,ppid=,args=']);
  const processes = stdout.trim().split('\n').map((line) => {
    const [, child, parent, args] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
    return { pid: Number(child), ppid: Number(parent), args: args ?? '' };
  });
  const tree = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const entry of processes) {
      if (tree.has(entry.ppid) && !tree.has(entry.pid)) { tree.add(entry.pid); grew = true; }
    }
  }
  const renderers = processes.filter((entry) => tree.has(entry.pid) && entry.args.includes('--type=renderer'));
  if (renderers.length === 0) return 'no renderer found';
  return renderers.some((entry) => entry.args.includes('--no-sandbox')) ? 'off (--no-sandbox)' : 'on';
}

/** A desktop entry's keys, by group (`Desktop Entry`, `Desktop Action quick-hack`). */
function desktopEntryGroups(text: string): Record<string, Record<string, string>> {
  const groups: Record<string, Record<string, string>> = {};
  let group: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const header = line.match(/^\[(.+)\]$/);
    if (header) groups[header[1]] = group = {};
    const pair = line.match(/^([A-Za-z-]+)=(.*)$/);
    if (pair) group[pair[1]] = pair[2];
  }
  return groups;
}

/** The desktop entry inside an AppImage: what app menus and desktop integration tools install. */
async function appImageDesktopEntry(appImage: string) {
  const dir = await mkdtemp(join(tmpdir(), 'hackdesk-appimage-entry-'));
  await promisify(execFile)(appImage, ['--appimage-extract', '*.desktop'], { cwd: dir });
  const [entry] = (await readdir(join(dir, 'squashfs-root'))).filter((name) => name.endsWith('.desktop'));
  return desktopEntryGroups(await readFile(join(dir, 'squashfs-root', entry), 'utf8'));
}

/** WM_CLASS class names of the X11 top-level windows titled `title`, as `xwininfo` lists them. */
async function x11WindowClasses(title: string): Promise<string[]> {
  const { stdout } = await promisify(execFile)('xwininfo', ['-root', '-children']);
  return [...stdout.matchAll(/^\s*0x[0-9a-f]+ "(.*)": \("[^"]*" "([^"]*)"\)/gm)]
    .filter(([, name]) => name === title)
    .map(([, , windowClass]) => windowClass);
}

// CDP port must match the `--remote-debugging-port` arg below and is reserved
// per spec to keep CI logs deterministic. Electron with the project's fuse
// config (`EnableNodeCliInspectArguments = 0`) refuses `--inspect=0`, so
// `_electron.launch()` cannot attach; spawning the binary with
// `--remote-debugging-port` and connecting via Chromium DevTools Protocol is
// the attach path that survives the fuses.
const CDP_PORT = 9222;

test('packaged binary launches and serves the packaged renderer (#140)', async () => {
  // The unpacked binary is produced by `pnpm run package:check` earlier in
  // the same job. If it is missing the test is a setup error, not a flake.
  const bin = await packagedBinaryPath();
  await access(bin);
  const { version: electronVersion } = JSON.parse(await readFile(join(repoRoot, 'node_modules/electron/package.json'), 'utf8'));

  // Isolated settings + vault. The packaged app reads $HOME/.hackdesk for its
  // config and $HOME/<vault> for the local vault. The settings file is
  // pre-seeded with `onboarding.hackmdTokenSetupDeferred: true` so the HackMD
  // onboarding dialog does not cover the workspace on first launch.
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-packaged-'));
  const vault = join(home, 'vault');
  await mkdir(vault);
  await writeFile(join(vault, 'Image fixture.md'), '# Image fixture\n\n![Packaged](image%20sample.png)');
  await writeFile(join(vault, 'image sample.png'), LOCAL_IMAGE_PNG);
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
    agentBridge: { enabled: true },
  }));
  const plugin = join(home, '.hackdesk', 'plugins', 'acme.hello');
  await mkdir(plugin, { recursive: true });
  await writeFile(join(plugin, 'plugin.json'), JSON.stringify({ id: 'acme.hello', version: '0.1.0', api: '1', title: 'Hello', activation: ['startup'] }));
  await writeFile(join(plugin, 'ui.ts'), "export default (hd: any) => hd.ui.notify('Hello from a plugin');");

  // Only the unpacked Linux CI build bypasses Chromium's OS sandbox: its chrome-sandbox helper
  // is not setuid root. An AppImage starts the way a user starts it: its AppRun turns the sandbox
  // off by itself where user namespaces are unavailable, so the test adds --no-sandbox only for
  // root, which Chromium refuses to sandbox. Keep macOS/Windows launch arguments and packaged
  // Electron fuses intact.
  const isAppImage = bin.endsWith('.AppImage');
  // The .deb installs here, with its chrome-sandbox and AppArmor profile set up by its postinst.
  const debBinary = `/opt/${productName}/hackdesk`;
  const isDeb = bin === debBinary;
  const spawnArgs = [
    `--user-data-dir=${join(home, 'user-data')}`,
    `--hackdesk-home=${home}`,
    `--remote-debugging-port=${CDP_PORT}`,
  ];
  if (process.platform === 'linux' && (!(isAppImage || isDeb) || process.getuid?.() === 0)) {
    spawnArgs.unshift('--no-sandbox');
  }

  let proc: ChildProcess | null = null;
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;
  try {
    proc = spawn(bin, spawnArgs, {
      env: {
        // Make the dev-server override explicit; the packaged app must
        // still ignore it because `app.isPackaged` is true. The renderer
        // comes from the file system regardless of this env var.
        ...process.env,
        HACKDESK_ELECTRON_DEV_SERVER_URL: 'http://localhost:5173',
        HOME: home,
      },
      // `inherit` (not 'pipe') so that a stalled Electron doesn't fill the
      // pipe buffer and deadlock the child process -- an unpiped stdio
      // channel against an Electron process that prints a long stack trace
      // on startup is the most common cause of "the test hangs forever"
      // when the binary actually crashed.
      stdio: 'inherit',
    });

    // Two race fixes (verified against playwright-core 1.61.1):
    //
    //   1. `connectOverCDP` makes a single HTTP fetch of /json/version/ — it
    //      can reject with ECONNREFUSED if Electron has not bound port 9222
    //      yet. Poll for the endpoint until it answers.
    //   2. The DevTools endpoint starts listening during browser-process
    //      init, before the app creates its first BrowserWindow (after
    //      `ensureReadableSettings()` + `readStoredSettings()`). So at attach
    //      time `context.pages()` is often empty; fall back to waiting for
    //      the first `page` event so the test is deterministic regardless of
    //      which side came up first.
    const startupDeadline = Date.now() + 30_000;
    while (!browser && Date.now() < startupDeadline) {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        throw new Error(`Packaged app exited before CDP startup: code=${proc.exitCode}, signal=${proc.signalCode}`);
      }
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`, { timeout: 5_000 }).catch(() => null);
      if (!browser) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    if (!browser) {
      throw new Error(`CDP endpoint on port ${CDP_PORT} never came up`);
    }
    const context = browser.contexts()[0];
    if (!context) {
      throw new Error('No browser context available from CDP endpoint');
    }
    const page = context.pages()[0] ?? (await context.waitForEvent('page'));
    // CDP can expose the initial blank document before the renderer navigation starts.
    await page.waitForURL('hackdesk://renderer/index.html#/electron', {
      waitUntil: 'domcontentloaded',
    });
    if (process.platform !== 'darwin') {
      // Loads the real speech recognizer from the package, without its model.
      const dictation = await page.evaluate(() => window.hackdeskAPI!.dictation!.status());
      expect(dictation).toMatchObject({ available: true, message: null, model: { installed: false } });
    }
    if (isAppImage || isDeb) {
      // Whether the sandbox can run depends on the machine, not the build, so it is recorded. A CI
      // step that knows what the machine allows sets HACKDESK_EXPECT_SANDBOX to check it.
      const sandbox = await rendererSandbox(proc.pid);
      test.info().annotations.push({ type: 'Renderer sandbox', description: sandbox });
      console.log(`Renderer sandbox: ${sandbox}`);
      const expectedSandbox = process.env.HACKDESK_EXPECT_SANDBOX;
      if (expectedSandbox) expect(sandbox).toBe(expectedSandbox === 'on' ? 'on' : 'off (--no-sandbox)');
    }
    if (isDeb) {
      const groups = desktopEntryGroups(await readFile('/usr/share/applications/hackdesk.desktop', 'utf8'));
      const entry = groups['Desktop Entry'];
      expect(entry.Exec).toBe(`${debBinary} %U`);
      expect(entry.Actions).toBe('quick-hack;');
      expect(groups['Desktop Action quick-hack']).toEqual({ Name: 'Quick Hack', Exec: `${debBinary} --quick-capture` });
      // File managers offer HackDesk under Open With for Markdown files, without making it the default.
      expect(entry.MimeType).toBe('text/markdown;');
      await expect.poll(() => x11WindowClasses(productName)).toContain(entry.StartupWMClass);
      // electron-updater installs the next .deb because this file says how HackDesk was installed.
      expect((await readFile(`/opt/${productName}/resources/package-type`, 'utf8')).trim()).toBe('deb');
    }
    if (isAppImage) {
      const groups = await appImageDesktopEntry(bin);
      const entry = groups['Desktop Entry'];
      // The menu entry starts the AppImage as this test does, without --no-sandbox: AppRun turns
      // the sandbox off by itself only where user namespaces are unavailable.
      expect(entry.Exec).toBe('AppRun %U');
      // Right-clicking the dock or menu icon offers Quick Hack, started the same way.
      expect(entry.Actions).toBe('quick-hack;');
      expect(groups['Desktop Action quick-hack']).toEqual({ Name: 'Quick Hack', Exec: 'AppRun --quick-capture' });
      // Carried into the menu entry Add to Menu writes, so file managers offer it under Open With.
      expect(entry.MimeType).toBe('text/markdown;');
      // Docks and app menus tie a running window to its desktop entry by StartupWMClass, case and
      // all; desktop integration tools rename the entry, so the file name cannot do it for them.
      await expect.poll(() => x11WindowClasses(productName)).toContain(entry.StartupWMClass);
    }
    // The packaged app must use the updated runtime, not a stale builder cache.
    expect((await page.evaluate(() => navigator.userAgent)).split(' ')).toContain(`Electron/${electronVersion}`);
    await page.getByRole('treeitem', { name: /Image fixture/ }).first().click();
    const image = page.locator('.cm-hackmd-image-preview img');
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
    // The lazy diff and JS highlighter must work under the packaged CSP too.
    await page.locator('.cm-content').fill('My packaged draft');
    await writeFile(join(vault, 'Image fixture.md'), '# Changed on disk\n');
    await page.getByRole('button', { name: 'Compare with disk' }).click();
    const comparison = page.getByRole('dialog', { name: 'Compare with disk' });
    const changes = comparison.getByRole('region', { name: 'On disk compared with Your draft' });
    await expect(changes).toContainText('Changed on disk');
    await expect(changes).toContainText('My packaged draft');
    await page.keyboard.press('Escape');
    await expect(comparison).toHaveCount(0);
    await expect(page.locator('.cm-content')).toContainText('My packaged draft');

    // The esbuild the app ships builds the user's plugins, and the packaged CSP lets them run.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
    await page.getByRole('tab', { name: 'Plugins', exact: true }).click();
    await page.getByRole('switch', { name: 'Hello' }).click();
    await page.getByRole('button', { name: 'Turn On' }).click();
    await expect(page.getByText('Hello from a plugin')).toBeVisible();
    await page.keyboard.press('Escape');

    // The TypeScript it ships checks them for a coding agent.
    const bridge = JSON.parse(await readFile(join(home, '.hackdesk', 'agent-bridge.json'), 'utf8')) as { port: number; token: string };
    const apply = async () => (await fetch(`http://127.0.0.1:${bridge.port}/v1/plugins/acme.hello/apply`, {
      method: 'POST', headers: { authorization: `Bearer ${bridge.token}` },
    })).json();
    await writeFile(join(plugin, 'ui.ts'), "import { definePlugin } from '@hackdesk/plugin';\nexport default definePlugin((hd) => hd.ui.notify(1));");
    expect(await apply()).toEqual({ error: { code: 'plugin_failed', message: expect.stringMatching(/^ui\.ts:2:\d+ .*\(TS\d+\)$/) } });
    await writeFile(join(plugin, 'ui.ts'), "import { definePlugin } from '@hackdesk/plugin';\nexport default definePlugin((hd) => { hd.ui.notify('Hello again'); });");
    expect(await apply()).toEqual({ message: 'Hello 0.1.0 is on and works.' });
    await expect(page.getByText('Hello again')).toBeVisible();

    // The first window must use the packaged renderer, not a dev-server URL.
    // `getProductionRendererUrl()` returns `hackdesk://renderer/index.html#/electron`
    // when `app.isPackaged` is true. A dev-server URL would be
    // `http://localhost:5173/...`; reject it.
    const url = page.url();
    expect(url).toBe('hackdesk://renderer/index.html#/electron');
  } finally {
    if (browser) {
      await browser.close().catch(() => {
        // ignore: closing a CDP connection when the underlying process is
        // already gone can throw; the SIGTERM below will reap it.
      });
    }
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      proc.kill('SIGTERM');
      // SIGKILL backstop after 5s -- Electron with hardened runtime on macOS
      // sometimes needs SIGKILL to exit cleanly when CDP closes.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (proc && proc.exitCode === null) {
            proc.kill('SIGKILL');
          }
          resolve();
        }, 5_000);
        proc!.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
});
