import { afterEach, expect, it, vi } from 'vitest';

import { captureMicrophone } from './capture';

afterEach(() => { vi.unstubAllGlobals(); });

function stubMicrophone(getUserMedia: () => Promise<MediaStream>) {
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
}

it.each([
  ['NotFoundError', 'No microphone was found.'],
  ['NotAllowedError', 'does not have access to the microphone'],
  ['NotReadableError', 'Another app may be using it'],
  ['OtherError', 'The microphone could not be started.'],
])('says why it cannot record: %s', async (name, message) => {
  stubMicrophone(async () => { throw new DOMException('', name); });
  await expect(captureMicrophone(vi.fn(), vi.fn()).started).rejects.toThrow(message);
});

it('lets go of a microphone that it gets after it was stopped', async () => {
  const stop = vi.fn();
  let allow!: (stream: MediaStream) => void;
  stubMicrophone(() => new Promise((resolve) => { allow = resolve; }));
  const capture = captureMicrophone(vi.fn(), vi.fn());
  await capture.stop();
  allow({ getTracks: () => [{ stop }] } as unknown as MediaStream);
  await capture.started;
  expect(stop).toHaveBeenCalledOnce();
});

/** A microphone and an audio context, whose worklet loads when `loaded` is called. */
function stubAudio() {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  stubMicrophone(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) as unknown as MediaStream);
  let loaded!: () => void;
  const close = vi.fn(async () => {
    // As Chromium does.
    if (close.mock.calls.length > 1) throw new DOMException('Cannot close a closed AudioContext.', 'InvalidStateError');
  });
  const addModule = vi.fn(() => new Promise<void>((resolve) => { loaded = resolve; }));
  vi.stubGlobal('AudioContext', class {
    audioWorklet = { addModule };
    close = close;
    createMediaStreamSource = () => ({ connect: vi.fn() });
  });
  vi.stubGlobal('AudioWorkletNode', class {
    port = {
      onmessage: null as ((event: { data: null }) => void) | null,
      postMessage: () => this.port.onmessage?.({ data: null }),
    };
  });
  return { track, close, addModule, loaded: () => loaded() };
}

it('is no failure to stop while it starts', async () => {
  const { track, close, addModule, loaded } = stubAudio();
  const capture = captureMicrophone(vi.fn(), vi.fn());
  await vi.waitFor(() => expect(addModule).toHaveBeenCalled());
  const stopped = capture.stop();
  loaded();
  await expect(capture.started).resolves.toBeUndefined();
  await stopped;
  expect(track.stop).toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it('tells when the microphone is disconnected', async () => {
  const { track, addModule, loaded } = stubAudio();
  const disconnected = vi.fn();
  const capture = captureMicrophone(vi.fn(), disconnected);
  await vi.waitFor(() => expect(addModule).toHaveBeenCalled());
  loaded();
  await capture.started;
  expect(disconnected).not.toHaveBeenCalled();
  track.dispatchEvent(new Event('ended'));
  expect(disconnected).toHaveBeenCalledOnce();
  await capture.stop();
});
