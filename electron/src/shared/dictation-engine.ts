import type { DictationEvent } from '../../../src/lib/dictation';

export type ToDictationEngine =
  /** Loads the native library, to find out whether it can run on this computer. */
  | { type: 'check' }
  | { type: 'start'; session: number; modelPath: string; locale: string }
  | { type: 'audio'; session: number; samples: Float32Array }
  /** Recognizes what is left, then answers `done`. */
  | { type: 'stop'; session: number }
  | { type: 'cancel'; session: number };

export type FromDictationEngine =
  | { type: 'checked'; error: string | null }
  | { type: 'event'; session: number; event: DictationEvent }
  | { type: 'done'; session: number; text: string }
  | { type: 'failed'; session: number; message: string };
