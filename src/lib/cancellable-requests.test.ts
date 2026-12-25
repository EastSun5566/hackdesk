import { describe, expect, it, vi } from 'vitest';
import type { HackDeskElectronAPI, RequestOptions } from './electron-api';
import { callCancellable, runCancellable } from './cancellable-requests';

describe('renderer request cancellation', () => {
  it('sends only a request ID across the bridge and restores IPC cancellation errors', async () => {
    const controller = new AbortController();
    let reject!: (error: Error) => void;
    let metadata!: RequestOptions;
    const read = vi.fn((options?: RequestOptions) => {
      metadata = options!;
      return new Promise<string>((_resolve, fail) => { reject = fail; });
    });
    const cancelRequest = vi.fn(async () => { reject(new Error('IPC serialized cancellation')); });
    const api = { providers: { cancelRequest } } as unknown as HackDeskElectronAPI;
    const pending = expect(runCancellable(api, controller.signal, read)).rejects.toMatchObject({ name: 'AbortError' });
    expect(Object.keys(metadata)).toEqual(['requestId']);
    expect(metadata.requestId).toMatch(/^[a-f\d-]{36}$/);
    controller.abort();
    await pending;
    expect(cancelRequest).toHaveBeenCalledExactlyOnceWith(metadata.requestId);
  });

  it('does not invoke an already cancelled request or leave a settled abort listener', async () => {
    const controller = new AbortController();
    const cancelRequest = vi.fn(async () => undefined);
    const api = { providers: { cancelRequest } } as unknown as HackDeskElectronAPI;
    const read = vi.fn(async (_options?: RequestOptions) => 'done');
    expect(await runCancellable(api, controller.signal, read)).toBe('done');
    controller.abort();
    expect(cancelRequest).not.toHaveBeenCalled();
    await expect(runCancellable(api, controller.signal, read)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).toHaveBeenCalledOnce();
  });

  it('gives a provider call an id only when something can cancel it', async () => {
    const providers = { call: vi.fn(async () => 'plain'), callWithId: vi.fn(async () => 'with id'), cancelRequest: vi.fn(async () => undefined) };
    const api = { providers } as unknown as HackDeskElectronAPI;
    expect(await callCancellable(api, new AbortController().signal, 'hackmd', 'listTrash', null)).toBe('with id');
    expect(providers.callWithId).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^[a-f\d-]{36}$/), 'hackmd', 'listTrash', null);
    expect(await callCancellable(api, undefined, 'hackmd', 'listTrash', 'team')).toBe('plain');
    expect(providers.call).toHaveBeenCalledExactlyOnceWith('hackmd', 'listTrash', 'team');
  });
});
