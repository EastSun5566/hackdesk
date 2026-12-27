/** What Settings › Dictation and the editor need to know before recording. */
export type DictationStatus = {
  available: boolean;
  /** Why dictation cannot run here, when it cannot. */
  message: string | null;
  /** BCP 47 tags, such as zh-TW and en-US. */
  locales: string[];
  installed: string[];
  /** The best match for the system's preferred languages. */
  suggested: string | null;
  /** The one model for every language, where HackDesk brings its own recognizer (Windows and Linux). */
  model?: { bytes: number; installed: boolean };
};

/** Reported while a recording runs. */
export type DictationEvent =
  | { type: 'ready' }
  | { type: 'level'; value: number }
  /** The words still being decided, after everything final so far; replaces the previous one. */
  | { type: 'volatile'; text: string }
  /** Settled text, appended to what came before. */
  | { type: 'final'; text: string }
  /** The microphone was unplugged, so the recording ends with what was heard. */
  | { type: 'disconnected' };

/** What turns speech into text. One recording runs at a time; starting another cancels the first. */
export type DictationService = {
  status: () => Promise<DictationStatus>;
  /** Resolves true once installed, or false when cancelled. */
  install: (locale: string, signal: AbortSignal, onProgress: (fraction: number) => void) => Promise<boolean>;
  /** Deletes the model that `install` downloaded. Not on macOS, which keeps its own. */
  removeModel?: () => Promise<void>;
  /** Records until `stop` and resolves with the transcript, or with null when cancelled. */
  start: (id: string, locale: string | null, signal: AbortSignal, onEvent: (event: DictationEvent) => void) => Promise<string | null>;
  /** Ends this recording. What was heard is recognized, and `start` resolves. */
  stop: (id: string) => void;
  dispose: () => void;
};
