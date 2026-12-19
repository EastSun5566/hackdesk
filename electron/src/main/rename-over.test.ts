import { describe, expect, it, vi } from 'vitest';
import { renameOver } from './rename-over';

function failing(code: string, times: number) {
  let calls = 0;
  return vi.fn(async () => {
    calls += 1;
    if (calls <= times) throw Object.assign(new Error(`${code}: rename`), { code });
  });
}

describe('renameOver', () => {
  it('retries on Windows while another process has the target open', async () => {
    const rename = failing('EPERM', 3);
    const sleep = vi.fn(async (_ms: number) => undefined);
    await renameOver('settings.json.tmp', 'settings.json', { platform: 'win32', rename, sleep });
    expect(rename).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([10, 20, 30]);
  });

  it('retries EBUSY and EACCES on Windows too', async () => {
    for (const code of ['EBUSY', 'EACCES']) {
      const rename = failing(code, 1);
      await renameOver('a', 'b', { platform: 'win32', rename, sleep: async () => undefined });
      expect(rename).toHaveBeenCalledTimes(2);
    }
  });

  it('gives up after a few seconds and reports the error', async () => {
    let clock = 0;
    const rename = failing('EPERM', Number.POSITIVE_INFINITY);
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    await expect(renameOver('a', 'b', { platform: 'win32', rename, sleep, now: () => clock })).rejects.toMatchObject({ code: 'EPERM' });
    expect(clock).toBeGreaterThanOrEqual(5_000);
    expect(clock).toBeLessThan(5_200);
  });

  it('does not retry other errors, or on other platforms', async () => {
    const missing = failing('ENOENT', 1);
    await expect(renameOver('a', 'b', { platform: 'win32', rename: missing })).rejects.toMatchObject({ code: 'ENOENT' });
    expect(missing).toHaveBeenCalledTimes(1);

    const busy = failing('EPERM', 1);
    await expect(renameOver('a', 'b', { platform: 'linux', rename: busy })).rejects.toMatchObject({ code: 'EPERM' });
    expect(busy).toHaveBeenCalledTimes(1);
  });
});
