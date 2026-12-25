import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestHackmd, jsonResponse, textResponse } from './hackmd.test-utils';

describe('image tokens', () => {
  const start = Date.parse('2026-12-25T00:00:00Z');
  const minutes = (count: number) => count * 60_000;
  const issued = (token: string, expiresAt: number) => jsonResponse({ token, expiresAt });

  beforeEach(() => { vi.useFakeTimers({ now: start }); });
  afterEach(() => { vi.useRealTimers(); });

  it('asks for a desktop token once, and again only when it is about to expire', async () => {
    const { calls, hackmd } = createTestHackmd([issued('first', start + minutes(10)), issued('second', start + minutes(20))]);
    expect(await Promise.all([hackmd.getImageToken(), hackmd.getImageToken()])).toEqual(['first', 'first']);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'https://api.test/v1/image-token', init: { method: 'POST', body: '{"client":"desktop"}' } });

    vi.setSystemTime(start + minutes(8));
    expect(await hackmd.getImageToken()).toBe('first');
    vi.setSystemTime(start + minutes(9.5));
    expect(await Promise.all([hackmd.getImageToken(), hackmd.getImageToken()])).toEqual(['second', 'second']);
    expect(calls).toHaveLength(2);
  });

  it('replaces a rejected token once for all images, but not one it just got', async () => {
    const { calls, hackmd } = createTestHackmd([issued('first', start + minutes(10)), issued('second', start + minutes(20))]);
    await hackmd.getImageToken();
    expect(await hackmd.getImageToken('first')).toBe('first');

    vi.setSystemTime(start + minutes(1));
    expect(await Promise.all([hackmd.getImageToken('first'), hackmd.getImageToken('first')])).toEqual(['second', 'second']);
    expect(await hackmd.getImageToken('first')).toBe('second');
    expect(calls).toHaveLength(2);
  });

  it('waits before asking again after a failure or a token that is already over', async () => {
    const { calls, hackmd } = createTestHackmd([textResponse('', { status: 403 }), issued('over', start), issued('good', start + minutes(10))]);
    await expect(hackmd.getImageToken()).rejects.toThrow('permission');
    await expect(hackmd.getImageToken()).rejects.toThrow('permission');
    expect(calls).toHaveLength(1);

    vi.setSystemTime(start + minutes(1));
    expect([await hackmd.getImageToken(), await hackmd.getImageToken()]).toEqual(['over', 'over']);
    vi.setSystemTime(start + minutes(2));
    expect(await hackmd.getImageToken()).toBe('good');
  });

  it('asks again at once after the account changes', async () => {
    const { hackmd } = createTestHackmd([issued('one account', start + minutes(10)), issued('another', start + minutes(10))]);
    await hackmd.getImageToken();
    hackmd.clearCache();
    expect(await hackmd.getImageToken()).toBe('another');
  });

  it('rejects a response without a token', async () => {
    const { hackmd } = createTestHackmd([jsonResponse({})]);
    await expect(hackmd.getImageToken()).rejects.toThrow('did not return an image token');
  });
});
