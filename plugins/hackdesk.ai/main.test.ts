import type { ChildProcess } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as PluginApi from '@hackdesk/plugin/main/proposed';
import type { BuiltInMainApi, CommandRun } from '@hackdesk/plugin/main/proposed';

import { AI_PROVIDER_IDS } from './ai';
import { createFakeCli } from './fake-cli-fixtures';
import startAi from './main';
import manifest from './plugin.json';
import { defaultAiSettings, type AiProviderSettings } from './settings';

const started = vi.hoisted((): ChildProcess[] => []);
vi.mock('@hackdesk/plugin/main/proposed', async (importOriginal) => {
  const api = await importOriginal<typeof PluginApi>();
  return {
    ...api,
    spawnCli: (...args: Parameters<typeof api.spawnCli>) => {
      const child = api.spawnCli(...args);
      started.push(child);
      return child;
    },
  };
});

const stored = new Map<string, unknown>();
let changed: () => void;
let stop: () => void;
const handlers = new Map<string, (args: unknown, run: CommandRun) => unknown>();

function run(name: string, args: unknown, { signal = new AbortController().signal, progress = vi.fn() } = {}) {
  return Promise.resolve().then(() => handlers.get(`hackdesk.ai.${name}`)!(args, { signal, progress }));
}
async function turnOn(id: 'claude' | 'codex') {
  const fake = await createFakeCli(id);
  store(id, { enabled: true, commandPath: fake.executable });
}
/** Settings change this from a window. */
function store(id: 'claude' | 'codex', changes: Partial<AiProviderSettings>) {
  const providers = (stored.get('providers') ?? defaultAiSettings.providers) as typeof defaultAiSettings.providers;
  stored.set('providers', { ...providers, [id]: { ...providers[id], ...changes } });
  changed();
}

beforeEach(async () => {
  started.length = 0;
  stored.clear();
  const listeners = new Set<() => void>();
  changed = () => { for (const listener of listeners) listener(); };
  const dataFolder = await mkdtemp(join(tmpdir(), 'hackdesk-ai-'));
  startAi({
    onStop: (callback) => { stop = callback as () => void; },
    storage: {
      get: <Value,>(key: string) => stored.get(key) as Value | undefined,
      set: vi.fn(),
      onDidChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
    commands: { handle: (id, handler) => { handlers.set(id, handler); return () => undefined; } },
    proposed: {
      app: { version: '1.0.0', isPackaged: true, dataFolder, userDataFolder: dataFolder, findHelper: () => null, getPreferredLanguages: () => [] },
    } as Partial<BuiltInMainApi['proposed']> as BuiltInMainApi['proposed'],
  });
});
afterEach(() => stop());

describe('the AI plugin', () => {
  it('handles every command that takes a provider, for every provider there is', () => {
    const commands = manifest.contributes.commands.filter(({ args }) => args);
    expect([...handlers.keys()].sort()).toEqual(commands.map(({ id }) => id).sort());
    for (const { args } of commands) expect(args!.properties.provider.enum).toEqual(AI_PROVIDER_IDS);
  });

  it('asks a provider, gives its words as they come, and stops when it is cancelled', async () => {
    await turnOn('claude');
    const progress = vi.fn();
    const answer = await run('ask', { provider: 'claude', prompt: 'Helo' }, { progress });
    expect(answer).toBe('Hello');
    expect(progress.mock.calls.flat().join('')).toBe('Hello');
    await expect(run('ask', { provider: 'claude', prompt: 'Helo' }, { signal: AbortSignal.abort() })).rejects.toThrow('cancelled');
    expect(await run('check', { provider: 'claude' })).toMatchObject({ id: 'claude', enabled: true, phase: 'ready' });
  });

  it('keeps a provider it prepared running until it is turned off, or HackDesk ends', async () => {
    const isRunning = () => started.at(-1)!.exitCode === null && started.at(-1)!.signalCode === null;
    const prepare = async () => {
      started.length = 0;
      await run('prepare', { provider: 'codex' });
      expect(started).toHaveLength(1);
      expect(isRunning()).toBe(true);
    };
    await turnOn('codex');
    store('codex', { enabled: false });
    await run('prepare', { provider: 'codex' });
    expect(started).toHaveLength(0);
    store('codex', { enabled: true });
    await prepare();
    changed();
    expect(started.at(-1)!.killed).toBe(false);
    store('codex', { enabled: false });
    await vi.waitFor(() => expect(isRunning()).toBe(false), { timeout: 5_000 });

    store('codex', { enabled: true });
    await prepare();
    stop();
    await vi.waitFor(() => expect(isRunning()).toBe(false), { timeout: 5_000 });
  });

  it('refuses what it can not ask', async () => {
    await expect(run('ask', { provider: 'claude', prompt: 'x' })).rejects.toThrow('Turn on Claude in Settings › AI');
    for (const args of [undefined, {}, { provider: 'other', prompt: 'x' }]) await expect(run('ask', args)).rejects.toThrow('provider must be one of codex, claude');
    await expect(run('check', { provider: '__proto__' })).rejects.toThrow('provider must be one of');
    await expect(run('prepare', {})).rejects.toThrow('provider must be one of');
    for (const prompt of [undefined, ' ', 1]) await expect(run('ask', { provider: 'claude', prompt })).rejects.toThrow('prompt must be text.');
    await expect(run('ask', { provider: 'claude', prompt: 'x', instructions: {} })).rejects.toThrow('instructions must be text.');
    await expect(run('ask', { provider: 'claude', prompt: 'x'.repeat(250_001) })).rejects.toThrow('too long');
  });
});
