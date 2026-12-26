import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

import type { MicrophoneRequest } from '../../../src/lib/microphone';
import { isRecording, receiveMicrophoneResult, receiveMicrophoneSamples, recordMicrophone } from './microphone';

class FakeWindow extends EventEmitter {
  isDestroyed = () => false;
  send = vi.fn((_channel: string, _request: MicrophoneRequest) => undefined);
  requests = () => this.send.mock.calls.map(([, request]) => request);
}

function setup() {
  const fake = new FakeWindow();
  const window = fake as unknown as Electron.WebContents;
  const start = (signal = new AbortController().signal) => {
    const onSamples = vi.fn();
    const recording = recordMicrophone(window, { signal, onSamples });
    recording.ended.catch(() => undefined);
    return { ...recording, onSamples, id: fake.requests().at(-1)!.id };
  };
  return { fake, window, start };
}

const samples = new Float32Array(1_600);

it('records in a window until told to stop, and takes the last sound after that', async () => {
  const { fake, window, start } = setup();
  const { id, onSamples, stop, ended } = start();
  expect(fake.requests()).toEqual([{ id, action: 'start' }]);
  receiveMicrophoneSamples(window, id, samples);
  stop();
  expect(fake.requests().at(-1)).toEqual({ id, action: 'stop' });
  expect(isRecording(window)).toBe(true);
  receiveMicrophoneSamples(window, id, samples);
  expect(onSamples).toHaveBeenCalledTimes(2);
  receiveMicrophoneResult(window, { id, end: 'stopped' });
  await expect(ended).resolves.toBe('stopped');
  expect(isRecording(window)).toBe(false);

  stop();
  receiveMicrophoneSamples(window, id, samples);
  expect(fake.requests()).toHaveLength(2);
  expect(onSamples).toHaveBeenCalledTimes(2);
});

it('says why a window could not record, and that the microphone was disconnected', async () => {
  const { window, start } = setup();
  const failed = start();
  receiveMicrophoneResult(window, { id: failed.id, error: 'No microphone was found.' });
  await expect(failed.ended).rejects.toThrow('No microphone was found.');
  expect(isRecording(window)).toBe(false);
  const unplugged = start();
  receiveMicrophoneResult(window, { id: unplugged.id, end: 'disconnected' });
  await expect(unplugged.ended).resolves.toBe('disconnected');
});

it('lets go of the microphone at once when cancelled', async () => {
  const { fake, window, start } = setup();
  const cancel = new AbortController();
  const { id, ended } = start(cancel.signal);
  cancel.abort();
  expect(fake.requests().at(-1)).toEqual({ id, action: 'stop' });
  // Without waiting for the window.
  await expect(ended).resolves.toBe('stopped');
  expect(isRecording(window)).toBe(false);
  const { length } = fake.requests();
  await expect(recordMicrophone(window, { signal: cancel.signal, onSamples: vi.fn() }).ended).resolves.toBe('stopped');
  expect(fake.requests()).toHaveLength(length);
});

it('takes sound and results only from the window that records', async () => {
  const { window, start } = setup();
  const other = setup().window;
  const { id, onSamples } = start();
  expect(isRecording(other)).toBe(false);
  expect(isRecording(null)).toBe(false);
  receiveMicrophoneSamples(other, id, samples);
  receiveMicrophoneResult(other, { id, end: 'stopped' });
  await Promise.resolve();
  expect(onSamples).not.toHaveBeenCalled();
  expect(isRecording(window)).toBe(true);
});

it('keeps the microphone open to a window for a second recording when the first ends', async () => {
  const { window, start } = setup();
  const [first, second] = [start(), start()];
  receiveMicrophoneResult(window, { id: first.id, end: 'stopped' });
  await first.ended;
  expect(isRecording(window)).toBe(true);
  receiveMicrophoneResult(window, { id: second.id, end: 'stopped' });
  await second.ended;
  expect(isRecording(window)).toBe(false);
});

it.each(['destroyed', 'render-process-gone'])('ends when the window is gone: %s', async (event) => {
  const { fake, window, start } = setup();
  const { ended } = start();
  fake.emit(event);
  await expect(ended).rejects.toThrow('The window that was recording was closed.');
  expect(isRecording(window)).toBe(false);
});
