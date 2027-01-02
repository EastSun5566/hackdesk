import type { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';

import { ELECTRON_CHANNELS } from '../shared/channels';

const ipc = vi.hoisted(() => ({ invoke: vi.fn<(channel: string) => Promise<unknown>>(), renderer: null as unknown as EventEmitter }));
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  ipc.renderer = Object.assign(new Emitter(), { invoke: ipc.invoke });
  return { ipcRenderer: ipc.renderer };
});
const askToClose = () => ipc.renderer.emit(ELECTRON_CHANNELS.appCloseRequested, {}, { source: 'app-quit' });
const { unsavedNotesFlush, appConfirmClose, appRepeatCloseRequest } = ELECTRON_CHANNELS;
const settle = () => new Promise((resolve) => { setTimeout(resolve); });
const sent = () => ipc.invoke.mock.calls.map(([channel]) => channel);

/** A page that loads. `flush` is what comes of writing the unsaved text to disk. */
async function loadPage(flush: () => Promise<boolean> = async () => true) {
  vi.resetModules();
  ipc.invoke.mockReset().mockImplementation(async (channel) => (channel === unsavedNotesFlush ? flush() : undefined));
  return (await import('./close-requests')).onCloseRequest;
}

beforeEach(() => { ipc.renderer?.removeAllListeners(); });

it('lets the window close while the workbench is not there, once all unsaved text is on disk', async () => {
  let finish!: (isKept: boolean) => void;
  await loadPage(() => new Promise((resolve) => { finish = resolve; }));
  askToClose();
  await settle();
  expect(sent()).toEqual([unsavedNotesFlush]);
  finish(true);
  await settle();
  expect(sent()).toEqual([unsavedNotesFlush, appConfirmClose]);
});

it.each([
  ['is not on disk', async () => false],
  ['may not be on disk', async () => { throw new Error('No answer'); }],
])('has the workbench asked again when unsaved text %s', async (_what, flush) => {
  const onCloseRequest = await loadPage(flush);
  askToClose();
  await settle();
  expect(sent()).toEqual([unsavedNotesFlush]);

  const answer = vi.fn();
  // The workbench subscribes again each time its tabs change.
  onCloseRequest(answer)();
  onCloseRequest(answer);
  await settle();
  expect(sent()).toEqual([unsavedNotesFlush, appRepeatCloseRequest]);
  expect(answer).not.toHaveBeenCalled();
});

it('leaves the answer to the workbench once that listens', async () => {
  const onCloseRequest = await loadPage();
  const answer = vi.fn();
  const stop = onCloseRequest(answer);
  askToClose();
  expect(answer.mock.calls).toEqual([[{ source: 'app-quit' }]]);

  // The workbench is gone, perhaps with unsaved text: HackDesk asks the user after a while.
  stop();
  askToClose();
  await settle();
  expect(answer).toHaveBeenCalledOnce();
  expect(ipc.invoke).not.toHaveBeenCalled();
});
