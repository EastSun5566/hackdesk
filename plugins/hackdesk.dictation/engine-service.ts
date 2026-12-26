import { dirname, join } from 'node:path';

import { MICROPHONE_SAMPLE_RATE, type MicrophoneRecording, type PluginProcess, type ProposedMainApi } from '@hackdesk/plugin/main/proposed';

import type { DictationEvent, DictationService, DictationStatus } from './dictation';
import type { FromDictationEngine, ToDictationEngine } from './engine/messages';
import type { SpeechModel } from './speech-model';

/** The languages Qwen3-ASR recognizes, with Chinese by the characters it is written in. */
const LOCALES = [
  'zh-TW', 'zh-HK', 'zh-CN', 'yue', 'en', 'ja', 'ko', 'ar', 'cs', 'da', 'de', 'el', 'es', 'fa', 'fi', 'fil', 'fr', 'hi', 'hu', 'id',
  'it', 'mk', 'ms', 'nl', 'pl', 'pt', 'ro', 'ru', 'sv', 'th', 'tr', 'vi',
];
const MAX_SAMPLES = MICROPHONE_SAMPLE_RATE * 60 * 5;
/** The model takes about 1 GB of memory, so it goes when it hasn't been used for this long. */
const IDLE_MS = 60_000;
const CHECK_TIMEOUT_MS = 15_000;

type EngineProcess = PluginProcess<ToDictationEngine, FromDictationEngine>;

/** The closest language the recognizer has: zh-Hant-TW is zh-TW, and en-US is en. */
export function matchDictationLocale(tag: string) {
  if (LOCALES.includes(tag)) return tag;
  const [language, ...rest] = tag.split('-');
  if (language === 'zh') {
    if (rest.includes('HK') || rest.includes('MO')) return 'zh-HK';
    return rest.includes('TW') || rest.includes('Hant') ? 'zh-TW' : 'zh-CN';
  }
  return LOCALES.includes(language!) ? language! : null;
}

/**
 * What Windows and Linux recognize speech with, or null where the system has a recognizer that HackDesk's
 * helper uses. Development and tests may name a stand-in for either.
 */
export function locateEngine(app: Pick<ProposedMainApi['app'], 'isPackaged' | 'findHelper'>) {
  const environment = app.isPackaged ? {} : process.env;
  const script = environment.HACKDESK_DICTATION_ENGINE;
  if (!script && (process.platform === 'darwin' || environment.HACKDESK_SPEECH_HELPER)) return null;
  const library = app.findHelper(`dictation-engine/${process.platform === 'win32' ? 'transcribe.dll' : 'libtranscribe.so'}`);
  return {
    script: script ?? 'dictation-engine.cjs',
    modelPath: environment.HACKDESK_DICTATION_MODEL ?? null,
    isIncluded: Boolean(script ?? library),
    env: (library ? { TRANSCRIBE_LIBRARY: library, HACKDESK_KOFFI: join(dirname(library), 'koffi.node') } : {}) as Record<string, string>,
  };
}

/** From -60 dB, a quiet room, to -10 dB. */
function measureLevel(samples: Float32Array) {
  const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
  return Math.max(0, Math.min(1, (10 * Math.log10(power + 1e-12) + 60) / 50));
}

