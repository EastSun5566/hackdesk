import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { runInBackground } from './run-in-background';

const api = {
  runInBackground: vi.fn<(commandId: string, args: unknown, follow?: { requestId: string; onProgress?: (value: unknown) => void }) => Promise<unknown>>(async () => 'done'),
  cancelRun: vi.fn(async () => undefined),
};

beforeEach(() => { Object.assign(window, { hackdeskAPI: { plugins: api } }); });
afterEach(() => {
  delete (window as { hackdeskAPI?: unknown }).hackdeskAPI;
  vi.clearAllMocks();
});

it('runs a command nobody follows without an id', async () => {
  await expect(runInBackground('acme.a.run', { times: 2 })).resolves.toBe('done');
  expect(api.runInBackground).toHaveBeenCalledExactlyOnceWith('acme.a.run', { times: 2 }, undefined);
});

it('passes on what a command reports, and says what is wrong without the words of Electron', async () => {
  const onProgress = vi.fn();
  api.runInBackground.mockImplementationOnce(async (_commandId, _args, follow) => {
    follow!.onProgress!('Hel');
    throw new Error("Error invoking remote method 'plugins:run-in-background': Error: Sign in first.");
  });
  await expect(runInBackground('acme.a.run', undefined, { onProgress })).rejects.toThrow(/^Sign in first\.$/);
  expect(onProgress).toHaveBeenCalledExactlyOnceWith('Hel');
});

it('cancels the command it ran, and only while it runs', async () => {
  const done = Promise.withResolvers<unknown>();
  api.runInBackground.mockReturnValueOnce(done.promise);
  const controller = new AbortController();
  const running = runInBackground('acme.a.run', undefined, { signal: controller.signal });
  const { requestId } = api.runInBackground.mock.lastCall![2]!;
  controller.abort();
  expect(api.cancelRun).toHaveBeenCalledExactlyOnceWith(requestId);
  done.resolve(undefined);
  await running;

  const later = new AbortController();
  await runInBackground('acme.a.run', undefined, { signal: later.signal });
  later.abort();
  expect(api.cancelRun).toHaveBeenCalledOnce();

  api.runInBackground.mockClear();
  await expect(runInBackground('acme.a.run', undefined, { signal: later.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(api.runInBackground).not.toHaveBeenCalled();
});
