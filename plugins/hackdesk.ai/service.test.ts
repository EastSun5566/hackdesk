import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { AiSettings } from '@hackdesk/plugin/main/proposed';

import { forEachAiProvider } from './ai';
import { createAiService } from './service';
import { createFakeAppleHelper } from './fake-apple-helper';
import { createFakeCli } from './fake-cli-fixtures';
import type { AiProviderAdapter } from './provider-types';

const defaults: AiSettings = {
  providers: forEachAiProvider(() => ({ enabled: false, model: null, commandPath: null, ignoreApiKey: false })),
  defaultProvider: null,
  translateLanguage: 'English',
  selectionChip: true,
  customCommands: [],
};

function settingsWith(patch: Partial<AiSettings['providers']['claude']>): AiSettings {
  return { ...defaults, providers: { ...defaults.providers, claude: { ...defaults.providers.claude, ...patch } } };
}

const noSignal = new AbortController().signal;

function adapter(): AiProviderAdapter {
  return {
    probe: vi.fn(async () => ({ phase: 'ready' as const, message: null, version: '1', plan: null, models: [], usage: null })),
    stream: vi.fn(async (_launch, turn) => turn.onDelta('result')),
    dispose: vi.fn(),
  };
}

const noApple = () => ({ path: null, message: 'Needs a Mac.' });

async function setup(settings: AiSettings, env: NodeJS.ProcessEnv = {}) {
  const fake = await createFakeCli('claude');
  const claude = adapter();
  const codex = adapter();
  const rootPath = await mkdtemp(join(tmpdir(), 'hackdesk-ai-root-'));
  const service = createAiService({
    appVersion: '1.0.0',
    rootPath,
    readSettings: async () => settings,
    locateApple: noApple,
    adapters: { claude, codex },
    locator: { env: { PATH: dirname(fake.executable), ...env }, platform: process.platform, home: '/nonexistent', loginShellPath: async () => null },
  });
  return { service, claude, codex, rootPath };
}

