import { chmod, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { AiSettings } from '@hackdesk/plugin/main/proposed';

import {
  AI_PROVIDER_COMMANDS,
  AI_PROVIDER_IDS,
  AI_PROVIDER_TITLES,
  AI_SIGN_IN_COMMANDS,
  forEachAiProvider,
  isAcpAgent,
  type AiProviderId,
  type AiProviderStatus,
} from './ai';
import { createAcpProvider } from './acp-agent';
import { ACP_AGENT_STARTS } from './acp-agents';
import { appleIntelligenceProvider, type locateAppleIntelligence } from './apple-intelligence';
import { claudeProvider } from './claude-cli';
import { createCodexProvider } from './codex-app-server';
import { resolveCommand, type LocatorOptions } from './executable-locator';
import type { AiProviderAdapter, ProviderLaunch } from './provider-types';

type AiServiceOptions = {
  appVersion: string;
  /** `~/.hackdesk/ai`; each provider gets its own private, empty working folder inside. */
  rootPath: string;
  readSettings: () => Promise<AiSettings>;
  adapters?: Partial<Record<AiProviderId, AiProviderAdapter>>;
  locator?: LocatorOptions;
  locateApple: () => ReturnType<typeof locateAppleIntelligence>;
};

function emptyStatus(id: AiProviderId, enabled: boolean): AiProviderStatus {
  return { id, enabled, phase: 'idle', message: null, version: null, command: null, plan: null, models: [], usage: null, apiKeyInEnvironment: false };
}

/** Every provider runs with its tools off. This says so to the model as well, whoever asks. */
const NO_TOOLS = 'Do not use tools, read files, run commands, inspect the environment, or access the network.';

export type AiQuestion = {
  provider: AiProviderId;
  prompt: string;
  /** What the model should be and do. */
  instructions?: string;
};

/** Claude Code bills an exported key instead of the claude.ai sign-in, so these can be held back. */
const ANTHROPIC_KEY_VARIABLES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

function createAdapter(id: AiProviderId, appVersion: string): AiProviderAdapter {
  if (isAcpAgent(id)) {
    return createAcpProvider({ title: AI_PROVIDER_TITLES[id], start: ACP_AGENT_STARTS[id], signInCommand: AI_SIGN_IN_COMMANDS[id], appVersion });
  }
  if (id === 'apple') return appleIntelligenceProvider;
  return id === 'codex' ? createCodexProvider(appVersion) : claudeProvider;
}

export function createAiService(options: AiServiceOptions) {
  const adapters = forEachAiProvider(id => options.adapters?.[id] ?? createAdapter(id, options.appVersion));
  const refreshes = new Map<AiProviderId, Promise<AiProviderStatus>>();

  async function prepareWorkspace(id: AiProviderId) {
    const path = join(options.rootPath, id, 'workspace');
    await mkdir(path, { recursive: true, mode: 0o700 });
    // `mkdir` leaves an existing folder's mode alone; the workspace must stay private either way.
    if (process.platform !== 'win32') await chmod(path, 0o700);
    return path;
  }

  /** Finds the CLI and the environment it runs with; only `resolveLaunch` also prepares its folder. */
  async function locate(id: AiProviderId, settings: AiSettings) {
    if (id === 'apple') {
      // Part of HackDesk, so there is no command to look for and no path to choose.
      const helper = options.locateApple();
      if (helper.path === null) return { ok: false as const, reason: 'missing' as const, message: helper.message };
      return { ok: true as const, executable: helper.path, prefixArgs: [], env: process.env, apiKeyInEnvironment: false, command: helper.path };
    }
    const providerSettings = settings.providers[id];
    const resolved = await resolveCommand(AI_PROVIDER_COMMANDS[id], providerSettings.commandPath, options.locator);
    if (!resolved.ok) return resolved;
    const env = { ...resolved.env };
    const apiKeyInEnvironment = id === 'claude' && ANTHROPIC_KEY_VARIABLES.some(key => Boolean(env[key]));
    if (id === 'claude' && providerSettings.ignoreApiKey) {
      for (const key of ANTHROPIC_KEY_VARIABLES) delete env[key];
    }
    // What the user would recognize: the script an npm shim runs, not the Node binary running it.
    const command = resolved.prefixArgs[0] ?? resolved.executable;
    return { ...resolved, env, apiKeyInEnvironment, command };
  }

  async function resolveLaunch(id: AiProviderId, settings: AiSettings): Promise<ProviderLaunch | { error: string }> {
    const located = await locate(id, settings);
    if (!located.ok) return { error: located.message };
    return { executable: located.executable, prefixArgs: located.prefixArgs, env: located.env, cwd: await prepareWorkspace(id) };
  }

  async function check(id: AiProviderId): Promise<AiProviderStatus> {
    const settings = await options.readSettings();
    const enabled = settings.providers[id].enabled;
    const located = await locate(id, settings);
    if (!located.ok) {
      const phase = located.reason === 'unsupported-shim' ? 'failed' : 'not-installed';
      return { ...emptyStatus(id, enabled), phase, message: located.message, command: located.command ?? null };
    }
    const found = { ...emptyStatus(id, enabled), command: located.command, apiKeyInEnvironment: located.apiKeyInEnvironment };
    // Locating the command runs nothing; only a provider the user turned on is started.
    if (!enabled) return found;
    const probe = await adapters[id].probe({
      executable: located.executable,
      prefixArgs: located.prefixArgs,
      env: located.env,
      cwd: await prepareWorkspace(id),
    });
    return { ...found, ...probe };
  }

  /** Finds a provider, and asks it how it is when the user turned it on. */
  function refresh(id: AiProviderId) {
    const running = refreshes.get(id);
    if (running) return running;
    const task = check(id)
      .catch((error: unknown): AiProviderStatus => ({
        ...emptyStatus(id, false),
        phase: 'failed',
        message: error instanceof Error ? error.message : String(error),
      }))
      .finally(() => refreshes.delete(id));
    refreshes.set(id, task);
    return task;
  }

  async function ask({ provider, prompt, instructions }: AiQuestion, signal: AbortSignal, onDelta: (text: string) => void) {
    const settings = await options.readSettings();
    const { enabled, model } = settings.providers[provider];
    const title = AI_PROVIDER_TITLES[provider];
    if (!enabled) throw new Error(`Turn on ${title} in Settings › AI before using it.`);
    const launch = await resolveLaunch(provider, settings);
    if ('error' in launch) throw new Error(launch.error);
    let text = '';
    await adapters[provider].stream(launch, {
      model,
      system: instructions ? `${instructions} ${NO_TOOLS}` : NO_TOOLS,
      prompt,
      signal,
      onDelta: (delta) => {
        text += delta;
        onDelta(delta);
      },
    });
    if (!text.trim()) throw new Error(`${title} returned no answer. Try again.`);
    return text;
  }

  /** Best effort: a menu opening starts the provider so the first words arrive sooner. */
  async function prewarm(id: AiProviderId) {
    const adapter = adapters[id];
    if (!adapter.prewarm) return;
    const settings = await options.readSettings();
    if (!settings.providers[id].enabled) return;
    const launch = await resolveLaunch(id, settings);
    if ('error' in launch) return;
    await adapter.prewarm(launch).catch(() => undefined);
  }

  /** Called after settings change: a provider switched off must not keep a process running. */
  function applySettings(settings: AiSettings) {
    for (const id of AI_PROVIDER_IDS) {
      if (!settings.providers[id].enabled) adapters[id].dispose?.();
    }
  }

  function dispose() {
    for (const adapter of Object.values(adapters)) adapter.dispose?.();
  }

  return { refresh, ask, prewarm, applySettings, dispose };
}
