import type { FromDictationEngine, ToDictationEngine } from '../shared/dictation-engine';
import type { Recognizer } from './recognizer';
import { Segmenter } from './segmenter';
import { continueTranscript, writeInScript } from './transcript';

type Session = {
  id: number;
  locale: string;
  segmenter: Segmenter;
  text: string;
  cancel: AbortController;
  /** Segments are recognized one after another, while more audio arrives. */
  queue: Promise<void>;
};

/** Runs what the main process asks for. Only the last recording started is live. */
export function createDictationSessions({ load, check, send }: {
  load: (modelPath: string) => Promise<Recognizer>;
  check: () => Promise<void>;
  send: (message: FromDictationEngine) => void;
}) {
  let model: { path: string; recognizer: Promise<Recognizer> } | null = null;
  let current: Session | null = null;

  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

  function getRecognizer(path: string) {
    if (model?.path !== path) {
      const recognizer = load(path);
      const entry = { path, recognizer };
      model = entry;
      // A model that didn't load is tried again next time.
      recognizer.catch(() => { if (model === entry) model = null; });
    }
    return model!.recognizer;
  }

  function fail(session: Session, error: unknown) {
    if (session !== current) return;
    current = null;
    session.cancel.abort();
    send({ type: 'failed', session: session.id, message: messageOf(error) });
  }

  function recognize(session: Session, samples: Float32Array | null, recognizer: Promise<Recognizer>) {
    if (!samples) return;
    session.queue = session.queue.then(async () => {
      if (session !== current) return;
      const heard = await (await recognizer).recognize(samples, session.locale, session.cancel.signal);
      if (session !== current) return;
      const added = continueTranscript(session.text, writeInScript(heard, session.locale));
      if (!added) return;
      session.text += added;
      send({ type: 'event', session: session.id, event: { type: 'final', text: added } });
    }).catch(error => fail(session, error));
  }

  return (message: ToDictationEngine) => {
    if (message.type === 'check') {
      check().then(() => send({ type: 'checked', error: null }), error => send({ type: 'checked', error: messageOf(error) }));
      return;
    }
    if (message.type === 'start') {
      current?.cancel.abort();
      const session: Session = {
        id: message.session, locale: message.locale, segmenter: new Segmenter(), text: '', cancel: new AbortController(), queue: Promise.resolve(),
      };
      current = session;
      // Loads while the first words are spoken.
      getRecognizer(message.modelPath).catch(error => fail(session, error));
      return;
    }
    const session = current;
    if (!session || session.id !== message.session || !model) return;
    const { recognizer } = model;
    switch (message.type) {
      case 'audio':
        for (const segment of session.segmenter.push(message.samples)) recognize(session, segment, recognizer);
        break;
      case 'stop':
        recognize(session, session.segmenter.flush(), recognizer);
        void session.queue.then(() => {
          if (session !== current) return;
          current = null;
          send({ type: 'done', session: session.id, text: session.text });
        });
        break;
      case 'cancel':
        current = null;
        session.cancel.abort();
        break;
    }
  };
}