describe('AI service', () => {
  it('locates a provider that is off without running it', async () => {
    const { service, claude } = await setup(settingsWith({ enabled: false }));
    const status = await service.refresh('claude');
    expect(status).toMatchObject({ id: 'claude', enabled: false, phase: 'idle' });
    expect(status.command).toMatch(/claude$/);
    expect(claude.probe).not.toHaveBeenCalled();
  });

  it('probes an enabled provider inside a private workspace', async () => {
    const { service, claude, rootPath } = await setup(settingsWith({ enabled: true }));
    expect(await service.refresh('claude')).toMatchObject({ enabled: true, phase: 'ready', version: '1' });
    const launch = vi.mocked(claude.probe).mock.calls[0]![0];
    expect(launch.cwd).toBe(join(rootPath, 'claude', 'workspace'));
    if (process.platform !== 'win32') expect((await stat(launch.cwd)).mode & 0o777).toBe(0o700);
  });

  it('refuses to ask a provider that is off and passes the chosen model otherwise', async () => {
    const off = await setup(settingsWith({ enabled: false }));
    await expect(off.service.ask({ provider: 'claude', prompt: 'x' }, noSignal, () => undefined))
      .rejects.toThrow('Turn on Claude');
    expect(off.claude.stream).not.toHaveBeenCalled();

    const on = await setup(settingsWith({ enabled: true, model: 'haiku' }));
    const deltas: string[] = [];
    const text = await on.service.ask({ provider: 'claude', prompt: 'Translate hello' }, noSignal, delta => deltas.push(delta));
    expect(text).toBe('result');
    expect(deltas).toEqual(['result']);
    const turn = vi.mocked(on.claude.stream).mock.calls[0]![1];
    expect(turn.model).toBe('haiku');
    expect(turn.prompt).toBe('Translate hello');
  });

  it('tells the model to use no tools, whatever else it is told', async () => {
    const { service, claude } = await setup(settingsWith({ enabled: true }));
    await service.ask({ provider: 'claude', prompt: 'x', instructions: 'Be brief.' }, noSignal, () => undefined);
    await service.ask({ provider: 'claude', prompt: 'x' }, noSignal, () => undefined);
    const [told, alone] = vi.mocked(claude.stream).mock.calls.map(([, turn]) => turn.system);
    expect(told).toMatch(/^Be brief\. Do not use tools/);
    expect(alone).toMatch(/^Do not use tools, read files, run commands/);
  });

  it('can run Claude without an exported API key so the claude.ai sign-in is used', async () => {
    const env = { ANTHROPIC_API_KEY: 'test-key-not-real', ANTHROPIC_AUTH_TOKEN: 'test-token-not-real', KEEP: '1' };
    const keep = await setup(settingsWith({ enabled: true }), env);
    expect(await keep.service.refresh('claude')).toMatchObject({ apiKeyInEnvironment: true });
    expect(vi.mocked(keep.claude.probe).mock.calls[0]![0].env.ANTHROPIC_API_KEY).toBe('test-key-not-real');

    const ignore = await setup(settingsWith({ enabled: true, ignoreApiKey: true }), env);
    expect(await ignore.service.refresh('claude')).toMatchObject({ apiKeyInEnvironment: true });
    const launched = vi.mocked(ignore.claude.probe).mock.calls[0]![0].env;
    expect(launched.ANTHROPIC_API_KEY).toBeUndefined();
    expect(launched.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(launched.KEEP).toBe('1');
  });

  it('finds an ACP agent, checks it once it is on, and answers with it', async () => {
    const fake = await createFakeCli('opencode');
    const settings = structuredClone(defaults);
    const service = createAiService({
      appVersion: '1.0.0',
      rootPath: await mkdtemp(join(tmpdir(), 'hackdesk-ai-root-')),
      readSettings: async () => settings,
      locateApple: noApple,
      locator: { env: { ...process.env, PATH: dirname(fake.executable) }, platform: process.platform, home: '/nonexistent', loginShellPath: async () => null },
    });
    const off = await service.refresh('opencode');
    expect(off).toMatchObject({ phase: 'idle', enabled: false });
    expect(off.command).toContain('opencode');

    settings.providers.opencode.enabled = true;
    expect(await service.refresh('opencode')).toMatchObject({ phase: 'ready', version: '2.6.7' });
    const text = await service.ask({ provider: 'opencode', prompt: 'Helo' }, noSignal, () => undefined);
    expect(text).toBe('Hello');
  });

  it.skipIf(process.platform === 'win32')('uses the bundled helper for Apple Intelligence', async () => {
    const fake = await createFakeAppleHelper();
    const settings = structuredClone(defaults);
    let located: ReturnType<typeof noApple> | { path: string } = noApple();
    const service = createAiService({
      appVersion: '1.0.0',
      rootPath: await mkdtemp(join(tmpdir(), 'hackdesk-ai-root-')),
      readSettings: async () => settings,
      locateApple: () => located,
    });
    expect(await service.refresh('apple')).toMatchObject({ phase: 'not-installed', command: null, message: 'Needs a Mac.' });
    located = { path: fake.executable };
    expect(await service.refresh('apple')).toMatchObject({ phase: 'idle', command: fake.executable });

    settings.providers.apple.enabled = true;
    expect(await service.refresh('apple')).toMatchObject({ phase: 'ready' });
    const text = await service.ask({ provider: 'apple', prompt: 'Helo' }, noSignal, () => undefined);
    expect(text).toBe('Hello');
    const { prompt } = JSON.parse(await readFile(fake.requestFile, 'utf8'));
    expect(prompt).toBe('Helo');
  });

  it('reports an answer without any text as an error', async () => {
    const { service, claude } = await setup(settingsWith({ enabled: true }));
    vi.mocked(claude.stream).mockImplementationOnce(async (_launch, turn) => turn.onDelta(' \n'));
    await expect(service.ask({ provider: 'claude', prompt: 'x' }, noSignal, () => undefined))
      .rejects.toThrow('Claude returned no answer');
  });

  it('names a Windows launcher it found but cannot run', async () => {
    const service = createAiService({
      appVersion: '1.0.0',
      rootPath: '/unused',
      readSettings: async () => defaults,
      locateApple: noApple,
      locator: {
        env: { Path: 'C:\\bin' }, platform: 'win32', home: 'C:\\Users\\me', loginShellPath: async () => null,
        files: { isExecutable: async path => path === 'C:\\bin\\gemini.cmd', readText: async () => 'powershell -File gemini.ps1' },
      },
    });
    expect(await service.refresh('gemini')).toMatchObject({ phase: 'failed', command: 'C:\\bin\\gemini.cmd', message: expect.stringContaining('Set the command path') });
    expect(await service.refresh('copilot')).toMatchObject({ phase: 'not-installed', command: null });
  });

  it('stops a provider process when the provider is switched off', async () => {
    const { service, claude, codex } = await setup(settingsWith({ enabled: true }));
    service.applySettings(settingsWith({ enabled: true }));
    expect(claude.dispose).not.toHaveBeenCalled();
    expect(codex.dispose).toHaveBeenCalledOnce();
  });
});
