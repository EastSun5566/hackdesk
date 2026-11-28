import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createAgentBridgeToken,
  removeAgentBridgeCredentials,
  removeLeftoverAgentBridgeCredentials,
  writeAgentBridgeCredentials,
} from './credentials';

describe('agent bridge credentials', () => {
  let directory: string;
  let path: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'hackdesk-bridge-'));
    path = join(directory, 'nested', 'agent-bridge.json');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('makes a new 32-byte token each time', () => {
    const token = createAgentBridgeToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(createAgentBridgeToken()).not.toBe(token);
  });

  it('writes the port and token readable by this user only, replacing the previous file whole', async () => {
    await writeAgentBridgeCredentials(path, { version: 1, port: 4100, token: 'first', pid: 1 });
    await writeAgentBridgeCredentials(path, { version: 1, port: 4200, token: 'second', pid: 2 });

    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 1, port: 4200, token: 'second', pid: 2 });
    expect(await readdir(join(directory, 'nested'))).toEqual(['agent-bridge.json']);
    if (process.platform !== 'win32') {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      expect((await stat(join(directory, 'nested'))).mode & 0o077).toBe(0);
    }
  });

  it('removes the file only while it still holds the given token', async () => {
    await writeAgentBridgeCredentials(path, { version: 1, port: 4100, token: 'current', pid: 1 });

    removeAgentBridgeCredentials(path, 'older');
    expect(JSON.parse(await readFile(path, 'utf8')).token).toBe('current');

    removeAgentBridgeCredentials(path, 'current');
    await expect(stat(path)).rejects.toThrow();
  });

  it('removes leftover credentials, but keeps those of a HackDesk still running elsewhere', async () => {
    const write = (pid: unknown) => writeAgentBridgeCredentials(path, { version: 1, port: 4100, token: 't', pid } as never);
    const finished = spawnSync(process.execPath, ['-e', '']).pid;

    await write(process.ppid);
    removeLeftoverAgentBridgeCredentials(path);
    expect(JSON.parse(await readFile(path, 'utf8')).pid).toBe(process.ppid);

    for (const pid of [finished, process.pid, 'not a pid', -1]) {
      await write(pid);
      removeLeftoverAgentBridgeCredentials(path);
      await expect(stat(path), String(pid)).rejects.toThrow();
    }

    await writeFile(path, '{damaged');
    removeLeftoverAgentBridgeCredentials(path);
    await expect(stat(path)).rejects.toThrow();
    expect(() => removeLeftoverAgentBridgeCredentials(path)).not.toThrow();
  });

  it('leaves a missing or damaged file alone', async () => {
    expect(() => removeAgentBridgeCredentials(path, 'any')).not.toThrow();
    await writeFile(join(directory, 'damaged.json'), '{not json');
    expect(() => removeAgentBridgeCredentials(join(directory, 'damaged.json'), 'any')).not.toThrow();
    expect(await readFile(join(directory, 'damaged.json'), 'utf8')).toBe('{not json');
  });
});
