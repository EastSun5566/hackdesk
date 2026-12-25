import { afterEach, describe, expect, it, vi } from 'vitest';

import { createHackmd } from './hackmd';
import { createFetchMock, jsonResponse, noteRef, textResponse } from './hackmd.test-utils';
import { createHackmdRequest, getHackmdErrorMessage, type HackmdRequestSettings } from './request';

describe('bounded HackMD requests', () => {
  afterEach(() => vi.useRealTimers());
  const image = { fileName: 'image.png', mimeType: 'image/png', bytes: new ArrayBuffer(4) };
  const user = () => jsonResponse({ id: 'user', name: 'Fixture', teams: [] });
  const hackmdFor = (fetcher: typeof fetch, options: Partial<HackmdRequestSettings> = {}) => createHackmd({
    fetcher, readToken: async () => 'fixture-token', ...options,
  });

  it.each(['seconds', 'HTTP-date'])('honors Retry-After as %s before retrying a rate-limited GET', async format => {
    const hint = format === 'seconds' ? '1' : new Date(Date.now() + 2000).toUTCString();
    const earliest = format === 'seconds' ? Date.now() + 1000 : Date.parse(hint);
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('busy', { status: 429, headers: { 'Retry-After': hint } }))
      .mockImplementationOnce(async () => {
        expect(Date.now()).toBeGreaterThanOrEqual(earliest);
        return user();
      });
    await expect(hackmdFor(fetcher).account.getCurrentUser()).resolves.toMatchObject({ source: 'remote', data: { id: 'user' } });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not shorten Retry-After to retry ahead of a server hint outside the budget', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('busy', { status: 429, headers: { 'Retry-After': '60' } }));
    await expect(hackmdFor(fetcher).notes.listNotes(null)).resolves.toMatchObject({ source: 'error', error: expect.stringContaining('rate limiting') });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('backs off and stops after three server failures, retaining cached data', async () => {
    const calls: number[] = [];
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(user()).mockImplementation(async () => {
      calls.push(Date.now());
      return new Response('busy', { status: 503 });
    });
    const hackmd = hackmdFor(fetcher);
    await hackmd.account.getCurrentUser();
    expect(await hackmd.account.getCurrentUser()).toMatchObject({ source: 'error', data: { id: 'user' }, error: expect.stringContaining('having trouble') });
    expect(calls).toHaveLength(3);
    expect(calls[1] - calls[0]).toBeGreaterThanOrEqual(200);
    expect(calls[2] - calls[1]).toBeGreaterThanOrEqual(900);
  });

  it('retries a transient network failure', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(user());
    await expect(hackmdFor(fetcher).account.getCurrentUser()).resolves.toMatchObject({ source: 'remote' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 404])('does not retry a permanent %i read failure', async status => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status }));
    expect(await hackmdFor(fetcher).notes.read(noteRef('note'))).toMatchObject({ source: 'error' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('cancels a backoff immediately without returning offline cached data', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(user()).mockResolvedValueOnce(
      new Response('busy', { status: 429, headers: { 'Retry-After': '10' } }),
    );
    const hackmd = hackmdFor(fetcher);
    await hackmd.account.getCurrentUser();
    const controller = new AbortController();
    const pending = expect(hackmd.account.getCurrentUser(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    controller.abort();
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('bounds the whole read, including a stalled fetch', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
    }));
    const pending = hackmdFor(fetcher, { timeoutMs: 1000, readBudgetMs: 50 }).account.getCurrentUser();
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toMatchObject({ source: 'error', error: expect.stringContaining('too long') });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets an upload outlive the ordinary request timeout and sends its bytes only once', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>(async () => new Promise(resolve => {
      setTimeout(() => resolve(jsonResponse({ data: { link: 'https://assets.test/image.png' } })), 50);
    }));
    const pending = hackmdFor(fetcher, { timeoutMs: 10, uploadTimeoutMs: 100 }).notes.addImage(noteRef('note'), image);
    await vi.advanceTimersByTimeAsync(20);
    expect(fetcher.mock.calls[0][1]!.signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(30);
    await expect(pending).resolves.toEqual({ link: 'https://assets.test/image.png' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('does not resend a timed-out upload and reports its uncertain server outcome', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
    }));
    const pending = expect(hackmdFor(fetcher, { uploadTimeoutMs: 50 }).notes.addImage(noteRef('note'), image)).rejects.toThrow('It may have reached HackMD');
    await vi.advanceTimersByTimeAsync(50);
    await pending;
    expect(fetcher).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels an in-flight upload without retrying it', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
    }));
    const pending = expect(hackmdFor(fetcher).notes.addImage(noteRef('note'), image, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    controller.abort();
    await pending;
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('never retries POST, PATCH, PUT or DELETE failures', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response('busy', { status: 503 }));
    const hackmd = hackmdFor(fetcher);
    for (const write of [() => hackmd.notes.create(null, {}), () => hackmd.notes.update(noteRef('note'), {}), () => hackmd.notes.writeFolderOrder(null, {}), () => hackmd.notes.remove(noteRef('note'))]) {
      await expect(write()).rejects.toThrow('having trouble');
    }
    expect(fetcher.mock.calls.map(([, init]) => init!.method)).toEqual(['POST', 'PATCH', 'PUT', 'DELETE']);
  });

  it('explains HackMD error bodies without hiding auth and server failures', () => {
    expect(getHackmdErrorMessage(429, 'Too Many Requests', {
      error: { code: 'quota_exceeded', message: 'Free plan note limit reached.', upgradeUrl: 'https://hackmd.io/pricing', helpUrl: 'https://hackmd.io/help' },
    })).toBe('Your HackMD workspace has reached its quota. Free plan note limit reached.');
    expect(getHackmdErrorMessage(429, 'Too Many Requests')).toContain('rate limiting');
    expect(getHackmdErrorMessage(429, 'Too Many Requests', { error: 'Too many requests' })).toContain('rate limiting');
    expect(getHackmdErrorMessage(422, 'Unprocessable Entity', {
      message: 'Validation Failed',
      details: { title: { message: 'Title is too long', value: 'x' }, permalink: { message: 'Invalid permalink' } },
    })).toBe('HackMD rejected the request: title: Title is too long; permalink: Invalid permalink');
    expect(getHackmdErrorMessage(409, 'Conflict', { error: 'Permalink is already taken' }))
      .toBe('HackMD rejected the request: Permalink is already taken');
    expect(getHackmdErrorMessage(400, 'Bad Request', { error_code: 'invalid_base', message: 'Unknown version' }))
      .toBe('HackMD rejected the request: Unknown version');
    expect(getHackmdErrorMessage(413, 'Payload Too Large')).toBe('The file is too large for HackMD.');
    expect(getHackmdErrorMessage(400, 'Bad Request', { error: 'x'.repeat(400) })).toHaveLength('HackMD rejected the request: '.length + 301);
    expect(getHackmdErrorMessage(401, 'Unauthorized', { error: 'token abc' })).toBe('Your HackMD API token is invalid or expired.');
    expect(getHackmdErrorMessage(500, 'Internal Server Error', { error: 'stack trace' })).toContain('having trouble');
  });
});