/** Speech recognition with HackDesk's own engine. */
export function createEngineService({ isIncluded, start: startEngine, model, record, getPreferredLanguages, log }: {
  isIncluded: boolean;
  start: () => EngineProcess;
  model: SpeechModel;
  record: ProposedMainApi['microphone']['record'];
  getPreferredLanguages: () => string[];
  log: (message: string) => void;
}): DictationService {
  type Recording = {
    id: string;
    session: number;
    samples: number;
    microphone: MicrophoneRecording | null;
    onEvent: (event: DictationEvent) => void;
    settle: (outcome: { text: string | null } | { error: Error }) => void;
  };
  let engine: EngineProcess | null = null;
  let recording: Recording | null = null;
  let sessions = 0;
  let idle: NodeJS.Timeout | undefined;
  let checks: ((error: string | null) => void)[] = [];
  /** Why the engine can't run here; undefined until it was tried. */
  let problem: Promise<string | null> | undefined;

  function release() {
    clearTimeout(idle);
    const released = engine;
    engine = null;
    released?.kill();
  }

  function releaseWhenIdle() {
    clearTimeout(idle);
    idle = setTimeout(() => { if (!recording && !checks.length) release(); }, IDLE_MS);
    idle.unref();
  }

  function receive(message: FromDictationEngine) {
    if (message.type === 'checked') {
      for (const answer of checks.splice(0)) answer(message.error);
      return;
    }
    if (recording?.session !== message.session) return;
    if (message.type === 'event') recording.onEvent(message.event);
    else recording.settle(message.type === 'done' ? { text: message.text } : { error: new Error(message.message) });
  }

  function getEngine() {
    if (engine) return engine;
    const started = startEngine();
    engine = started;
    started.on('message', (message) => { if (engine === started) receive(message); });
    started.on('exit', (code) => {
      if (engine !== started) return;
      engine = null;
      log(`the dictation engine stopped (exit code ${code})`);
      for (const answer of checks.splice(0)) answer('it stopped unexpectedly');
      recording?.settle({ error: new Error('Speech recognition stopped unexpectedly. Try dictating again.') });
    });
    return started;
  }

  function check() {
    return new Promise<string | null>((resolve) => {
      const answer = (error: string | null) => {
        clearTimeout(timer);
        resolve(error);
      };
      const timer = setTimeout(() => {
        checks = checks.filter(waiting => waiting !== answer);
        // It hangs, so the next try gets another one.
        if (!recording) release();
        resolve('it did not answer');
      }, CHECK_TIMEOUT_MS);
      checks.push(answer);
      getEngine().postMessage({ type: 'check' });
      releaseWhenIdle();
    });
  }

  const suggest = () => getPreferredLanguages().map(matchDictationLocale).find(locale => locale !== null) ?? 'en';

  return {
    async status() {
      const unavailable = (message: string): DictationStatus => ({ available: false, message, locales: [], installed: [], suggested: null });
      if (!isIncluded) return unavailable('Dictation is not available on this computer.');
      problem ??= check();
      const error = await problem;
      if (error) {
        log(`the dictation engine can't run: ${error}`);
        // Tried again the next time someone looks.
        problem = undefined;
        return unavailable('Speech recognition cannot run on this computer.');
      }
      const installed = await model.getPath() !== null;
      return {
        available: true, message: null, locales: LOCALES, installed: installed ? LOCALES : [], suggested: suggest(),
        model: { bytes: model.bytes, installed },
      };
    },

    install: (_locale, signal, onProgress) => model.install(signal, onProgress),

    async removeModel() {
      recording?.settle({ text: null });
      // Windows can't delete a file that is in use.
      const running = engine;
      const ended = running && new Promise<void>(resolve => { running.on('exit', () => resolve()); });
      release();
      await ended;
      await model.remove();
    },

    start(id, locale, signal, onEvent) {
      if (!isIncluded) return Promise.reject(new Error('Dictation is not available on this computer.'));
      recording?.settle({ text: null });
      const session = ++sessions;
      let resolve!: (text: string | null) => void;
      let reject!: (error: Error) => void;
      const transcript = new Promise<string | null>((done, fail) => { resolve = done; reject = fail; });
      const over = new AbortController();
      const cancel = () => current.settle({ text: null });
      const current: Recording = {
        id, session, samples: 0, microphone: null, onEvent,
        settle: (outcome) => {
          if (recording !== current) return;
          recording = null;
          signal.removeEventListener('abort', cancel);
          over.abort();
          if ('error' in outcome) reject(outcome.error);
          else resolve(outcome.text);
          if ('text' in outcome && outcome.text === null) engine?.postMessage({ type: 'cancel', session });
          releaseWhenIdle();
        },
      };
      recording = current;
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      const hear = (samples: Float32Array) => {
        if (!current.samples) onEvent({ type: 'ready' });
        current.samples += samples.length;
        engine?.postMessage({ type: 'audio', session, samples });
        onEvent({ type: 'level', value: measureLevel(samples) });
        if (current.samples >= MAX_SAMPLES) current.microphone?.stop();
      };
      model.getPath().then(async (modelPath) => {
        if (recording !== current) return;
        if (!modelPath) throw new Error('Download the speech model in Settings › Dictation first.');
        clearTimeout(idle);
        getEngine().postMessage({ type: 'start', session, modelPath, locale: (locale && matchDictationLocale(locale)) ?? suggest() });
        current.microphone = record({ signal: over.signal, onSamples: hear });
        const end = await current.microphone.ended;
        if (recording !== current) return;
        if (end === 'disconnected') onEvent({ type: 'disconnected' });
        // Nothing was recorded, so there is nothing to wait for.
        if (!current.samples) cancel();
        else engine?.postMessage({ type: 'stop', session });
      }).catch((error: Error) => current.settle({ error }));
      return transcript;
    },

    stop(id) {
      if (recording?.id !== id) return;
      if (recording.microphone) recording.microphone.stop();
      else recording.settle({ text: null });
    },

    dispose() {
      recording?.settle({ text: null });
      release();
    },
  };
}
