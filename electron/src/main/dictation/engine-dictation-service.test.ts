import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DictationEvent } from '../../../../src/lib/dictation';
import type { FromDictationEngine, ToDictationEngine } from '../../shared/dictation-engine';
import { createEngineDictationService, matchDictationLocale } from './engine-dictation-service';

class FakeEngine extends EventEmitter {
  received: ToDictationEngine[] = [];
  problem: string | null = null;
  postMessage(message: ToDictationEngine) {
    this.received.push(message);
    if (message.type === 'check') queueMicrotask(() => this.answer({ type: 'checked', error: this.problem }));
  }
  answer(message: FromDictationEngine) { this.emit('message', message); }
  kill = vi.fn(() => { queueMicrotask(() => this.emit('exit', 0)); return true; });
}

const samples = new Float32Array(1_600).fill(0.1);

function setup({ installed = true, isIncluded = true, problem = null as string | null } = {}) {
  const engines: FakeEngine[] = [];
  const model = {
    bytes: 850, getPath: vi.fn(async () => (installed ? '/model.gguf' : null)), install: vi.fn(async () => true), remove: vi.fn(async () => undefined),
  };
  const service = createEngineDictationService({
    isIncluded, model, log: vi.fn(), getPreferredLanguages: () => ['xx', 'zh-Hant-TW', 'en-US'],
    fork: () => {
      const engine = new FakeEngine();
      engine.problem = problem;
      engines.push(engine);
      return engine;
    },
  });
  const start = async (requestId: string, signal = new AbortController().signal, locale: string | null = 'en') => {
    const events: DictationEvent[] = [];
    const transcript = service.start(requestId, locale, signal, event => events.push(event));
    transcript.catch(() => undefined);
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'capture' }));
    return { events, transcript };
  };
  return { service, engines, model, start };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('createEngineDictationService', () => {
  it('offers its languages and the model once the engine has shown that it runs', async () => {
    const { service, engines } = setup({ installed: false });
    expect(await service.status()).toMatchObject({ available: true, installed: [], suggested: 'zh-TW', model: { bytes: 850, installed: false } });
    await service.status();
    expect(engines).toHaveLength(1);
    expect(engines[0]!.received).toHaveLength(1);
  });

  it('is unavailable without the engine, or when it cannot run', async () => {
    const missing = setup({ isIncluded: false });
    expect(await missing.service.status()).toMatchObject({ available: false });
    expect(missing.engines).toHaveLength(0);
    expect(await setup({ problem: 'no library' }).service.status()).toMatchObject({ available: false, message: 'Speech recognition cannot run on this computer.' });
  });

  it('ends an engine that does not answer, and tries another the next time', async () => {
    const { service, engines } = setup({ problem: 'hangs' });
    const status = service.status();
    engines[0]!.removeAllListeners('message');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await status).toMatchObject({ available: false });
    expect(engines[0]!.kill).toHaveBeenCalledOnce();
    void service.status();
    expect(engines).toHaveLength(2);
  });

  it('records, passes the audio on and resolves with the transcript', async () => {
    const { service, engines, start } = setup();
    const { events, transcript } = await start('a', undefined, 'zh-Hant-TW');
    const [engine] = engines;
    expect(engine!.received).toEqual([{ type: 'start', session: 1, modelPath: '/model.gguf', locale: 'zh-TW' }]);
    service.receiveAudio('other', samples);
    service.receiveAudio('a', samples);
    expect(engine!.received.at(-1)).toEqual({ type: 'audio', session: 1, samples });
    expect(events.slice(1)).toEqual([{ type: 'ready' }, { type: 'level', value: expect.closeTo(0.8, 1) }]);
    engine!.answer({ type: 'event', session: 1, event: { type: 'final', text: '你好' } });
    expect(events.at(-1)).toEqual({ type: 'final', text: '你好' });
    service.stop('a');
    service.receiveAudio('a', samples);
    expect(engine!.received.at(-1)).toEqual({ type: 'stop', session: 1 });
    engine!.answer({ type: 'done', session: 1, text: '你好' });
    await expect(transcript).resolves.toBe('你好');
  });

  it('cancels by signal, by another recording, and before anything is recorded', async () => {
    const { service, engines, start } = setup();
    const abort = new AbortController();
    const first = await start('a', abort.signal);
    abort.abort();
    await expect(first.transcript).resolves.toBeNull();
    expect(engines[0]!.received.at(-1)).toEqual({ type: 'cancel', session: 1 });
    const second = await start('b');
    const third = await start('c');
    await expect(second.transcript).resolves.toBeNull();
    service.stop('c');
    await expect(third.transcript).resolves.toBeNull();
  });

  it('stops by itself after five minutes', async () => {
    const { service, engines, start } = setup();
    await start('a');
    for (let second = 0; second < 300; second += 1) service.receiveAudio('a', new Float32Array(16_000));
    expect(engines[0]!.received.at(-1)).toEqual({ type: 'stop', session: 1 });
  });

  it('asks for the model first', async () => {
    const { service, engines } = setup({ installed: false });
    await expect(service.start('a', 'en', new AbortController().signal, vi.fn())).rejects.toThrow('Download the speech model');
    expect(engines).toHaveLength(0);
  });

  it('reports an engine that fails or crashes, and starts another', async () => {
    const { engines, start } = setup();
    const first = await start('a');
    engines[0]!.answer({ type: 'failed', session: 1, message: 'bad model' });
    await expect(first.transcript).rejects.toThrow('bad model');
    const second = await start('b');
    engines[0]!.emit('exit', 5);
    await expect(second.transcript).rejects.toThrow('stopped unexpectedly');
    await start('c');
    expect(engines).toHaveLength(2);
  });

  it('lets go of the model when idle, but not during a recording', async () => {
    const { service, engines, start } = setup();
    await service.status();
    const { transcript } = await start('a');
    vi.advanceTimersByTime(120_000);
    expect(engines[0]!.kill).not.toHaveBeenCalled();
    service.stop('a');
    await transcript;
    vi.advanceTimersByTime(59_000);
    expect(engines[0]!.kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(engines[0]!.kill).toHaveBeenCalledOnce();
  });

  it('deletes the model only after the engine has let go of it', async () => {
    const { service, engines, model, start } = setup();
    const { transcript } = await start('a');
    engines[0]!.kill.mockReturnValue(true);
    const removed = service.removeModel();
    await expect(transcript).resolves.toBeNull();
    expect(model.remove).not.toHaveBeenCalled();
    engines[0]!.emit('exit', 0);
    await removed;
    expect(model.remove).toHaveBeenCalledOnce();
  });
});

it.each([
  ['zh-Hant-TW', 'zh-TW'], ['zh-Hant-HK', 'zh-HK'], ['zh-Hans-CN', 'zh-CN'], ['zh', 'zh-CN'], ['en-GB', 'en'], ['ja', 'ja'], ['xx-YY', null],
])('matches %s to %s', (tag, locale) => {
  expect(matchDictationLocale(tag)).toBe(locale);
});
