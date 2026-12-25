import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { buildSearchPath, parseLoginShellPath, readLoginShellPath, readTerminalPath } from './terminal-path';

describe('the PATH of a terminal', () => {
  it('reads the PATH between markers and ignores shell noise', () => {
    expect(parseLoginShellPath('motd\n__HACKDESK_LOGIN_PATH__\n/opt/bin:/usr/bin\n__HACKDESK_LOGIN_PATH__\n')).toBe('/opt/bin:/usr/bin');
    expect(parseLoginShellPath('no markers')).toBeNull();
  });

  it('searches the login PATH first, then the inherited PATH, then well-known folders', () => {
    const path = buildSearchPath('/login/bin:/usr/bin', { PATH: '/usr/bin:/inherited/bin' }, 'darwin', '/Users/me');
    expect(path.slice(0, 3)).toEqual(['/login/bin', '/usr/bin', '/inherited/bin']);
    expect(path).toContain('/opt/homebrew/bin');
    expect(path).toContain('/Users/me/.local/bin');
    expect(new Set(path).size).toBe(path.length);
  });

  it.skipIf(process.platform === 'win32')('waits no longer for a login shell that is stuck', async () => {
    const shell = join(await mkdtemp(join(tmpdir(), 'hackdesk-shell-')), 'shell');
    await writeFile(shell, "#!/bin/sh\ntrap '' TERM\nsleep 30\n");
    await chmod(shell, 0o755);
    expect(await readLoginShellPath({ PATH: '/usr/bin:/bin', SHELL: shell }, 'linux', 200)).toBeNull();
  });

  it('gives a plugin the PATH of a terminal, except on Windows', async () => {
    const options = { env: { PATH: '/usr/bin:/bin' }, home: '/Users/me', loginShellPath: async () => '/opt/tools/bin:/usr/bin' };
    const path = await readTerminalPath({ ...options, platform: 'darwin' });
    expect(path).toMatch(/^\/opt\/tools\/bin:\/usr\/bin:\/bin:\/opt\/homebrew\/bin:/);
    // The shell says nothing, or takes too long.
    expect(await readTerminalPath({ ...options, platform: 'darwin', loginShellPath: async () => null })).toMatch(/^\/usr\/bin:\/bin:\/opt\/homebrew\/bin:/);
    expect(await readTerminalPath({ ...options, platform: 'win32' })).toBeNull();
  });
});
