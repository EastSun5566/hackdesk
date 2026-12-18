import { chromium, expect, test } from '@playwright/test';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createReadStream, openSync, readSync, closeSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { defaultSettings } from '../../src/lib/settings';

// The releases scripts/e2e-linux-updates.sh builds: `old` is 900.0.0, `new` is 900.0.1 and its feed.
const fixtures = process.env.HACKDESK_UPDATE_FIXTURES ?? '';
test.skip(process.platform !== 'linux' || !fixtures, 'needs the releases: run scripts/e2e-linux-updates.sh');
// Both apps take the same feed and DevTools ports.
test.describe.configure({ mode: 'serial', timeout: 240_000 });

const run = promisify(execFile);
const FEED_PORT = 8765;
const CDP_PORT = 9222;
const isRoot = process.getuid?.() === 0;

let feed: Server;
const requests: string[] = [];

/** The new release's files, with byte ranges: electron-updater fetches only the changed blocks of an AppImage. */
function serveFeed(root: string) {
  return createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url ?? '/', 'http://feed').pathname.slice(1));
    requests.push(name);
    const file = join(root, name);
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      response.writeHead(404).end();
      return;
    }
    const ranges = request.headers.range?.replace(/^bytes=/, '').split(',')
      .map((range) => range.trim().split('-').map(Number) as [number, number]);
    if (!ranges) {
      response.writeHead(200, { 'content-length': size, 'accept-ranges': 'bytes' });
      createReadStream(file).pipe(response);
      return;
    }
    if (ranges.length === 1) {
      const [start, end] = ranges[0];
      response.writeHead(206, { 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
      createReadStream(file, { start, end }).pipe(response);
      return;
    }
    const boundary = 'hackdesk-feed';
    const fd = openSync(file, 'r');
    const parts = ranges.flatMap(([start, end]) => {
      const bytes = Buffer.alloc(end - start + 1);
      readSync(fd, bytes, 0, bytes.length, start);
      return [Buffer.from(`\r\n--${boundary}\r\nContent-Range: bytes ${start}-${end}/${size}\r\n\r\n`), bytes];
    });
    closeSync(fd);
    const body = Buffer.concat([...parts, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    response.writeHead(206, { 'content-type': `multipart/byteranges; boundary=${boundary}`, 'content-length': body.length });
    response.end(body);
  }).listen(FEED_PORT, '127.0.0.1');
}

test.beforeAll(() => {
  feed = serveFeed(join(fixtures, 'new'));
});

test.afterAll(async () => {
  await new Promise((resolve) => feed?.close(resolve));
});

async function release(name: 'old' | 'new', extension: '.AppImage' | '.deb') {
  const file = (await readdir(join(fixtures, name))).find((entry) => entry.endsWith(extension));
  if (!file) throw new Error(`No ${extension} in ${name}`);
  return join(fixtures, name, file);
}

async function sha256(file: string) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function home() {
  const directory = await mkdtemp(join(tmpdir(), 'hackdesk-updates-'));
  await mkdir(join(directory, '.hackdesk'));
  await writeFile(join(directory, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  return directory;
}

/**
 * A pkexec for a desktop without a polkit agent. From a normal user, electron-updater installs a
 * .deb with `pkexec --disable-internal-agent /bin/bash -c 'dpkg -i …'`, and pkexec asks for the
 * password through the desktop's agent. This one uses sudo, which must not ask.
 */
async function pkexecWithoutAgent() {
  const directory = await mkdtemp(join(tmpdir(), 'hackdesk-pkexec-'));
  await writeFile(join(directory, 'pkexec'), [
    '#!/bin/sh',
    '[ "$1" = --disable-internal-agent ] && shift',
    'exec sudo -n "$@"',
    '',
  ].join('\n'), { mode: 0o755 });
  return directory;
}

/** Starts a HackDesk with DevTools on CDP_PORT, as the user running the test. */
function launch(binary: string, homeDirectory: string, { path = process.env.PATH } = {}) {
  const args = [
    `--user-data-dir=${join(homeDirectory, 'user-data')}`,
    `--hackdesk-home=${homeDirectory}`,
    `--remote-debugging-port=${CDP_PORT}`,
    // Chromium refuses to sandbox root.
    ...(isRoot ? ['--no-sandbox'] : []),
  ];
  const app = spawn(binary, args, { env: { ...process.env, HOME: homeDirectory, PATH: path } });
  // Attached to the report, which CI uploads when a test fails.
  let output = '';
  app.stdout.on('data', (chunk) => { output += chunk; });
  app.stderr.on('data', (chunk) => { output += chunk; });
  return {
    app,
    async stop() {
      await test.info().attach(`${binary} output`, { body: output, contentType: 'text/plain' });
      // Killing what we spawned is not enough: the AppImage runtime leaves the app running, and
      // a leftover app keeps CDP_PORT. Every process of this app has our profile.
      const signal = (...command: string[]) => run(command[0], [...command.slice(1), '-f', '--', args[0]])
        .then(() => true, () => false);
      await signal('pkill', '-KILL');
      await expect.poll(() => signal('pgrep'), { message: 'HackDesk processes left running' }).toBe(false);
      if (app.exitCode === null) app.kill('SIGKILL');
    },
  };
}

async function mainPage(app: ChildProcess) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (app.exitCode !== null) throw new Error(`HackDesk exited with ${app.exitCode}`);
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`, { timeout: 5_000 }).catch(() => null);
    const page = browser?.contexts()[0]?.pages().find((candidate) => candidate.url().includes('#/electron'));
    if (browser && page) return { browser, page };
    await browser?.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('HackDesk never opened its window');
}

/** Presses Install in the update dialog, a native window that the page cannot reach. */
async function install() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const { stdout } = await run('xdotool', ['search', '--name', '^HackDesk Update$']).catch(() => ({ stdout: '' }));
    const dialog = stdout.trim().split('\n')[0];
    if (dialog) {
      await run('xdotool', ['windowfocus', '--sync', dialog]).catch(() => undefined);
      await run('xdotool', ['key', '--clearmodifiers', 'Return']);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('The update dialog never opened');
}

function exited(app: ChildProcess) {
  return app.exitCode !== null ? Promise.resolve() : new Promise((resolve) => app.once('exit', resolve));
}

/** Runs HackDesk 900.0.0, accepts the 900.0.1 update, and quits, which installs it. */
async function update(binary: string, options?: { path?: string }) {
  const homeDirectory = await home();
  const { app, stop } = launch(binary, homeDirectory, options);
  try {
    const { browser, page } = await mainPage(app);
    // Electron's user agent carries the app's version.
    expect(await page.evaluate(() => navigator.userAgent)).toContain('HackDesk/900.0.0');
    // Awaited together, so a page that closes still ends in `finally`, which attaches the app's output.
    const [checked] = await Promise.all([page.evaluate(() => window.hackdeskAPI?.app.checkForUpdates()), install()]);
    expect(checked).toEqual({ status: 'installed', version: '900.0.1', restart_required: true });
    // Closing the last window quits HackDesk on Linux; electron-updater installs on the way out.
    await page.evaluate(() => window.close()).catch(() => undefined);
    await browser.close().catch(() => undefined);
    await exited(app);
    const logs = join(homeDirectory, 'user-data', 'logs');
    const [session] = await readdir(logs);
    return await readFile(join(logs, session, 'updater.log'), 'utf8');
  } finally {
    await stop();
  }
}

/** The version HackDesk at `binary` reports once it starts. */
async function startedVersion(binary: string) {
  const { app, stop } = launch(binary, await home());
  try {
    const { browser, page } = await mainPage(app);
    const userAgent = await page.evaluate(() => navigator.userAgent);
    await browser.close().catch(() => undefined);
    return /HackDesk\/(\S+)/.exec(userAgent)?.[1];
  } finally {
    await stop();
  }
}

test('the AppImage replaces itself, even when it carries the .deb\'s package-type file', async () => {
  const applications = await mkdtemp(join(tmpdir(), 'hackdesk-applications-'));
  // Without a version in its name, as release AppImages are named, so the update replaces it.
  const appImage = join(applications, 'HackDesk.AppImage');
  await copyFile(await release('old', '.AppImage'), appImage);
  await run('chmod', ['+x', appImage]);
  const { stdout: packageType } = await run(appImage, ['--appimage-extract', 'resources/package-type'], { cwd: applications });
  expect(packageType).toContain('package-type');
  expect((await readFile(join(applications, 'squashfs-root', 'resources', 'package-type'), 'utf8')).trim()).toBe('deb');
  requests.length = 0;

  const log = await update(appImage);

  expect(await sha256(appImage)).toBe(await sha256(await release('new', '.AppImage')));
  expect(requests.some((name) => name.endsWith('.deb'))).toBe(false);
  expect(log).not.toContain('dpkg');
  expect(await startedVersion(appImage)).toBe('900.0.1');
});

test('the .deb installs the next .deb with dpkg, through pkexec from a normal user', async () => {
  const sudo = isRoot ? [] : ['sudo'];
  const [command, ...args] = [...sudo, 'apt-get', 'install', '-y', '--allow-downgrades', await release('old', '.deb')];
  await run(command, args);
  const installed = async () => (await run('dpkg-query', ['-W', '-f=${Version}', 'hackdesk'])).stdout;
  expect(await installed()).toBe('900.0.0');
  requests.length = 0;

  const pkexec = await pkexecWithoutAgent();
  const log = await update('/opt/HackDesk/hackdesk', { path: `${pkexec}:${process.env.PATH}` });

  expect(requests.some((name) => name.endsWith('.deb'))).toBe(true);
  // As a normal user it asks for the password, as on a desktop; as root it needs none.
  expect(log).toContain(isRoot ? 'Running as root' : 'using sudo to install: pkexec,--disable-internal-agent');
  expect(log).toContain('dpkg');
  await expect.poll(installed, { timeout: 60_000 }).toBe('900.0.1');
  expect(await startedVersion('/opt/HackDesk/hackdesk')).toBe('900.0.1');
});
