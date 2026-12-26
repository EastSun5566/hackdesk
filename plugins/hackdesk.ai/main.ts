import { join } from 'node:path';

import { definePlugin } from '@hackdesk/plugin/main/proposed';

import { AI_PROVIDER_IDS, type AiProviderId } from './ai';
import { locateAppleIntelligence } from './apple-intelligence';
import { createAiService, type AiQuestion } from './service';
import { openAiSettings } from './settings';

/** More than the longest text the app sends, with what goes around it. */
const MAX_CHARACTERS = 250_000;

function readProvider(args: unknown): AiProviderId {
  const { provider } = (args ?? {}) as { provider?: unknown };
  const id = AI_PROVIDER_IDS.find((known) => known === provider);
  if (!id) throw new Error(`provider must be one of ${AI_PROVIDER_IDS.join(', ')}.`);
  return id;
}

function readQuestion(args: unknown): AiQuestion {
  const provider = readProvider(args);
  const { prompt, instructions } = args as { prompt?: unknown; instructions?: unknown };
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('prompt must be text.');
  if (instructions !== undefined && typeof instructions !== 'string') throw new Error('instructions must be text.');
  if (prompt.length + (instructions?.length ?? 0) > MAX_CHARACTERS) throw new Error('This text is too long for AI.');
  return { provider, prompt, instructions };
}

export default definePlugin((hd) => {
  const { app, commands } = hd.proposed;
  const settings = openAiSettings(hd.storage);
  const service = createAiService({
    appVersion: app.version,
    rootPath: join(app.dataFolder, 'ai'),
    getSettings: settings.get,
    locateApple: () => locateAppleIntelligence(app),
  });
  commands.handle('hackdesk.ai.ask', (args, { signal, progress }) => service.ask(readQuestion(args), signal, progress));
  commands.handle('hackdesk.ai.check', (args) => service.refresh(readProvider(args)));
  commands.handle('hackdesk.ai.prepare', (args) => service.prewarm(readProvider(args)));
  settings.onDidChange(service.stopUnused);
  hd.onStop(service.dispose);
});
