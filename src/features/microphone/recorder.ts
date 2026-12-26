import { getHackDeskAPI } from '@/lib/electron-api';
import type { MicrophoneResult } from '@/lib/microphone';

import { captureMicrophone, type MicrophoneCapture } from './capture';

/** Records in this window when the main process asks, which alone can open the microphone to it. Returns what ends that. */
export function serveMicrophone() {
  const api = getHackDeskAPI()?.microphone;
  if (!api) return undefined;
  const captures = new Map<string, MicrophoneCapture>();

  const end = async (id: string, result: MicrophoneResult) => {
    const capture = captures.get(id);
    captures.delete(id);
    // What the microphone still holds goes ahead of the result.
    await capture?.stop();
    if (capture) await api.sendResult(result);
  };

  const stopListening = api.onRequest(({ id, action }) => {
    if (action === 'stop') {
      void end(id, { id, end: 'stopped' });
      return;
    }
    const capture = captureMicrophone(
      (samples) => { void api.sendSamples(id, samples); },
      () => { void end(id, { id, end: 'disconnected' }); },
    );
    captures.set(id, capture);
    capture.started.catch((error: Error) => { void end(id, { id, error: error.message }); });
  });
  return () => {
    stopListening();
    for (const id of captures.keys()) void end(id, { id, end: 'stopped' });
  };
}
