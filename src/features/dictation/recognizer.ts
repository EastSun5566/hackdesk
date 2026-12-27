import type { DictationEvent, DictationStatus } from '../../../plugins/hackdesk.dictation/dictation';
import type { CommandRunOptions } from '@/core/plugin-api';
import { getHackDeskAPI } from '@/lib/electron-api';
import { runInBackground } from '@/pages/electron-home/run-in-background';

/** Cancelled before the plugin began, a command fails. Afterwards the plugin says how it ended. */
const orWhenCancelled = <T>(signal: AbortSignal, running: Promise<T>, cancelled: T) => running.catch((error: unknown) => {
  if (signal.aborted) return cancelled;
  throw error;
});

const run = <T>(name: string, args?: unknown, options?: CommandRunOptions) => (
  runInBackground(`hackdesk.dictation.${name}`, args, options) as Promise<T>
);

/** The `main.ts` of `hackdesk.dictation`, for the editor and Settings until they are in that plugin too. */
const recognizer = {
  status: () => run<DictationStatus>('status'),
  /** Resolves true once installed, or false when cancelled. */
  install: (locale: string, { signal, onProgress }: { signal: AbortSignal; onProgress: (fraction: number) => void }) => (
    orWhenCancelled(signal, run<boolean>('install', { locale }, { signal, onProgress: value => onProgress(value as number) }), false)
  ),
  /** Deletes the model that `install` downloaded, on Windows and Linux. */
  removeModel: () => run<void>('remove-model'),
  /** Records until `stop`, then resolves with the transcript; null when cancelled. */
  record: (input: { id: string; locale: string | null }, { signal, onEvent }: { signal: AbortSignal; onEvent: (event: DictationEvent) => void }) => (
    orWhenCancelled(signal, run<string | null>('record', input, { signal, onProgress: value => onEvent(value as DictationEvent) }), null)
  ),
  stop: (id: string) => run<void>('stop', { id }),
};

/** Null outside the desktop app. */
export const getRecognizer = () => (getHackDeskAPI()?.plugins?.runInBackground ? recognizer : null);
