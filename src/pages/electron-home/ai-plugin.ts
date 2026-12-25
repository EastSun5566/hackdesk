import type { CommandRunOptions } from '@/core/plugin-api-proposed';
import type { AiProviderId } from '@/lib/ai';

import { openAiSettings } from '../../../plugins/hackdesk.ai/settings';
import { pluginData } from './plugin-data';
import { plugins } from './plugins';

const PLUGIN_ID = 'hackdesk.ai';

/** The settings the plugin keeps, for what uses them outside it. */
export const aiSettings = openAiSettings({
  get: <Value,>(key: string) => pluginData.get(PLUGIN_ID, 'storage', key) as Value | undefined,
  set: (key, value) => pluginData.set(PLUGIN_ID, 'storage', key, value),
  onDidChange: (listener) => pluginData.onDidChange(PLUGIN_ID, 'storage', listener),
});

/** Asks an AI provider. Gives the whole answer, and its next words to `onProgress` as they come. */
export async function askAi(
  question: { provider: AiProviderId; instructions: string; prompt: string },
  options: Omit<CommandRunOptions, 'onProgress'> & { onProgress: (text: string) => void },
) {
  return await plugins.runAndFollow('hackdesk.ai.ask', question, options as CommandRunOptions) as string;
}

/** Starts a provider the user is about to ask. */
export async function prepareAiProvider(provider: AiProviderId) {
  await plugins.runAnyCommand('hackdesk.ai.prepare', { provider });
}
