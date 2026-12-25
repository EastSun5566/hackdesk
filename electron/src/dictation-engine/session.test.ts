import { describe, expect, it, vi } from 'vitest';

import type { FromDictationEngine } from '../shared/dictation-engine';
import type { Recognizer } from './recognizer';
import { createDictationSessions } from './session';

const speech = (seconds: number) => Float32Array.from({ length: seconds * 16_000 }, (_, index) => 0.2 * Math.sin(index / 12));
const silence = new Float32Array(16_000);

function setup(recognize: Recognizer['recognize'], load = vi.fn(async () => ({ recognize }))) {
  const sent: FromDictationEngine[] = [];
  const receive = createDictationSessions({ load, check: async () => { throw new Error('no library'); }, send: message => sent.push(message) });
  return { sent, receive, load };
}

describe('createDictationSessions', () => {
  it('recognizes each stretch of speech in order, and the rest on stop', async () => {
    const heard = ['Hello.', 'World.'];
    const { sent, receive, load } = setup(async () => heard.shift()!);
    receive({ type: 'start', session: 1, modelPath: 'model', locale: 'en' });
    receive({ type: 'audio', session: 1, samples: speech(1) });
    receive({ type: 'audio', session: 1, samples: silence });
    await vi.waitFor(() => expect(sent).toEqual([{ type: 'event', session: 1, event: { type: 'final', text: 'Hello.' } }]));
    receive({ type: 'audio', session: 1, samples: speech(1) });
    receive({ type: 'stop', session: 1 });
    await vi.waitFor(() => expect(sent.slice(1)).toEqual([
      { type: 'event', session: 1, event: { type: 'final', text: ' World.' } },
      { type: 'done', session: 1, text: 'Hello. World.' },
    ]));
    receive({ type: 'start', session: 2, modelPath: 'model', locale: 'en' });
    expect(load).toHaveBeenCalledOnce();
  });

  it('says nothing more about a cancelled recording', async () => {
    let signal: AbortSignal | undefined;
    const { sent, receive } = setup(async (_samples, _locale, given) => {
      signal = given;
      return new Promise((_resolve, reject) => { given.addEventListener('abort', () => reject(new Error('aborted'))); });
    });
    receive({ type: 'start', session: 1, modelPath: 'model', locale: 'en' });
    receive({ type: 'audio', session: 1, samples: speech(1) });
    receive({ type: 'audio', session: 1, samples: silence });
    await vi.waitFor(() => expect(signal).toBeDefined());
    receive({ type: 'cancel', session: 1 });
    expect(signal!.aborted).toBe(true);
    await Promise.resolve();
    expect(sent).toEqual([]);
  });

  it('reports a model that does not load, and loads it again for the next recording', async () => {
    const load = vi.fn<() => Promise<Recognizer>>(async () => ({ recognize: async () => '' })).mockRejectedValueOnce(new Error('bad file'));
    const { sent, receive } = setup(async () => '', load);
    receive({ type: 'start', session: 1, modelPath: 'model', locale: 'en' });
    await vi.waitFor(() => expect(sent).toEqual([{ type: 'failed', session: 1, message: 'bad file' }]));
    receive({ type: 'start', session: 2, modelPath: 'model', locale: 'en' });
    receive({ type: 'stop', session: 2 });
    await vi.waitFor(() => expect(sent[1]).toEqual({ type: 'done', session: 2, text: '' }));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('answers a check with the reason it cannot run', async () => {
    const { sent, receive } = setup(async () => '');
    receive({ type: 'check' });
    await vi.waitFor(() => expect(sent).toEqual([{ type: 'checked', error: 'no library' }]));
  });
});
