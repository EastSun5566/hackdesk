import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { mkdir, open, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { renameOver } from '../../../../src/lib/rename-over';

export const AGENT_BRIDGE_CREDENTIALS_NAME = 'agent-bridge.json';

/** What an agent reads to reach the bridge: where it listens and the token it must send. */
export type AgentBridgeCredentials = {
  version: 1;
  port: number;
  token: string;
  pid: number;
};

/** 32 random bytes, new each time the bridge starts. */
export function createAgentBridgeToken() {
  return randomBytes(32).toString('base64url');
}

/**
 * Writes the credentials readable by this user only (0600) and swaps them in with one rename, so an
 * agent never reads half a file or an older token.
 */
export async function writeAgentBridgeCredentials(path: string, credentials: AgentBridgeCredentials) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporaryPath = `${path}.tmp-${randomUUID()}`;
  let created = false;
  try {
    const handle = await open(temporaryPath, 'wx', 0o600);
    created = true;
    try {
      await handle.writeFile(`${JSON.stringify(credentials, null, 2)}\n`, 'utf8');
      await handle.datasync();
    } finally {
      await handle.close();
    }
    await renameOver(temporaryPath, path);
  } catch (error) {
    if (created) await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function isRunningElsewhere(pid: unknown) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Removes credentials a run that did not quit cleanly left behind. A file whose process still runs
 * belongs to another HackDesk sharing this home folder (another user-data folder, a dev build), so
 * it stays. Synchronous, like removeAgentBridgeCredentials.
 */
export function removeLeftoverAgentBridgeCredentials(path: string) {
  try {
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (stored && typeof stored === 'object' && isRunningElsewhere((stored as { pid?: unknown }).pid)) return;
  } catch {
    // Missing or unreadable: nothing anyone can use is lost by removing it.
  }
  rmSync(path, { force: true });
}

/**
 * Removes the credentials while they still hold this token, so stopping never deletes a file that a
 * later start wrote. Synchronous: it also runs while the app quits, which cannot wait.
 */
export function removeAgentBridgeCredentials(path: string, token: string) {
  try {
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!stored || typeof stored !== 'object' || (stored as { token?: unknown }).token !== token) return;
    rmSync(path, { force: true });
  } catch {
    // Missing or unreadable: there is nothing of ours to remove.
  }
}
