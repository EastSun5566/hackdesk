/** What a window records: one channel of 32-bit floats at this rate. */
export const MICROPHONE_SAMPLE_RATE = 16_000;
/** The most a window sends at once. */
export const MAX_MICROPHONE_SAMPLES = 16_000;

/** The main process asks a window to start or stop recording. */
export type MicrophoneRequest = { id: string; action: 'start' | 'stop' };

/** How a recording ended: as asked, or because the microphone was unplugged. */
export type MicrophoneEnd = 'stopped' | 'disconnected';

/** What a window says once it has let go of the microphone. An error is for the user to read. */
export type MicrophoneResult = { id: string; end: MicrophoneEnd } | { id: string; error: string };

export type MicrophoneOptions = {
  /** Lets go of the microphone at once. What it still holds is lost. */
  signal: AbortSignal;
  /** Gets the sound at `MICROPHONE_SAMPLE_RATE`, up to a second at a time. */
  onSamples: (samples: Float32Array) => void;
};

export type MicrophoneRecording = {
  /** Passes on the last sound, then ends. */
  stop: () => void;
  /** Resolves when the microphone is let go of, after the last sound. Rejects with what to tell the user when it can't record. */
  ended: Promise<MicrophoneEnd>;
};
