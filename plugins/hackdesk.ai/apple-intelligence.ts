import {
  createLineSplitter,
  createStderrTail,
  isMacOS26OrLater,
  onCliGone,
  parseJsonObject,
  runCli,
  spawnCli,
  terminate,
  type ProposedMainApi,
} from '@hackdesk/plugin/main/proposed';
import { AiTurnCancelledError, cliArgs, type AiProviderAdapter, type ProviderLaunch, type ProviderProbe, type ProviderTurn } from './provider-types';

const MAX_LINE_CHARACTERS = 1024 * 1024;
/** The first words can wait for macOS to load the model; this long without any means it is stuck. */
const STALL_TIMEOUT_MS = 120_000;

/** What the helper's codes mean to the user. */
const MESSAGES: Record<string, string> = {
  'not-enabled': 'Turn on Apple Intelligence in System Settings, then refresh.',
  'not-eligible': 'This Mac does not support Apple Intelligence.',
  'not-ready': 'Apple Intelligence is not ready. Its model may still be downloading: check System Settings, then refresh.',
  'too-long': 'This text is too long for Apple Intelligence. Select a shorter part of the note.',
  'unsupported-language': 'Apple Intelligence does not support this language.',
  refused: 'Apple Intelligence declined this request.',
  busy: 'Apple Intelligence is busy. Try again in a moment.',
  'timed-out': 'Apple Intelligence took too long to answer. Try again.',
  revised: 'Apple Intelligence changed its answer while writing. Try again.',
};

function describeCode(code: unknown) {
  return (typeof code === 'string' && MESSAGES[code]) || 'Apple Intelligence could not finish the response.';
}

/**
 * Finds the helper, or says why this computer has none. Development and tests may point
 * HACKDESK_FOUNDATION_MODELS_HELPER at a stand-in.
 */
export function locateAppleIntelligence(app: Pick<ProposedMainApi['app'], 'isPackaged' | 'findHelper'>): { path: string } | { path: null; message: string } {
  const override = app.isPackaged ? undefined : process.env.HACKDESK_FOUNDATION_MODELS_HELPER;
  if (override) return { path: override };
  if (!isMacOS26OrLater() || process.arch !== 'arm64') {
    return { path: null, message: 'Apple Intelligence needs a Mac with Apple silicon and macOS 26 or later.' };
  }
  const path = app.findHelper('hackdesk-foundation-models');
  return path ? { path } : { path: null, message: 'This build of HackDesk does not include Apple Intelligence.' };
}

async function probe(launch: ProviderLaunch, signal?: AbortSignal): Promise<ProviderProbe> {
  const base = { version: null, plan: null, models: [], usage: null };
  const result = await runCli(launch.executable, cliArgs(launch, ['status']), { ...launch, signal });
  const status = parseJsonObject(result.stdout.trim());
  if (status?.type !== 'status') {
    return { ...base, phase: 'failed', message: result.stderr || 'HackDesk could not check Apple Intelligence.' };
  }
  if (status.availability === 'available') return { ...base, phase: 'ready', message: null };
  return { ...base, phase: 'failed', message: describeCode(status.availability) };
}

/** One helper process per answer; it reads the request, streams the text and exits. */
function stream(launch: ProviderLaunch, turn: ProviderTurn): Promise<void> {
  return new Promise((resolve, reject) => {
    if (turn.signal.aborted) {
      reject(new AiTurnCancelledError());
      return;
    }
    const child = spawnCli(launch.executable, cliArgs(launch, ['respond']), launch);
    const stderr = createStderrTail();
    let settled = false;
    let stallTimer: NodeJS.Timeout | undefined;
    const settle = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(stallTimer);
      turn.signal.removeEventListener('abort', abort);
      if (error) {
        terminate(child);
        reject(error);
      } else {
        resolve();
      }
    };
    const abort = () => settle(new AiTurnCancelledError());
    turn.signal.addEventListener('abort', abort, { once: true });
    const watchForStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        settle(new Error('Apple Intelligence stopped responding. Try again.'));
      }, turn.stallTimeoutMs ?? STALL_TIMEOUT_MS);
    };
    watchForStall();

    const splitLines = createLineSplitter(MAX_LINE_CHARACTERS, (line) => {
      const object = parseJsonObject(line);
      if (!object || settled) return;
      if (object.type === 'delta' && typeof object.text === 'string') turn.onDelta(object.text);
      else if (object.type === 'done') settle();
      else if (object.type === 'error') settle(new Error(describeCode(object.code)));
    }, () => settle(new Error('Apple Intelligence returned an oversized response.')));
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (settled) return;
      watchForStall();
      splitLines(chunk);
    });
    child.stderr.on('data', (chunk: string) => stderr.push(chunk));
    child.stdin.on('error', () => undefined);
    child.on('error', error => settle(new Error(`Apple Intelligence could not start: ${error.message}`)));
    onCliGone(child, () => settle(new Error(stderr.text || describeCode(null))));
    child.stdin.end(JSON.stringify({ instructions: turn.system, prompt: turn.prompt }));
  });
}

export const appleIntelligenceProvider: AiProviderAdapter = { probe, stream };
