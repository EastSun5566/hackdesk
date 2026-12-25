import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { appleIntelligenceProvider, locateAppleIntelligence } from './apple-intelligence';
import { createFakeAppleHelper, type FakeAppleMode } from './fake-apple-helper';
import { AiTurnCancelledError } from './provider-types';

async function run(mode: FakeAppleMode, options: { signal?: AbortSignal; stallTimeoutMs?: number; onDelta?: () => void } = {}) {
  const fake = await createFakeAppleHelper(mode);
  const deltas: string[] = [];
  const done = appleIntelligenceProvider.stream(fake.launch, {
    model: null,
    system: 'Rules',
    prompt: '修正錯字',
    signal: options.signal ?? new AbortController().signal,
    stallTimeoutMs: options.stallTimeoutMs,
    onDelta: (text) => {
      deltas.push(text);
      options.onDelta?.();
    },
  });
  return { fake, deltas, done };
}

afterEach(() => vi.unstubAllEnvs());

describe('Apple Intelligence', () => {
  it('reports whether the model can be used', async () => {
    const ready = await createFakeAppleHelper();
    expect(await appleIntelligenceProvider.probe(ready.launch)).toMatchObject({ phase: 'ready', message: null, models: [] });
    const off = await createFakeAppleHelper('not-enabled');
    expect(await appleIntelligenceProvider.probe(off.launch)).toMatchObject({
      phase: 'failed',
      message: 'Turn on Apple Intelligence in System Settings, then refresh.',
    });
  });

  it('streams the answer and sends the rules and prompt over stdin', async () => {
    const { fake, deltas, done } = await run('available');
    await done;
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(JSON.parse(await readFile(fake.requestFile, 'utf8'))).toEqual({ instructions: 'Rules', prompt: '修正錯字' });
  });

  it('fails instead of keeping half an answer', async () => {
    await expect((await run('too-long')).done).rejects.toThrow('This text is too long for Apple Intelligence.');
    await expect((await run('crash')).done).rejects.toThrow('model process failed');
    await expect((await run('not-enabled')).done).rejects.toThrow('Turn on Apple Intelligence');
  });

  it('stops when cancelled or when the helper goes quiet', async () => {
    const controller = new AbortController();
    const cancelled = await run('hang', { signal: controller.signal, onDelta: () => controller.abort() });
    await expect(cancelled.done).rejects.toBeInstanceOf(AiTurnCancelledError);
    await expect((await run('hang', { stallTimeoutMs: 1_000 })).done).rejects.toThrow('stopped responding');
  });

  it('ignores the stand-in in a packaged app', () => {
    vi.stubEnv('HACKDESK_FOUNDATION_MODELS_HELPER', '/tmp/stand-in');
    expect(locateAppleIntelligence({ isPackaged: false, getAppPath: () => '/app' })).toEqual({ path: '/tmp/stand-in' });
    // Vitest has no `resourcesPath`; where the helper could exist it is looked for there.
    Object.assign(process, { resourcesPath: '/nonexistent' });
    expect(locateAppleIntelligence({ isPackaged: true, getAppPath: () => '/app' }).path).toBeNull();
    Reflect.deleteProperty(process, 'resourcesPath');
  });
});
