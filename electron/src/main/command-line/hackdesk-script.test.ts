import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const BIN = resolve(import.meta.dirname, '../../../../build/bin');
const TOKEN = 'test-token_123';

/** Text that JSON and shells both find awkward: quotes, backslashes, tabs, CRLF, control bytes, non-ASCII. */
const AWKWARD = '# Plan "v2"\r\n\tC:\\notes\\new \\"quoted\\"\n\u0001bell\u001f é 週報 😀\n\\\\n literal\nno newline at the end';

type Recorded = { method: string; url: string; authorization?: string; contentType?: string; body: string };
type Reply = { status?: number; body: unknown };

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
  return Buffer.concat(chunks).toString('utf8');
}

// PowerShell takes a second or more to start, more on a cold Windows runner.
describe.each(availableRunners())('the hackdesk command under $name', { timeout: 30_000 }, (runner) => {
  let home: string;
  let server: Server | null;
  let requests: Recorded[];
  let routes: Map<string, Reply | Reply[]>;

  beforeEach(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), 'hackdesk-script-')));
    requests = [];
    routes = new Map();
    server = null;
  });

  afterEach(async () => {
    await new Promise<void>(done => (server ? server.close(() => done()) : done()));
    // Windows can hold the folder briefly after a PowerShell exits.
    await rm(home, { recursive: true, force: true, maxRetries: 10 });
  });

  async function startBridge() {
    server = createServer((request, response) => void readBody(request).then((body) => {
      requests.push({ method: request.method!, url: request.url!, authorization: request.headers.authorization, contentType: request.headers['content-type'], body });
      if (request.headers.authorization !== `Bearer ${TOKEN}`) {
        response.writeHead(401, { 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: { code: 'unauthorized', message: 'Bad token.' } }));
        return;
      }
      const path = new URL(request.url!, 'http://127.0.0.1').pathname;
      const route = routes.get(path);
      const reply = Array.isArray(route) ? (route.length > 1 ? route.shift()! : route[0]!) : route;
      response.writeHead(reply?.status ?? (reply ? 200 : 404), { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(reply?.body ?? { error: { code: 'not_found', message: `No ${path}.` } }));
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
    const result = await run(['status']);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/Settings (→|>) AI (→|>) Agent access/);
  });

  it('says HackDesk is not answering when the credentials outlived it', async () => {
    await startBridge();
    await new Promise<void>(done => server!.close(() => done()));
    server = null;
    const result = await run(['status']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('HackDesk is not answering');
  });

  it.runIf(!runner.name.includes('powershell') && runner.name !== 'pwsh')('says when curl is too old for the token header', async () => {
    await startBridge();
    const fakeBin = join(home, 'old-curl');
    await mkdir(fakeBin);
    await writeFile(join(fakeBin, 'curl'), '#!/bin/sh\necho "curl 7.29.0 (x86_64-redhat-linux-gnu) libcurl/7.29.0"\n', { mode: 0o755 });
    const result = await run(['status'], { env: { PATH: `${fakeBin}:${process.env.PATH ?? '/usr/bin:/bin'}` } });
    expect(result).toMatchObject({ code: 1, stderr: 'hackdesk: agent commands need curl 7.55 or later; this one is 7.29.\n' });
    expect(requests).toEqual([]);
  });

  it('prints the answer and sends the token as a header', async () => {
    await startBridge();
    routes.set('/v1/status', { body: { app: 'HackDesk', apiVersion: 1 } });
    const result = await run(['status']);
    expect(result).toMatchObject({ code: 0, stdout: '{"app":"HackDesk","apiVersion":1}\n' });
    expect(requests[0]).toMatchObject({ method: 'GET', url: '/v1/status', authorization: `Bearer ${TOKEN}` });
  });

  it('manages plugins', async () => {
    await startBridge();
    routes.set('/v1/plugins', [{ body: { plugins: [], safeMode: null } }, { status: 201, body: { message: 'Made "it".' } }]);
    routes.set('/v1/plugin-guide', { body: { content: AWKWARD } });
    routes.set('/v1/plugins/me.daily/logs', { body: { message: '10:00:00 log   "one"\n10:00:01 error two' } });
    routes.set('/v1/plugins/me.daily/apply', [{ body: { message: 'Daily is on and works.' } }, {
      status: 422, body: { error: { code: 'plugin_failed', message: 'ui.tsx:1:2 One "thing".\nui.tsx:3:4 Another.' } },
    }]);
    expect(await run(['plugin', 'list'])).toMatchObject({ code: 0, stdout: '{"plugins":[],"safeMode":null}\n' });
    expect(await run(['plugin', 'new', 'me.daily'])).toMatchObject({ code: 0, stdout: 'Made "it".\n' });
    expect(requests[1]).toMatchObject({ method: 'POST', url: '/v1/plugins', contentType: expect.stringContaining('application/json') as string, body: '{"id":"me.daily"}' });
    expect(await run(['plugin', 'new', 'me.daily', '--with', 'main'])).toMatchObject({ code: 0 });
    expect(requests[2]).toMatchObject({ url: '/v1/plugins', body: '{"id":"me.daily","with":"main"}' });
    expect(await run(['plugin', 'docs'])).toMatchObject({ code: 0, stdout: AWKWARD });
    expect(await run(['plugin', 'apply', 'me.daily'])).toMatchObject({ code: 0, stdout: 'Daily is on and works.\n' });
    expect(requests[4]).toMatchObject({ method: 'POST', url: '/v1/plugins/me.daily/apply', body: '' });
    expect(await run(['plugin', 'apply', 'me.daily'])).toMatchObject({ code: 1, stdout: '', stderr: 'hackdesk: ui.tsx:1:2 One "thing".\nui.tsx:3:4 Another.\n' });
    expect(await run(['plugin', 'logs', 'me.daily'])).toMatchObject({ code: 0, stdout: '10:00:00 log   "one"\n10:00:01 error two\n' });
    expect(requests.at(-1)).toMatchObject({ method: 'GET', url: '/v1/plugins/me.daily/logs' });
  });

  it('lists the commands of plugins and runs one', async () => {
    await startBridge();
    routes.set('/v1/commands', { body: { commands: [] } });
    routes.set('/v1/commands/me.daily.add', [{ body: { result: AWKWARD } }, { body: { result: '' } }, { status: 422, body: { error: { code: 'command_failed', message: 'No "text".' } } }]);
    expect(await run(['commands'])).toMatchObject({ code: 0, stdout: '{"commands":[]}\n' });
    // Each value is one argument, whatever is in it.
    const text = 'Say "hi" to C:\\Ann 週報 && $HOME --times 3';
    expect(await run(['run', 'me.daily.add', '--text', text, '--times', '2'])).toMatchObject({ code: 0, stdout: `${AWKWARD}\n` });
    expect(requests[1]).toMatchObject({ method: 'POST', url: '/v1/commands/me.daily.add', contentType: expect.stringContaining('application/json') as string });
    expect(JSON.parse(requests[1]!.body)).toEqual({ args: { text, times: '2' } });
    expect(await run(['run', 'me.daily.add'])).toMatchObject({ code: 0, stdout: '' });
    expect(JSON.parse(requests[2]!.body)).toEqual({ args: {} });
    expect(await run(['run', 'me.daily.add'])).toMatchObject({ code: 1, stdout: '', stderr: 'hackdesk: No "text".\n' });
  });

  it.each([[['run'], 'give a command\'s id'], [['run', 'me.daily.add', 'text'], '--<argument> <value>'], [['run', 'me.daily.add', '--text'], '--text needs a value'], [['commands', 'x'], 'nothing goes after it']])(
    'says how to use %j', async (args, expected) => {
      expect(await run(args)).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining(expected) as string });
    },
  );

  it.each([[[], 'list, new, check, apply, logs'], [['explode'], 'unknown command explode'], [['apply'], 'give the plugin\'s id'], [['new'], 'give the plugin\'s id'], [['new', 'me.daily', '--with', 'ui'], '--with main'], [['new', 'me.daily', 'more'], '--with main'], [['list', 'x'], 'nothing goes after it']])(
    'says how to use plugin %j', async (args, expected) => {
      const result = await run(['plugin', ...args]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(expected);
    },
  );

  it('searches the active workspace by default and encodes the query', async () => {
    await startBridge();
    routes.set('/v1/workspaces', { body: { workspaces: [
      { id: 'local:other', kind: 'local', name: 'Other "vault"', active: false, noteCount: 1 },
      { id: 'local:mine', kind: 'local', name: 'Mine', active: true, noteCount: 2 },
    ] } });
    routes.set('/v1/search', { body: { matches: [] } });
    const result = await run(['search', '--limit', '5', '週報', 'plan', '&', 'more']);
    expect(result.code).toBe(0);
    const search = new URL(requests[1]!.url, 'http://127.0.0.1');
    expect(Object.fromEntries(search.searchParams)).toEqual({ q: '週報 plan & more', workspace: 'local:mine', limit: '5' });
  });

  it('prints a note as Markdown, byte for byte', async () => {
    await startBridge();
    routes.set('/v1/notes/a%2Fb%20c', { body: { note: { title: 'Plan "content": x', content: AWKWARD, cached: false } } });
    const result = await run(['read', '--workspace', 'hackmd:personal', 'a/b c']);
    expect(result).toMatchObject({ code: 0, stdout: AWKWARD });
    expect(new URL(requests[0]!.url, 'http://127.0.0.1').searchParams.get('workspace')).toBe('hackmd:personal');
  });

  it('prints HackDesk’s message for an error answer', async () => {
    await startBridge();
    routes.set('/v1/notes/x', { status: 404, body: { error: { code: 'note_not_found', message: 'This workspace has no "x".' } } });
    const result = await run(['read', '--workspace', 'local:a', 'x']);
    expect(result.code).toBe(1);
    expect(result.stderr).toBe('hackdesk: This workspace has no "x".\n');
  });

  it('prints the active tab’s text', async () => {
    await startBridge();
    routes.set('/v1/editor', { body: {
      workspace: 'local:a',
      tabs: [{ tabId: 't1', kind: 'note', noteId: 'n1', workspace: 'local:a', title: 'A', unsaved: false, active: true }],
      activeTab: { tabId: 't1', kind: 'note', noteId: 'n1', workspace: 'local:a', title: 'A', unsaved: false, active: true, content: AWKWARD, selection: null },
    } });
    expect(await run(['editor', '--content'])).toMatchObject({ code: 0, stdout: AWKWARD });
  });

  it('sends a draft from standard input as JSON that keeps the text exactly', async () => {
    await startBridge();
    routes.set('/v1/drafts', { status: 201, body: { accepted: true } });
    const result = await run(['draft'], { input: AWKWARD });
    expect(result).toMatchObject({ code: 0, stdout: 'HackDesk opened a new draft.\n' });
    expect(requests[0]).toMatchObject({ method: 'POST', contentType: expect.stringMatching(/^application\/json(;|$)/) });
    expect(JSON.parse(requests[0]!.body)).toEqual({ content: AWKWARD });
    // A literal - names standard input too. Windows PowerShell's -File does not always pass a lone
    // - through, so there it must at least fail out loud rather than send something else.
    const dash = await run(['draft', '-'], { input: AWKWARD });
    if (runner.name === 'powershell.exe' && dash.code !== 0) {
      expect(dash.stderr).not.toBe('');
      expect(requests).toHaveLength(1);
    } else {
      expect(dash).toMatchObject({ code: 0, stderr: '' });
      expect(JSON.parse(requests[1]!.body)).toEqual({ content: AWKWARD });
    }
  });

  it('keeps a final newline and an empty line from a file', async () => {
    await startBridge();
    routes.set('/v1/drafts', { status: 201, body: { accepted: true } });
    await writeFile(join(home, 'draft.md'), 'one\n\n');
    expect((await run(['draft', 'draft.md'])).code).toBe(0);
    expect(JSON.parse(requests[0]!.body)).toEqual({ content: 'one\n\n' });
  });

  it('proposes text for the active tab and waits for the decision', async () => {
    await startBridge();
    routes.set('/v1/editor', { body: {
      workspace: 'local:a',
      tabs: [
        { tabId: 'other', kind: 'note', noteId: 'n0', workspace: 'local:a', title: 'Other', unsaved: false, active: false },
        { tabId: 'tab "1"', kind: 'note', noteId: 'n1', workspace: 'local:a', title: 'A', unsaved: true, active: true },
      ],
      activeTab: null,
    } });
    routes.set('/v1/proposals', { status: 202, body: { proposalId: 'p1', status: 'pending' } });
    routes.set('/v1/proposals/p1', [{ body: { proposalId: 'p1', status: 'pending' } }, { body: { proposalId: 'p1', status: 'accepted' } }]);
    await writeFile(join(home, 'base.md'), 'old\n');
    const result = await run(['propose', '--base', 'base.md'], { input: AWKWARD });
    expect(result).toMatchObject({ code: 0, stdout: 'accepted\n' });
    const proposal = requests.find(request => request.method === 'POST')!;
    expect(JSON.parse(proposal.body)).toEqual({ tabId: 'tab "1"', baseContent: 'old\n', content: AWKWARD });
    expect(requests.filter(request => request.url === '/v1/proposals/p1')).toHaveLength(2);
  });

  it('returns at once with --no-wait, and tells what became of the proposal later', async () => {
    await startBridge();
    routes.set('/v1/proposals', { status: 202, body: { proposalId: 'p 2', status: 'pending' } });
    routes.set('/v1/proposals/p%202', { body: { proposalId: 'p 2', status: 'discarded' } });
    await writeFile(join(home, 'base.md'), 'old\n');
    await writeFile(join(home, 'new.md'), 'new\n');
    expect(await run(['propose', '--no-wait', '--tab', 't1', '--base', 'base.md', 'new.md'])).toMatchObject({ code: 0, stdout: 'p 2\n' });
    expect(JSON.parse(requests[0]!.body)).toEqual({ tabId: 't1', baseContent: 'old\n', content: 'new\n' });
    expect(await run(['proposal', 'p 2'])).toMatchObject({ code: 0, stdout: 'discarded\n', stderr: '' });
  });

  it('refuses a proposal without the text it changed', async () => {
    const result = await run(['propose', 'new.md']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--base');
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
    });
  });
});

describe.runIf(process.platform === 'win32')('hackdesk.cmd', () => {
  it('runs the PowerShell script with the arguments it was given', () => {
    const result = spawnSync(process.env.ComSpec ?? 'C:\\Windows\\System32\\cmd.exe', ['/d', '/s', '/c', `""${join(BIN, 'hackdesk.cmd')}" --help"`], { encoding: 'utf8', windowsVerbatimArguments: true });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('hackdesk propose --base <file>');
  });
});
