import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';

import type { MicrophoneEnd, MicrophoneRequest, MicrophoneResult } from '../../../src/lib/microphone';
import { ELECTRON_CHANNELS } from '../shared/channels';
import { createHackmdRequests } from './hackmd-requests';

export type MicrophoneOptions = {
  /** Lets go of the microphone at once. What it still holds is lost. */
  signal: AbortSignal;
  onSamples: (samples: Float32Array) => void;
};

export type MicrophoneRecording = {
  /** Passes on the last sound, then ends. */
  stop: () => void;
  /** Resolves when the microphone is let go of, after the last sound. Rejects with what to tell the user when it can't record. */
  ended: Promise<MicrophoneEnd>;
};

type Recording = {
  window: WebContents;
  onSamples: (samples: Float32Array) => void;
  settle: (result: MicrophoneResult) => void;
};

const recordings = new Map<string, Recording>();
const requests = createHackmdRequests('microphone');

/** Whether a window is recording, and so may use the microphone. */
export function isRecording(window: WebContents | null) {
  return [...recordings.values()].some(recording => recording.window === window);
}

/** Records the default microphone in a window, at `MICROPHONE_SAMPLE_RATE`. */
export function recordMicrophone(window: WebContents, { signal, onSamples }: MicrophoneOptions): MicrophoneRecording {
  const id = randomUUID();
  const tell = (action: MicrophoneRequest['action']) => {
    if (!window.isDestroyed()) window.send(ELECTRON_CHANNELS.microphoneRequest, { id, action } satisfies MicrophoneRequest);
  };
  const over = new AbortController();
  const ended = requests.run(window, id, windowGone => new Promise<MicrophoneEnd>((resolve, reject) => {
    if (signal.aborted) {
      resolve('stopped');
      return;
    }
    signal.addEventListener('abort', () => {
      tell('stop');
      resolve('stopped');
    }, { signal: over.signal });
    windowGone.addEventListener('abort', () => reject(new Error('The window that was recording was closed.')), { signal: over.signal });
    recordings.set(id, {
      window,
      onSamples,
      settle: result => ('error' in result ? reject(new Error(result.error)) : resolve(result.end)),
    });
    tell('start');
  })).finally(() => {
    recordings.delete(id);
    over.abort();
  });
  return { stop: () => { if (recordings.has(id)) tell('stop'); }, ended };
}

/** Only the window that records says what it hears, and when it ended. */
const recordingOf = (window: WebContents, id: string) => {
  const recording = recordings.get(id);
  return recording?.window === window ? recording : undefined;
};

export function receiveMicrophoneSamples(window: WebContents, id: string, samples: Float32Array) {
  recordingOf(window, id)?.onSamples(samples);
}

export function receiveMicrophoneResult(window: WebContents, result: MicrophoneResult) {
  recordingOf(window, result.id)?.settle(result);
}
