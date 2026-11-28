import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAgentProposals } from './proposals';
import { createAgentBridge } from './server';

function get(port: number, token: string, path = '/v1/status') {
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const outgoing = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      headers: { authorization: `Bearer ${token}` },
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

async function readCredentials(path: string) {
  return JSON.parse(await readFile(path, 'utf8')) as { port: number; token: string; pid: number };
}

const notes = {
  listWorkspaces: async () => [],
  search: async () => null,
  readNote: async () => null,
};
const editor = {
  snapshot: async () => ({ status: 'no-window' as const }),
  createDraft: vi.fn(async () => ({ status: 'answered' as const, value: { accepted: true as const } })),
  propose: async () => ({ status: 'no-window' as const }),
};

function post(port: number, token: string, path: string, body: string) {
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const outgoing = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) }));
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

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
      getStatus: () => ({ app: 'HackDesk', version: '2.0.0', apiVersion: 1 }),
      notes,
      editor,
      proposals: createAgentProposals(),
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
    await expect(get(credentials.port, credentials.token)).resolves.toEqual({
      status: 200,
      body: { app: 'HackDesk', version: '2.0.0', apiVersion: 1 },
    });
    await expect(get(credentials.port, 'wrong')).resolves.toMatchObject({ status: 401 });
    await expect(get(credentials.port, credentials.token, '/v1/workspaces')).resolves.toEqual({ status: 200, body: { workspaces: [] } });
  });

  it('reads a request body, multi-byte text included', async () => {
    await bridge.setEnabled(true);
    const { port, token } = await readCredentials(credentialsPath);

    await expect(post(port, token, '/v1/drafts', JSON.stringify({ content: '# 週會筆記' }))).resolves.toEqual({ status: 201, body: { accepted: true } });
    expect(editor.createDraft).toHaveBeenCalledWith('# 週會筆記');
    await expect(get(port, token, '/v1/editor')).resolves.toMatchObject({ status: 409 });
  });

  it('stops listening and removes its credentials when turned off', async () => {
    await bridge.setEnabled(true);
    const { port, token } = await readCredentials(credentialsPath);

    await bridge.setEnabled(false);

    expect(bridge.getPort()).toBeNull();
    await expect(stat(credentialsPath)).rejects.toThrow();
    await expect(get(port, token)).rejects.toThrow();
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
    await expect(get(second.port, first.token)).resolves.toMatchObject({ status: 401 });
  });

  it('restarts with a new token on Reset Access, and stays off when it was off', async () => {
    await bridge.restart();
    expect(bridge.getPort()).toBeNull();

    await bridge.setEnabled(true);
    const first = await readCredentials(credentialsPath);
    await bridge.restart();
    const second = await readCredentials(credentialsPath);

    expect(second.token).not.toBe(first.token);
    await expect(get(second.port, first.token)).resolves.toMatchObject({ status: 401 });
    await expect(get(second.port, second.token)).resolves.toMatchObject({ status: 200 });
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
      getStatus: () => ({ app: 'HackDesk', version: '2.0.0', apiVersion: 1 }),
      notes,
      editor,
      proposals: createAgentProposals(),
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
