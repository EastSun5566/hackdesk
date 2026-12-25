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
  await expect(captureMicrophone(vi.fn()).started).rejects.toThrow(message);
});

it('lets go of a microphone that it gets after it was stopped', async () => {
  const stop = vi.fn();
  let allow!: (stream: MediaStream) => void;
  stubMicrophone(() => new Promise((resolve) => { allow = resolve; }));
  const capture = captureMicrophone(vi.fn());
  await capture.stop();
  allow({ getTracks: () => [{ stop }] } as unknown as MediaStream);
  await capture.started;
  expect(stop).toHaveBeenCalledOnce();
});