describe('HackMD request', () => {
  const createRequest = (responses: Response[]) => {
    const mock = createFetchMock(responses);
    const readToken = vi.fn(async () => 'fixture-token');
    return { ...mock, readToken, request: createHackmdRequest({ baseUrl: 'https://api.test/v1', fetcher: mock.fetcher, readToken }) };
  };

  it('adds the token, and gives what HackMD answered', async () => {
    const { calls, request } = createRequest([
      jsonResponse([1], { headers: { ETag: '"1"' } }),
      textResponse('', { status: 204 }),
      jsonResponse({ error: 'Taken' }, { status: 409 }),
    ]);

    await expect(request('/notes?limit=1')).resolves.toEqual({ status: 200, etag: '"1"', data: [1] });
    await expect(request('/notes/n1', { method: 'PUT', body: { a: 1 } })).resolves.toEqual({ status: 204, etag: null, data: undefined });
    await expect(request('/notes', { method: 'POST' })).rejects.toMatchObject({ status: 409, body: { error: 'Taken' }, message: 'HackMD rejected the request: Taken' });
    expect(calls.map(({ url }) => url)).toEqual(['https://api.test/v1/notes?limit=1', 'https://api.test/v1/notes/n1', 'https://api.test/v1/notes']);
    expect(calls.map(({ init }) => init.headers)).toEqual([
      { Authorization: 'Bearer fixture-token' },
      { Authorization: 'Bearer fixture-token', 'Content-Type': 'application/json' },
      { Authorization: 'Bearer fixture-token' },
    ]);
    expect(calls[1].init.body).toBe('{"a":1}');
  });

  it.each([
    '', 'notes', '@evil.test/notes', '.evil.test/notes', 'https://evil.test/notes', '/../v2/notes', '/notes/../../v2', '/notes/%2e%2E/x', '/./notes', '/..\\v2', '/notes\n',
  ])('takes the token nowhere but the HackMD API: %j', async (path) => {
    const { fetcher, readToken, request } = createRequest([]);

    await expect(request(path)).rejects.toThrow('This is not a path on the HackMD API.');
    expect(readToken).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
