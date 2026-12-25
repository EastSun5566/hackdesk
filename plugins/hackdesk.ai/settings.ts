import type { PluginApi } from '@hackdesk/plugin';
import { z } from 'zod';

import {
  AI_PROVIDER_IDS,
  MAX_AI_COMMAND_NAME_CHARACTERS,
  MAX_AI_COMMAND_PROMPT_CHARACTERS,
  MAX_AI_CUSTOM_COMMANDS,
  MAX_AI_PATH_CHARACTERS,
  MAX_AI_TRANSLATE_LANGUAGE_CHARACTERS,
  forEachAiProvider,
  type AiDelivery,
  type AiProviderId,
} from './ai';

export type AiProviderSettings = {
  /** Off until the user turns it on: the switch is the user's grant to run that CLI. */
  enabled: boolean;
  model: string | null;
  commandPath: string | null;
  /** Claude only: run without ANTHROPIC_API_KEY so the claude.ai sign-in is used. */
  ignoreApiKey: boolean;
};

export type AiCommandDraft = {
  name: string;
  prompt: string;
  delivery: AiDelivery;
};

/** A prompt saved under a name, offered in the ⌘K menu. */
export type AiCustomCommand = AiCommandDraft & { id: string };

export type AiSettings = {
  providers: Record<AiProviderId, AiProviderSettings>;
  defaultProvider: AiProviderId | null;
  /** Shows the "✦ AI" button after selecting text with the mouse. */
  selectionChip: boolean;
  translateLanguage: string;
  customCommands: AiCustomCommand[];
};

const defaultProviderSettings: AiProviderSettings = { enabled: false, model: null, commandPath: null, ignoreApiKey: false };

export const defaultAiSettings: AiSettings = {
  providers: forEachAiProvider(() => defaultProviderSettings),
  defaultProvider: null,
  selectionChip: true,
  translateLanguage: 'English',
  customCommands: [],
};

const providerSchema = z.object({
  enabled: z.boolean().default(false),
  model: z.string().trim().min(1).max(200).nullable().default(null),
  commandPath: z.string().trim().min(1).max(MAX_AI_PATH_CHARACTERS).nullable().default(null),
  ignoreApiKey: z.boolean().default(false),
}).catch(defaultProviderSettings);

const customCommandSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(MAX_AI_COMMAND_NAME_CHARACTERS),
  prompt: z.string().trim().min(1).max(MAX_AI_COMMAND_PROMPT_CHARACTERS),
  delivery: z.enum(['replace', 'insert-below']),
});

/** Leaves out each command that is damaged, and keeps the others. */
const customCommandsSchema = z.array(z.unknown()).transform((items) => {
  const commands = new Map<string, AiCustomCommand>();
  for (const item of items) {
    const { data } = customCommandSchema.safeParse(item);
    if (data && !commands.has(data.id)) commands.set(data.id, data);
  }
  return [...commands.values()].slice(0, MAX_AI_CUSTOM_COMMANDS);
});

/** What each setting can be. One that is missing or can't be read is its default. */
const settingsSchema = z.object({
  providers: z.object(forEachAiProvider(() => providerSchema)).catch(defaultAiSettings.providers),
  defaultProvider: z.enum(AI_PROVIDER_IDS).nullable().catch(defaultAiSettings.defaultProvider),
  selectionChip: z.boolean().catch(defaultAiSettings.selectionChip),
  translateLanguage: z.string().trim().min(1).max(MAX_AI_TRANSLATE_LANGUAGE_CHARACTERS).catch(defaultAiSettings.translateLanguage),
  customCommands: customCommandsSchema.catch(defaultAiSettings.customCommands),
});
const NAMES = Object.keys(defaultAiSettings) as (keyof AiSettings)[];

/**
 * The AI settings in what the plugin stores, each under its own name, so that two windows can change different ones at
 * once. They were `ai` in `settings.json` before, with the same names.
 */
export function openAiSettings(storage: PluginApi['storage']) {
  let known: AiSettings | null = null;
  storage.onDidChange(() => { known = null; });

  /** The same object until something in it changes. */
  const get = (): AiSettings => {
    known ??= settingsSchema.parse(Object.fromEntries(NAMES.map((name) => [name, storage.get(name)])));
    return known;
  };
  const set = async (changes: Partial<AiSettings>) => {
    await Promise.all(Object.entries(changes).map(([name, value]) => storage.set(name, value)));
  };

  return {
    get,
    /** Resolves when the changes are on disk. */
    set,
    /** Changes the custom commands as they are now, which another window or the ⌘K menu may have changed. */
    async changeCommands(change: (commands: AiCustomCommand[]) => AiCustomCommand[]) {
      const customCommands = change(get().customCommands);
      if (customCommands.length > MAX_AI_CUSTOM_COMMANDS) {
        throw new Error(`You can save up to ${MAX_AI_CUSTOM_COMMANDS} AI commands. Delete one in Settings › AI first.`);
      }
      await set({ customCommands });
    },
    reset: () => set(defaultAiSettings),
    onDidChange: storage.onDidChange,
  };
}

const isAnyProvider = () => true;

/**
 * The providers that are on, and the one to use: the default when it is on, otherwise the first.
 * `isUsable` leaves out providers a feature cannot work with.
 */
export function getAiProviders(settings: AiSettings, isUsable: (id: AiProviderId) => boolean = isAnyProvider) {
  const on = AI_PROVIDER_IDS.filter(id => settings.providers[id].enabled);
  const providers = on.filter(isUsable);
  const { defaultProvider } = settings;
  return {
    providers,
    onlyUnusable: on.length > 0 && providers.length === 0,
    preferred: defaultProvider && providers.includes(defaultProvider) ? defaultProvider : providers[0] ?? null,
  };
}

export type AiSettingsStore = ReturnType<typeof openAiSettings>;

export function createAiCustomCommand({ name, prompt, delivery }: AiCommandDraft): AiCustomCommand {
  return { id: crypto.randomUUID(), name: name.trim(), prompt: prompt.trim(), delivery };
}
