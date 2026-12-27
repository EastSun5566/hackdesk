import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { BuiltInMainApi, CommandRun, MicrophoneEnd, MicrophoneOptions, ProposedMainApi } from '@hackdesk/plugin/main/proposed';

import type { FromDictationEngine, ToDictationEngine } from './engine/messages';
import startDictation from './main';
import manifest from './plugin.json';

const ID = '930d83f6-a454-4a54-9d7c-0535ab682112';

class FakeEngine extends EventEmitter {
  received: ToDictationEngine[] = [];
  postMessage(message: ToDictationEngine) {
    this.received.push(message);
    if (message.type === 'check') queueMicrotask(() => this.answer({ type: 'checked', error: null }));
    if (message.type === 'stop') queueMicrotask(() => this.answer({ type: 'done', session: message.session, text: 'Hello.' }));
  }
  answer(message: FromDictationEngine) { this.emit('message', message); }
  kill = vi.fn(() => { queueMicrotask(() => this.emit('exit', 0)); return true; });
}

let folder: string;
let stored: Record<string, unknown>;
let engine: FakeEngine;
let stop: () => void;
const handlers = new Map<string, (args: unknown, run: CommandRun) => unknown>();
const start = vi.fn<(script: string, options: { name: string; env?: Record<string, string> }) => FakeEngine>(() => engine);
let hear: (samples: Float32Array) => void;
const record = vi.fn(({ onSamples }: MicrophoneOptions) => {
  hear = onSamples;
  let end!: (end: MicrophoneEnd) => void;
  const ended = new Promise<MicrophoneEnd>((resolve) => { end = resolve; });
  return { stop: () => end('stopped'), ended };
});

const run = (name: string, args?: unknown, { signal = new AbortController().signal, progress = vi.fn() } = {}) => (
  Promise.resolve().then(() => handlers.get(`hackdesk.dictation.${name}`)!(args, { signal, progress }))
);

function activate() {
  startDictation({
    onStop: (callback) => { stop = callback as () => void; },
    storage: {
      get: <Value,>(key: string) => stored[key] as Value | undefined,
      set: vi.fn(),
      onDidChange: () => () => undefined,
    },
    commands: { handle: (id, handler) => { handlers.set(id, handler); return () => undefined; } },
    proposed: {
      app: {
        version: '1.0.0', isPackaged: true, dataFolder: folder, userDataFolder: folder,
        findHelper: name => (name.startsWith('dictation-engine/') ? join('/native', name) : null),
        getPreferredLanguages: () => ['zh-Hant-TW'],
      },
      fetch: vi.fn(), log: vi.fn(), microphone: { record }, processes: { start: start as unknown as ProposedMainApi['processes']['start'] },
    } as Partial<ProposedMainApi> as BuiltInMainApi['proposed'],
  });
}

beforeEach(async () => {
  start.mockClear();
  record.mockClear();
  handlers.clear();
  stored = { enabled: true };
  engine = new FakeEngine();
  folder = await mkdtemp(join(tmpdir(), 'hackdesk-dictation-'));
});
afterEach(async () => {
  stop();
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

const onLinux = () => vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');

/** A model of the right size, where HackDesk has always kept it. */
async function haveModel() {
  await mkdir(join(folder, 'speech-models'));
  const path = join(folder, 'speech-models', 'Qwen3-ASR-0.6B-Q8_0.gguf');
  await writeFile(path, '');
  await truncate(path, 850_423_456);
  return path;
}

it('handles every command but the one of the editor, and keeps them all to itself', () => {
  activate();
  const commands = manifest.contributes.commands.filter(({ id }) => id !== 'hackdesk.dictation.toggle');
  expect([...handlers.keys()].sort()).toEqual(commands.map(({ id }) => id).sort());
  expect(commands.every(command => command.private)).toBe(true);
});

it('records with the engine that comes with HackDesk', async () => {
  onLinux();
  const path = await haveModel();
  activate();
  expect(await run('status')).toMatchObject({ available: true, suggested: 'zh-TW', model: { installed: true } });
  expect(start).toHaveBeenCalledExactlyOnceWith('dictation-engine.cjs', {
    name: 'HackDesk Dictation',
    env: { TRANSCRIBE_LIBRARY: join('/native/dictation-engine/libtranscribe.so'), HACKDESK_KOFFI: join('/native/dictation-engine/koffi.node') },
  });

  const progress = vi.fn();
  const transcript = run('record', { id: ID }, { progress });
  await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());
  expect(engine.received.at(-1)).toEqual({ type: 'start', session: 1, modelPath: path, locale: 'zh-TW' });
  hear(new Float32Array(1_600).fill(0.1));
  expect(progress.mock.calls[0]).toEqual([{ type: 'ready' }]);
  await run('stop', { id: ID });
  await expect(transcript).resolves.toBe('Hello.');

  await run('remove-model');
  expect(engine.kill).toHaveBeenCalledOnce();
  expect(await run('status')).toMatchObject({ model: { installed: false } });
});

it('records in the language of the settings, and ends that and the engine when HackDesk quits', async () => {
  onLinux();
  await haveModel();
  stored.locale = 'ja';
  activate();
  const transcript = run('record', { id: ID });
  await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());
  expect(engine.received.at(-1)).toMatchObject({ type: 'start', locale: 'ja' });
  stop();
  await expect(transcript).resolves.toBeNull();
  expect(engine.kill).toHaveBeenCalledOnce();
});

it('uses the microphone only once the user turned dictation on', async () => {
  stored = {};
  activate();
  await expect(run('record', { id: ID })).rejects.toThrow('Turn on dictation in Settings › Dictation first.');
  expect(record).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it.each([
  ['install', { locale: '--help' }], ['install', {}], ['install', { locale: '../x' }],
  ['record', undefined], ['record', { id: '' }], ['stop', {}],
])('refuses %s with %j', async (name, args) => {
  activate();
  await expect(run(name, args)).rejects.toThrow(/^(locale must be a language tag|id must be text)/);
  expect(record).not.toHaveBeenCalled();
});
