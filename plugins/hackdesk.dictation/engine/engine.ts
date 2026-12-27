import { initialize } from 'transcribe-cpp';

import type { FromDictationEngine, ToDictationEngine } from './messages';
import { loadRecognizer } from './recognizer';
import { createDictationSessions } from './session';

/** The process that turns speech into text, apart from HackDesk so a crash in native code can't end it. */
const main = (process as unknown as {
  parentPort: {
    postMessage: (message: FromDictationEngine) => void;
    on: (event: 'message', listener: (message: { data: ToDictationEngine }) => void) => void;
  };
}).parentPort;
const receive = createDictationSessions({
  load: loadRecognizer,
  check: () => initialize(),
  send: message => main.postMessage(message),
});
main.on('message', ({ data }) => receive(data));
