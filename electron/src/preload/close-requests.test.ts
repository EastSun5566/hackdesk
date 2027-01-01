import type { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

import { ELECTRON_CHANNELS } from '../shared/channels';
import { onCloseRequest } from './close-requests';

const ipc = vi.hoisted(() => ({ invoke: vi.fn(async () => undefined), renderer: null as unknown as EventEmitter }));
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  ipc.renderer = Object.assign(new Emitter(), { invoke: ipc.invoke });
  return { ipcRenderer: ipc.renderer };
});
const askToClose = () => ipc.renderer.emit(ELECTRON_CHANNELS.appCloseRequested, {}, { source: 'app-quit' });

it('lets the window close until the workbench listens, which then answers itself', () => {
  askToClose();
  expect(ipc.invoke.mock.calls).toEqual([[ELECTRON_CHANNELS.appConfirmClose]]);

  const answer = vi.fn();
  const stop = onCloseRequest(answer);
  askToClose();
  expect(answer.mock.calls).toEqual([[{ source: 'app-quit' }]]);

  // The workbench is gone, perhaps with unsaved text: HackDesk asks the user after a while.
  stop();
  askToClose();
  expect(answer).toHaveBeenCalledOnce();
  expect(ipc.invoke).toHaveBeenCalledOnce();
});
