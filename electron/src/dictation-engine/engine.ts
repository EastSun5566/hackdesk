import { initialize } from 'transcribe-cpp';

import type { ToDictationEngine } from '../shared/dictation-engine';
import { loadRecognizer } from './recognizer';
import { createDictationSessions } from './session';

/** The process that turns speech into text, apart from HackDesk so a crash in native code can't end it. */
const main = process.parentPort;
const receive = createDictationSessions({
  load: loadRecognizer,
  check: () => initialize(),
  send: message => main.postMessage(message),
});
main.on('message', ({ data }: { data: ToDictationEngine }) => receive(data));
