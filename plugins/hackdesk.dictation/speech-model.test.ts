import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSpeechModel } from './speech-model';

const content = 'a speech model';
const source = { file: 'model.gguf', url: 'https://example.com/model.gguf', bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') };
const folders: string[] = [];
const live = () => new AbortController().signal;

async function setup(fetch: (url: string, init: RequestInit) => Promise<Response>, options = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'hackdesk-model-'));
  folders.push(folder);
  const request = vi.fn(fetch);
  return { folder, request, model: createSpeechModel({ folder, fetch: request, source, ...options }) };
}

afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); });

describe('createSpeechModel', () => {
  it('downloads the model once, then deletes it', async () => {
    const { folder, model, request } = await setup(async () => new Response(content));
    expect(await model.getPath()).toBeNull();
    const progress = vi.fn();
    expect(await model.install(live(), progress)).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(1);
    expect(await readFile((await model.getPath())!, 'utf8')).toBe(content);
    expect(await model.install(live(), progress)).toBe(true);
    expect(request).toHaveBeenCalledOnce();
    await model.remove();
    expect(await readdir(folder)).toEqual([]);
  });

  it.each([[206, content.slice(4)], [200, content]])('goes on from a partial download (HTTP %i)', async (status, body) => {
    const { folder, model, request } = await setup(async () => new Response(body, { status }));
    await writeFile(join(folder, 'model.gguf.partial'), content.slice(0, 4));
    expect(await model.install(live(), vi.fn())).toBe(true);
    expect(request.mock.calls[0]![1].headers).toEqual({ range: 'bytes=4-' });
    expect(await readFile((await model.getPath())!, 'utf8')).toBe(content);
  });

  it('keeps what a cancelled download got', async () => {
    const abort = new AbortController();
    const { folder, model } = await setup(async (_url, { signal }) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(content.slice(0, 4)));
        signal!.addEventListener('abort', () => controller.error(signal!.reason));
      },
    })));
    expect(await model.install(abort.signal, () => abort.abort())).toBe(false);
    expect(await readFile(join(folder, 'model.gguf.partial'), 'utf8')).toBe(content.slice(0, 4));
    expect(await model.getPath()).toBeNull();
  });

  it('throws away a file that is not the model', async () => {
    const { folder, model } = await setup(async () => new Response('another model!'));
    await expect(model.install(live(), vi.fn())).rejects.toThrow('damaged');
    expect(await readdir(folder)).toEqual([]);
  });

  it('says what went wrong, and can be tried again', async () => {
    const { model, request } = await setup(async () => new Response(content));
    request.mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(new Response(content.slice(0, 4)));
    await expect(model.install(live(), vi.fn())).rejects.toThrow('HTTP 503');
    await expect(model.install(live(), vi.fn())).rejects.toThrow('ended early');
    request.mockResolvedValueOnce(new Response(content.slice(4), { status: 206 }));
    expect(await model.install(live(), vi.fn())).toBe(true);
  });

  it('gives up on a download that stalls', async () => {
    const { model } = await setup(async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason as Error));
    }), { stallMs: 20 });
    await expect(model.install(live(), vi.fn())).rejects.toThrow('Check your connection');
  });

  it('needs enough disk space', async () => {
    const { model, request } = await setup(async () => new Response(content), { source: { ...source, bytes: Number.MAX_SAFE_INTEGER } });
    await expect(model.install(live(), vi.fn())).rejects.toThrow('not enough free disk space');
    expect(request).not.toHaveBeenCalled();
  });
});
