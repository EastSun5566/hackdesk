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
