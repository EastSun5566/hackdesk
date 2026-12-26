import type { CommandRunOptions } from '@/core/plugin-api-proposed';
import type { AiProviderId, AiProviderStatus } from '@/lib/ai';

import { plugins } from './plugins';

/** Asks an AI provider. Gives the whole answer, and its next words to `onProgress` as they come. */
export async function askAi(
  question: { provider: AiProviderId; instructions: string; prompt: string },
  options: Omit<CommandRunOptions, 'onProgress'> & { onProgress: (text: string) => void },
) {
  return await plugins.runAndFollow('hackdesk.ai.ask', question, options as CommandRunOptions) as string;
}

/** Finds a provider, and asks it how it is when it is on. */
export async function checkAiProvider(provider: AiProviderId) {
  return await plugins.runAnyCommand('hackdesk.ai.check', { provider }) as AiProviderStatus;
}

/** Starts a provider the user is about to ask. */
export async function prepareAiProvider(provider: AiProviderId) {
  await plugins.runAnyCommand('hackdesk.ai.prepare', { provider });
}
