import { vi } from 'vitest';

import type { HackDeskElectronAPI } from '@/lib/electron-api';
import { forEachAiProvider, type AiProviderId, type AiProviderStatus } from '@/lib/ai';
import { defaultSettings, type AiSettings } from '@/lib/settings';

type Question = { provider: AiProviderId; instructions: string; prompt: string };
type Plugins = NonNullable<HackDeskElectronAPI['plugins']>;

/** The `main.ts` of the AI plugin, for the `plugins` of a window's API. A question gets no answer unless `ask` gives one. */
export function createFakeAi({ ask = () => new Promise<string>(() => undefined), check = async () => { throw new Error('No provider.'); } }: {
  ask?: (question: Question, onText: (text: string) => void) => Promise<string>;
  check?: (provider: AiProviderId) => Promise<AiProviderStatus>;
} = {}) {
  const fake = { ask: vi.fn(ask), check: vi.fn(check), cancel: vi.fn(async () => undefined), prepare: vi.fn((_provider: AiProviderId) => undefined) };
  const runInBackground: NonNullable<Plugins['runInBackground']> = async (commandId, args, follow) => {
    if (commandId === 'hackdesk.ai.ask') return fake.ask(args as Question, (text) => follow?.onProgress?.(text));
    if (commandId === 'hackdesk.ai.check') return fake.check((args as Question).provider);
    if (commandId === 'hackdesk.ai.prepare') return fake.prepare((args as Question).provider);
    throw new Error(`${commandId} is not a command of the AI plugin.`);
  };
  return { ...fake, plugins: { runInBackground, cancelRun: fake.cancel } };
}

/** The AI settings with only these providers on. */
export function aiSettingsWith(providers: AiProviderId[], more: Partial<AiSettings> = {}): AiSettings {
  const { ai } = defaultSettings;
  return { ...ai, providers: forEachAiProvider(id => ({ ...ai.providers[id], enabled: providers.includes(id) })), ...more };
}
