import { afterEach, expect, it, vi } from 'vitest';

import type { MicrophoneRequest } from '@/lib/microphone';

import { captureMicrophone } from './capture';
import { serveMicrophone } from './recorder';

vi.mock('./capture', () => ({ captureMicrophone: vi.fn() }));

afterEach(() => { vi.unstubAllGlobals(); vi.mocked(captureMicrophone).mockReset(); });

/** This window, with a microphone that hears one last sound as it stops. */
function setup({ started = Promise.resolve() }: { started?: Promise<void> } = {}) {
  let ask!: (request: MicrophoneRequest) => void;
  const sent: unknown[] = [];
  vi.stubGlobal('hackdeskAPI', {
    microphone: {
      onRequest: (listener: typeof ask) => { ask = listener; return () => undefined; },
      sendSamples: async (id: string, samples: Float32Array) => { sent.push([id, samples.length]); },
      sendResult: async (result: unknown) => { sent.push(result); },
    },
  });
  const stop = vi.fn(async () => { vi.mocked(captureMicrophone).mock.lastCall![0](new Float32Array(3)); });
  vi.mocked(captureMicrophone).mockReturnValue({ started, stop });
  const end = serveMicrophone()!;
  return { end, ask, sent, stop, disconnect: () => vi.mocked(captureMicrophone).mock.lastCall![1]() };
}

it('passes on what it hears, and says that it stopped after the last sound', async () => {
  const { ask, sent, stop } = setup();
  ask({ id: 'a', action: 'start' });
  vi.mocked(captureMicrophone).mock.lastCall![0](new Float32Array(1_600));
  expect(sent).toEqual([['a', 1_600]]);
  ask({ id: 'a', action: 'stop' });
  ask({ id: 'a', action: 'stop' });
  await vi.waitFor(() => expect(sent).toEqual([['a', 1_600], ['a', 3], { id: 'a', end: 'stopped' }]));
  expect(stop).toHaveBeenCalledOnce();
});

it('ends by itself when the microphone is disconnected', async () => {
  const { ask, sent, disconnect } = setup();
  ask({ id: 'a', action: 'start' });
  disconnect();
  await vi.waitFor(() => expect(sent).toEqual([['a', 3], { id: 'a', end: 'disconnected' }]));
});

it('says why it cannot record', async () => {
  const { ask, sent } = setup({ started: Promise.reject(new Error('No microphone was found.')) });
  ask({ id: 'a', action: 'start' });
  await vi.waitFor(() => expect(sent.at(-1)).toEqual({ id: 'a', error: 'No microphone was found.' }));
});

it('lets go of the microphone when the window stops serving', async () => {
  const { ask, sent, end } = setup();
  ask({ id: 'a', action: 'start' });
  end();
  await vi.waitFor(() => expect(sent.at(-1)).toEqual({ id: 'a', end: 'stopped' }));
});
