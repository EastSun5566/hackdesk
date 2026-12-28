import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CliAnswer, CliInput } from './cli';
import { createAgentBridge } from './server';

function send(port: number, token: string, form = new FormData()) {
  return new Promise<{ status: number; exit?: string; length?: string; body: string }>((resolve, reject) => {
    const { headers, body } = new Request('http://127.0.0.1', { method: 'POST', body: form });
    void new Response(body).bytes().then((bytes) => {
      const outgoing = httpRequest({
        host: '127.0.0.1', port, path: '/run', method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': headers.get('content-type')! },
      }, (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => { text += chunk; });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, exit: response.headers['hackdesk-exit'] as string | undefined, length: response.headers['content-length'], body: text }));
      });
      outgoing.on('error', reject);
      outgoing.end(bytes);
    }, reject);
  });
}

async function readCredentials(path: string) {
  return JSON.parse(await readFile(path, 'utf8')) as { port: number; token: string; pid: number };
}

const run = vi.fn<(input: CliInput) => Promise<CliAnswer>>(async () => ({ exit: 0, output: 'Done.\n' }));

describe('agent bridge server', () => {
  let directory: string;
  let credentialsPath: string;
  let bridge: ReturnType<typeof createAgentBridge>;
  const log = vi.fn();

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'hackdesk-bridge-'));
    credentialsPath = join(directory, 'agent-bridge.json');
    bridge = createAgentBridge({
      credentialsPath,
      run,
      log,
    });
  });

  afterEach(async () => {
    bridge.dispose();
    await rm(directory, { recursive: true, force: true });
  });

  it('does not listen or write credentials until it is enabled', async () => {
    expect(bridge.getPort()).toBeNull();
    await expect(stat(credentialsPath)).rejects.toThrow();
  });

  it('removes a credentials file left by a run that did not quit cleanly when it starts off', async () => {
    await writeFile(credentialsPath, JSON.stringify({ version: 1, port: 1, token: 'stale', pid: process.pid }));

    await bridge.setEnabled(false);

    await expect(stat(credentialsPath)).rejects.toThrow();
  });

  it('serves the API on 127.0.0.1 with the token from its credentials file', async () => {
    await bridge.setEnabled(true);

    const credentials = await readCredentials(credentialsPath);
    expect(credentials).toEqual({ version: 1, port: bridge.getPort(), token: expect.any(String), pid: process.pid });
    await expect(send(credentials.port, credentials.token)).resolves.toEqual({ status: 200, exit: '0', length: '6', body: 'Done.\n' });
    await expect(send(credentials.port, 'wrong')).resolves.toMatchObject({ status: 401 });
  });

  it('passes on the arguments and standard input, multi-byte text included', async () => {
    await bridge.setEnabled(true);
    const { port, token } = await readCredentials(credentialsPath);
    const form = new FormData();
    form.append('arg', 'write');
    form.append('stdin', '# 週會筆記');

    await send(port, token, form);
    expect(run).toHaveBeenLastCalledWith({ args: ['write'], stdin: '# 週會筆記' });

    // It says how long the answer is, so the command knows one that broke off.
    run.mockResolvedValueOnce({ exit: 0, output: '週會' });
    expect(await send(port, token, form)).toEqual({ status: 200, exit: '0', length: '6', body: '週會' });
  });

  it('sends an answer while it still comes, until either side ends it', async () => {
    await bridge.setEnabled(true);
    const { port, token } = await readCredentials(credentialsPath);
    const ended = vi.fn();
    run.mockImplementation(async ({ canFollow }) => ({ exit: 0, output: '', follow: async (write, signal) => {
      await write(`${canFollow}\n`);
      await new Promise((done) => { signal.addEventListener('abort', done); });
      ended();
    } }));
    const follow = async () => {
      const form = new FormData();
      form.append('arg', 'watch');
      const stop = new AbortController();
      const response = await fetch(`http://127.0.0.1:${port}/run`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'hackdesk-follow': '1' }, body: form, signal: stop.signal });
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('true\n');
      return { stop, reader };
    };
    const { stop } = await follow();
    stop.abort();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());

    const { reader } = await follow();
    await bridge.setEnabled(false);
    await expect(reader.read()).rejects.toThrow();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(2));
    run.mockImplementation(async () => ({ exit: 0, output: 'Done.\n' }));
  });

  it('stops listening and removes its credentials when turned off', async () => {
    await bridge.setEnabled(true);
    const { port, token } = await readCredentials(credentialsPath);

    await bridge.setEnabled(false);

    expect(bridge.getPort()).toBeNull();
    await expect(stat(credentialsPath)).rejects.toThrow();
    await expect(send(port, token)).rejects.toThrow();
  });

  it('starts each time with a new token', async () => {
    await bridge.setEnabled(true);
    const first = await readCredentials(credentialsPath);
    await bridge.setEnabled(true);
    expect((await readCredentials(credentialsPath)).token).toBe(first.token);

    await bridge.setEnabled(false);
    await bridge.setEnabled(true);
    const second = await readCredentials(credentialsPath);

    expect(second.token).not.toBe(first.token);
    await expect(send(second.port, first.token)).resolves.toMatchObject({ status: 401 });
  });

  it('restarts with a new token on Reset Access, and stays off when it was off', async () => {
    await bridge.restart();
    expect(bridge.getPort()).toBeNull();

    await bridge.setEnabled(true);
    const first = await readCredentials(credentialsPath);
    await bridge.restart();
    const second = await readCredentials(credentialsPath);

    expect(second.token).not.toBe(first.token);
    await expect(send(second.port, first.token)).resolves.toMatchObject({ status: 401 });
    await expect(send(second.port, second.token)).resolves.toMatchObject({ status: 200 });
  });

  it('settles once every change asked for so far has happened', async () => {
    void bridge.setEnabled(true);
    await bridge.settled();
    expect(bridge.getPort()).not.toBeNull();
  });

  it('applies quick changes of the setting in order', async () => {
    void bridge.setEnabled(true);
    void bridge.setEnabled(false);
    await bridge.setEnabled(true);
    expect(bridge.getPort()).not.toBeNull();

    void bridge.setEnabled(true);
    await bridge.setEnabled(false);
    expect(bridge.getPort()).toBeNull();
    await expect(stat(credentialsPath)).rejects.toThrow();
  });

  it('stops a start that finishes after the app began quitting', async () => {
    const starting = bridge.setEnabled(true);
    bridge.dispose();
    await starting;

    expect(bridge.getPort()).toBeNull();
    await expect(stat(credentialsPath)).rejects.toThrow();
    await bridge.setEnabled(true);
    expect(bridge.getPort()).toBeNull();
  });

  it('logs and stays off when it cannot write its credentials', async () => {
    const blocked = createAgentBridge({
      credentialsPath: join(directory, 'missing-parent-file', 'agent-bridge.json'),
      run,
      log,
    });
    // A file where the folder should be makes the write fail.
    await writeFile(join(directory, 'missing-parent-file'), '');

    await blocked.setEnabled(true);

    expect(blocked.getPort()).toBeNull();
    expect(log).toHaveBeenCalledWith('Agent bridge: could not start.', expect.any(Error));
    blocked.dispose();
  });
});
