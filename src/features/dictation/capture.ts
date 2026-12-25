import { DICTATION_SAMPLE_RATE } from '@/lib/dictation';

// A file of its own: the page's security policy allows no scripts from data URLs.
import workletUrl from './capture-worklet.js?url&no-inline';

export type MicrophoneCapture = {
  /** Resolves when recording runs or was stopped before, and rejects with what to tell the user when it can't. */
  started: Promise<void>;
  /** Passes on the last sound and lets go of the microphone. */
  stop: () => Promise<void>;
};

/** How long to wait for the last sound before letting go without it. */
const FLUSH_MS = 500;

function describe(error: unknown) {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotFoundError': return 'No microphone was found.';
    case 'NotAllowedError': return 'HackDesk does not have access to the microphone. Check the privacy settings of your system.';
    case 'NotReadableError': return 'The microphone could not be used. Another app may be using it.';
    default: return 'The microphone could not be started.';
  }
}

/**
 * Records the default microphone as one channel at the rate the recognizer takes. `onDisconnected` tells that
 * the microphone went away.
 */
export function captureMicrophone(onSamples: (samples: Float32Array) => void, onDisconnected: () => void): MicrophoneCapture {
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let worklet: AudioWorkletNode | null = null;
  let stopping: Promise<void> | null = null;
  let closing: Promise<void> | undefined;

  const release = async () => {
    for (const track of stream?.getTracks() ?? []) track.stop();
    // Stopping while it starts gets here twice, and a context can be closed once.
    await (closing ??= context?.close());
  };

  const start = async () => {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    // Stopped while the system was asking the user.
    if (stopping) return release();
    // Not sent for a track that is stopped here.
    stream.getAudioTracks()[0]?.addEventListener('ended', onDisconnected);
    context = new AudioContext({ sampleRate: DICTATION_SAMPLE_RATE });
    await context.audioWorklet.addModule(workletUrl);
    if (stopping) return release();
    worklet = new AudioWorkletNode(context, 'dictation-capture', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    worklet.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => { if (data) onSamples(data); };
    context.createMediaStreamSource(stream).connect(worklet);
  };

  const flush = async (node: AudioWorkletNode) => {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, FLUSH_MS);
      node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
        if (data) {
          onSamples(data);
          return;
        }
        clearTimeout(timer);
        resolve();
      };
      node.port.postMessage('flush');
    });
  };

  return {
    started: start().catch(async (error: unknown) => {
      await release();
      // Whoever stopped it doesn't need to know what was left half done.
      if (stopping) return;
      throw new Error(describe(error), { cause: error });
    }),
    stop: () => (stopping ??= (async () => {
      if (worklet) await flush(worklet);
      await release();
    })()),
  };
}
