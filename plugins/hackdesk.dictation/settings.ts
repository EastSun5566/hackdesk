import type { PluginApi } from '@hackdesk/plugin';
import { z } from 'zod';

export type DictationSettings = {
  /** Off until the user turns it on in Settings, which is their consent to microphone use. */
  enabled: boolean;
  /** A BCP 47 tag such as zh-TW, or null to follow the system's preferred languages. */
  locale: string | null;
};

export const defaultDictationSettings: DictationSettings = { enabled: false, locale: null };

/** A BCP 47 tag; the recognizer knows which of them it has. */
export const localeSchema = z.string().regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/).max(35);
/** One that is missing or can't be read is its default. */
const settingsSchema = z.object({
  enabled: z.boolean().catch(defaultDictationSettings.enabled),
  locale: localeSchema.nullable().catch(defaultDictationSettings.locale),
});

export const TURN_ON_FIRST = 'Turn on dictation in Settings › Dictation first.';

/** The settings in what the plugin stores. They were `dictation` in `settings.json` before, with the same names. */
export function openDictationSettings(storage: PluginApi['storage']) {
  let known: DictationSettings | null = null;
  storage.onDidChange(() => { known = null; });

  const set = async (changes: Partial<DictationSettings>) => {
    await Promise.all(Object.entries(changes).map(([name, value]) => storage.set(name, value)));
  };
  return {
    /** The same object until something in it changes. */
    get: (): DictationSettings => {
      known ??= settingsSchema.parse({ enabled: storage.get('enabled'), locale: storage.get('locale') });
      return known;
    },
    /** Resolves when the changes are on disk. */
    set,
    reset: () => set(defaultDictationSettings),
    onDidChange: storage.onDidChange,
  };
}

export type DictationSettingsStore = ReturnType<typeof openDictationSettings>;
