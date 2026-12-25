import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

import { ELECTRON_CHANNELS } from '../shared/channels';
import { runInBackground } from './run-in-background';

const ipc = vi.hoisted(() => ({ invoke: vi.fn(), renderer: null as unknown as EventEmitter }));
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  ipc.renderer = Object.assign(new Emitter(), { invoke: ipc.invoke });
  return { ipcRenderer: ipc.renderer };
});
const report = (requestId: string, value: unknown) => ipc.renderer.emit(ELECTRON_CHANNELS.pluginsRunProgress, {}, requestId, value);

it('gives every report of a command, also one its answer overtakes', async () => {
  ipc.invoke.mockResolvedValueOnce('done');
  const onProgress = vi.fn();
  const settled = vi.fn();
  const running = runInBackground('acme.a.run', 1, { requestId: 'mine', onProgress }).then(settled);
  expect(ipc.invoke).toHaveBeenLastCalledWith(ELECTRON_CHANNELS.pluginsRunInBackground, 'acme.a.run', 1, { requestId: 'mine' });
  report('mine', { value: 'Hel' });
  report('other', { value: 'x' });
  report('other', null);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(settled).not.toHaveBeenCalled();
  report('mine', { value: 'lo' });
  report('mine', null);
  await running;
  expect(settled).toHaveBeenCalledExactlyOnceWith('done');
  expect(onProgress.mock.calls).toEqual([['Hel'], ['lo']]);
  expect(ipc.renderer.listenerCount(ELECTRON_CHANNELS.pluginsRunProgress)).toBe(0);
});

it('fails at once with a command that fails, which may never have started', async () => {
  ipc.invoke.mockRejectedValueOnce(new Error('Too many'));
  await expect(runInBackground('acme.a.run', 1, { requestId: 'mine' })).rejects.toThrow('Too many');
  expect(ipc.renderer.listenerCount(ELECTRON_CHANNELS.pluginsRunProgress)).toBe(0);
});

it('only waits for the answer of a command nobody follows', async () => {
  ipc.invoke.mockResolvedValueOnce('done');
  await expect(runInBackground('acme.a.run', 1)).resolves.toBe('done');
  expect(ipc.invoke).toHaveBeenLastCalledWith(ELECTRON_CHANNELS.pluginsRunInBackground, 'acme.a.run', 1);
});
