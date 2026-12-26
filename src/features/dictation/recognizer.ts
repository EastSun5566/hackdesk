import type { DictationEvent } from '../../../plugins/hackdesk.dictation/dictation';
import { openDictationSettings } from '../../../plugins/hackdesk.dictation/settings';
import { getHackDeskAPI } from '@/lib/electron-api';
import { pluginData } from '@/pages/electron-home/plugin-data';
import { runInBackground } from '@/pages/electron-home/run-in-background';

const ID = 'hackdesk.dictation';

/** The settings that the plugin keeps. */
export const dictationSettings = openDictationSettings({
  get: <Value,>(key: string) => pluginData.get(ID, 'storage', key) as Value | undefined,
  set: (key, value) => pluginData.set(ID, 'storage', key, value),
  onDidChange: listener => pluginData.onDidChange(ID, 'storage', listener),
});

/** The `main.ts` of `hackdesk.dictation`, for the editor until its part of dictation is in that plugin too. */
const recognizer = {
  /** Records until `stop`, then resolves with the transcript; null when cancelled. */
  async record(id: string, { signal, onEvent }: { signal: AbortSignal; onEvent: (event: DictationEvent) => void }) {
    try {
      return await runInBackground(`${ID}.record`, { id }, { signal, onProgress: value => onEvent(value as DictationEvent) }) as string | null;
    } catch (error) {
      // Cancelled before the plugin began, a command fails. Afterwards the plugin says how it ended.
      if (signal.aborted) return null;
      throw error;
    }
  },
  stop: async (id: string) => { await runInBackground(`${ID}.stop`, { id }); },
};

/** Null outside the desktop app. */
export const getRecognizer = () => (getHackDeskAPI()?.plugins?.runInBackground ? recognizer : null);
