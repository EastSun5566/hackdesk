import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const BIN = resolve(import.meta.dirname, '../../../../build/bin');
const TOKEN = 'test-token_123';

/** Text that shells and forms both find awkward: quotes, backslashes, tabs, CRLF, control bytes, non-ASCII. */
const AWKWARD = '# Plan "v2"\r\n\tC:\\notes\\new \\"quoted\\"\n\u0001bell\u001f é 週報 😀\n\\\\n literal\nno newline at the end';

type Recorded = { method: string; url: string; authorization?: string; args: string[]; stdin: string | null };
type Reply = { status?: number; exit?: number; needsStdin?: boolean; body?: string };

/** How each runner starts the command: build/bin/hackdesk under a POSIX shell, hackdesk.ps1 under PowerShell. */
type Runner = { name: string; command: string; args: string[] };

function installed(command: string) {
  try {
    execFileSync(command, process.platform === 'win32' ? ['-NoProfile', '-Command', 'exit 0'] : ['-c', 'exit 0'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const powerShell = (command: string): Runner => ({ name: command, command, args: ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(BIN, 'hackdesk.ps1')] });

/** Every runner this computer has: Windows runs the PowerShell script; elsewhere pwsh runs it too when installed. */
function availableRunners(): Runner[] {
  if (process.platform === 'win32') return [powerShell('powershell.exe')];
  const shells = ['sh', 'dash'].filter(installed).map(shell => ({ name: shell, command: shell, args: [join(BIN, 'hackdesk')] }));
  return installed('pwsh') ? [...shells, powerShell('pwsh')] : shells;
}

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

// PowerShell takes a second or more to start, more on a cold Windows runner.
describe.each(availableRunners())('the hackdesk command under $name', { timeout: 30_000 }, (runner) => {
  let home: string;
  let server: Server | null;
  let requests: Recorded[];
  let replies: Reply[];

  beforeEach(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-script-')));
    requests = [];
    replies = [];
    server = null;
  });

  afterEach(async () => {
    await new Promise<void>(done => (server ? server.close(() => done()) : done()));
    // Windows can hold the folder briefly after a PowerShell exits.
    await rm(home, { recursive: true, force: true, maxRetries: 10 });
  });

  async function startBridge() {
    server = createServer((request, response) => void readBody(request).then(async (body) => {
      const form = await new Response(body, { headers: { 'content-type': request.headers['content-type']! } }).formData();
      requests.push({
        method: request.method!, url: request.url!, authorization: request.headers.authorization, args: form.getAll('arg') as string[], stdin: form.get('stdin') as string | null,
      });
      const { status = 200, exit, needsStdin, body: text = '' } = replies.shift() ?? { exit: 0 };
      response.writeHead(status, {
        'content-type': 'text/plain; charset=utf-8',
        ...(exit === undefined ? {} : { 'hackdesk-exit': String(exit) }),
        ...(needsStdin ? { 'hackdesk-stdin': '1' } : {}),
      });
      response.end(text);
    }));
    await new Promise<void>(done => server!.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    await mkdir(join(home, '.hackdesk'), { recursive: true });
    await writeFile(join(home, '.hackdesk', 'agent-bridge.json'), `${JSON.stringify({ version: 1, port, token: TOKEN, pid: process.pid }, null, 2)}\n`);
    return port;
  }

  function run(args: string[], { input, env = {}, cwd }: { input?: string; env?: Record<string, string>; cwd?: string } = {}) {
    return new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
      const child = execFile(runner.command, [...runner.args, ...args], {
        cwd: cwd ?? home,
        env: { ...process.env, HOME: home, USERPROFILE: home, ...env },
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      }, (error, stdout, stderr) => {
        done({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
      });
      // The command may exit before it reads its input, say on an error.
      child.stdin!.on('error', () => undefined);
      child.stdin!.end(input ?? '');
    });
  }

  it('says how to turn agent access on when HackDesk is not serving it', async () => {
    const result = await run(['state']);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/Settings (→|>) AI (→|>) Agent access/);
  });

  it('says HackDesk is not answering when the credentials outlived it', async () => {
    await startBridge();
    await new Promise<void>(done => server!.close(() => done()));
    server = null;
    const result = await run(['state']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('HackDesk is not answering');
  });

  it.runIf(!runner.name.includes('powershell') && runner.name !== 'pwsh')('says when curl is too old for the token header', async () => {
    await startBridge();
    const fakeBin = join(home, 'old-curl');
    await mkdir(fakeBin);
    await writeFile(join(fakeBin, 'curl'), '#!/bin/sh\necho "curl 7.29.0 (x86_64-redhat-linux-gnu) libcurl/7.29.0"\n', { mode: 0o755 });
    const result = await run(['state'], { env: { PATH: `${fakeBin}:${process.env.PATH ?? '/usr/bin:/bin'}` } });
    expect(result).toMatchObject({ code: 1, stderr: 'hackdesk: agent commands need curl 7.55 or later; this one is 7.29.\n' });
    expect(requests).toEqual([]);
  });

  it('passes on its arguments and prints what comes back, each character as it is', async () => {
    await startBridge();
    replies = [{ exit: 0, body: AWKWARD }];
    const args = ['run', 'me.daily.add', '--text', 'Say "hi" to C:\\Ann 週報 && $HOME; a=b --times 3', '--from=@file', '--to', '<file', 'two\nlines'];
    expect(await run(args)).toEqual({ code: 0, stdout: AWKWARD, stderr: '' });
    expect(requests).toEqual([{ method: 'POST', url: '/run', authorization: `Bearer ${TOKEN}`, args, stdin: null }]);
  });

  it.each(['', '\n', 'one', 'one\n', 'one\n\n', '\r\n\r\nHackdesk-Exit: 1\n'])('ends its output as HackDesk does: %j', async (body) => {
    await startBridge();
    replies = [{ exit: 0, body }];
    expect(await run(['read'])).toEqual({ code: 0, stdout: body, stderr: '' });
  });

  it('prints why a command failed, and exits as HackDesk says', async () => {
    await startBridge();
    replies = [{ exit: 2, body: 'HackDesk has no "command".\nRun: hackdesk help\n' }, { exit: 1, body: '' }, { status: 401, body: 'Bad token.\n' }];
    expect(await run(['read', 'x'])).toEqual({ code: 2, stdout: '', stderr: 'hackdesk: HackDesk has no "command".\nRun: hackdesk help\n' });
    expect(await run(['read', 'x'])).toMatchObject({ code: 1, stdout: '' });
    expect(await run(['read', 'x'])).toEqual({ code: 1, stdout: '', stderr: 'hackdesk: Bad token.\n' });
  });

  it.each([AWKWARD, '', 'one\n\n'])('sends standard input only once HackDesk asks for it: %j', async (input) => {
    await startBridge();
    replies = [{ exit: 1, needsStdin: true }, { exit: 0, body: 'Done.\n' }];
    expect(await run(['write', 'draft://a'], { input })).toEqual({ code: 0, stdout: 'Done.\n', stderr: '' });
    expect(requests.map(({ args, stdin }) => ({ args, stdin }))).toEqual([
      { args: ['write', 'draft://a'], stdin: null },
      { args: ['write', 'draft://a'], stdin: input },
    ]);
  });

  it('passes on long notes', async () => {
    await startBridge();
    const long = `${'週報 and more. '.repeat(20_000)}\n${'- item\n'.repeat(200_000)}`;
    replies = [{ exit: 1, needsStdin: true }, { exit: 0, body: long }];
    const result = await run(['write', 'draft://a'], { input: long });
    expect(result.code).toBe(0);
    // Not toBe: a failure would print it all.
    expect(result.stdout === long && requests[1]!.stdin === long).toBe(true);
  });

  it('says when an answer breaks off', async () => {
    await startBridge();
    server!.removeAllListeners('request');
    server!.on('request', (_request, response) => {
      response.writeHead(200, { 'hackdesk-exit': '0', 'content-length': '100' });
      response.write('only a part');
      setTimeout(() => response.destroy(), 50);
    });
    expect(await run(['read'])).toMatchObject({ code: 1, stderr: expect.stringContaining('HackDesk is not answering') as string });
  });

  it('prints each change as it comes, and says when HackDesk has closed', async () => {
    await startBridge();
    server!.removeAllListeners('request');
    let end: (() => void) | undefined;
    server!.on('request', (request, response) => {
      expect(request.headers['hackdesk-follow']).toBe('1');
      response.writeHead(200, { 'hackdesk-exit': '0', 'hackdesk-follow': '1' });
      response.write('{"note":"週報 \\\\n"}\n');
      end = () => response.destroy();
    });
    const child = spawn(runner.command, [...runner.args, 'watch'], { cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home } });
    let [out, error] = ['', ''];
    const first = new Promise<void>((done) => {
      child.stdout.setEncoding('utf8').on('data', (text: string) => { out += text; if (out.endsWith('\n')) done(); });
    });
    child.stderr.setEncoding('utf8').on('data', (text: string) => { error += text; });
    const exit = new Promise((done) => { child.on('close', done); });
    // It comes while the answer goes on.
    await first;
    expect(out).toBe('{"note":"週報 \\\\n"}\n');
    end!();
    expect(await exit).toBe(1);
    expect(error).toContain('HackDesk has closed');
  });

  it('says why it can’t follow changes', async () => {
    await startBridge();
    replies = [{ exit: 2, body: 'watch takes nothing more.\n' }, { status: 401, body: 'Try again.\n' }];
    expect(await run(['watch', 'a b'])).toEqual({ code: 2, stdout: '', stderr: 'hackdesk: watch takes nothing more.\n' });
    expect(await run(['watch'])).toEqual({ code: 1, stdout: '', stderr: 'hackdesk: Try again.\n' });
    expect(requests.map(({ args }) => args)).toEqual([['watch', 'a b'], ['watch']]);
  });

  it('says nothing to a hook but what HackDesk has for it', async () => {
    const nothing = { code: 0, stdout: '', stderr: '' };
    const input = '{"prompt":"Make this shorter"}';
    expect(await run(['--hook'], { input })).toEqual(nothing);
    await startBridge();
    replies = [{ exit: 0, body: 'The note 週報.\n' }, { exit: 1, body: 'No.\n' }];
    expect(await run(['--hook'], { input })).toEqual({ code: 0, stdout: 'The note 週報.\n', stderr: '' });
    expect(await run(['--hook'], { input })).toEqual(nothing);
    expect(requests[0]).toMatchObject({ args: ['--hook'], stdin: null });
    // One that never answers.
    server!.removeAllListeners('request');
    expect(await run(['--hook'], { input })).toEqual(nothing);
    server!.closeAllConnections();
  });

  it('leaves commands it doesn’t know, new and old, to HackDesk', async () => {
    await startBridge();
    for (const args of [['help'], ['help', 'read'], ['propose', 'a.md'], ['sing', 'a song']]) await run(args);
    expect(requests.map(({ args }) => args)).toEqual([['help'], ['help', 'read'], ['propose', 'a.md'], ['sing', 'a song']]);
  });

  it('says how to use it without HackDesk', async () => {
    const help = await run(['--help']);
    expect(help).toMatchObject({ code: 0, stdout: expect.stringContaining('hackdesk open <path>') as string });
    expect(await run(['help'])).toEqual(help);
    expect((await run(['--explode'])).stderr).toContain('unknown option --explode');
  });

  describe('opening a path', () => {
    /** A stand-in for HackDesk that writes down the path it was started with. */
    async function fakeApp() {
      const record = join(home, 'opened.txt');
      if (process.platform === 'win32') {
        const app = join(home, 'fake-hackdesk.cmd');
        await writeFile(app, `@echo off\r\n>"${record}" echo %~1\r\n`);
        return app;
      }
      const app = join(home, 'fake-hackdesk');
      await writeFile(app, `#!/bin/sh\nprintf '%s\\n' "$@" > "${record}"\n`);
      await chmod(app, 0o755);
      return app;
    }

    /** What the stand-in was started with. */
    async function startedWith() {
      const path = join(home, 'opened.txt');
      for (let attempt = 0; attempt < 250; attempt += 1) {
        const text = await readFile(path, 'utf8').catch(() => '');
        if (text.trim()) return text.trim();
        await new Promise(done => setTimeout(done, 20));
      }
      throw new Error('The app was not started.');
    }

    /** The path the stand-in was started with, through any links or short names. */
    const opened = async () => realpathSync(await startedWith());

    it('starts HackDesk in safe mode', async () => {
      const app = await fakeApp();
      expect((await run(['--safe-mode', 'notes'], { env: { HACKDESK_APP: app } })).stderr).toContain('goes alone');
      expect((await run(['--safe-mode'], { env: { HACKDESK_APP: app } })).code).toBe(0);
      expect(await startedWith()).toBe('--safe-mode');
    });

    it('starts HackDesk with the absolute path of a relative folder', async () => {
      const app = await fakeApp();
      await mkdir(join(home, 'notes', 'sub'), { recursive: true });
      const result = await run(['sub'], { cwd: join(home, 'notes'), env: { HACKDESK_APP: app } });
      expect(result).toMatchObject({ code: 0, stderr: '' });
      expect(await opened()).toBe(realpathSync(join(home, 'notes', 'sub')));
    });

    it('opens a Markdown file, and a path named like a command with open', async () => {
      const app = await fakeApp();
      await mkdir(join(home, 'search'));
      await writeFile(join(home, 'search', 'Note.md'), '# Note\n');
      expect((await run(['open', join('search', 'Note.md')], { env: { HACKDESK_APP: app } })).code).toBe(0);
      expect(await opened()).toBe(realpathSync(join(home, 'search', 'Note.md')));
    });

    it('refuses what HackDesk cannot open', async () => {
      const app = await fakeApp();
      await writeFile(join(home, 'photo.png'), '');
      expect((await run(['missing'], { env: { HACKDESK_APP: app } })).stderr).toContain('no such file or folder');
      expect((await run(['photo.png'], { env: { HACKDESK_APP: app } })).stderr).toContain('folders and Markdown');
      expect((await run(['notes', 'photo.png'], { env: { HACKDESK_APP: app } })).stderr).toContain('one folder or file at a time');
      expect(await readFile(join(home, 'opened.txt'), 'utf8').catch(() => null)).toBeNull();
      // HackDesk would say that it has no such command.
      await startBridge();
      expect((await run(['missing.md'])).stderr).toContain('no such file or folder');
      expect((await run([join('missing', 'folder')])).stderr).toContain('no such file or folder');
      expect(requests).toEqual([]);
    });
  });
});

describe.runIf(process.platform === 'win32')('hackdesk.cmd', () => {
  it('runs the PowerShell script with the arguments it was given', () => {
    const result = spawnSync(process.env.ComSpec ?? 'C:\\Windows\\System32\\cmd.exe', ['/d', '/s', '/c', `""${join(BIN, 'hackdesk.cmd')}" --help"`], { encoding: 'utf8', windowsVerbatimArguments: true });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('hackdesk open <path>');
  });
});
