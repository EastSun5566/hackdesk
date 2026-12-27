import type { BuiltInPluginApi } from '@hackdesk/plugin/proposed';
import { toast } from '@hackdesk/plugin/ui/proposed';

import type { DictationEvent } from './dictation';
import type { DictationHost } from './extension';
import { TURN_ON_FIRST, type DictationSettingsStore } from './settings';

/** Records for the editor through the plugin's `main.ts`, and tells the user what goes wrong. */
export function createDictationHost(hd: Pick<BuiltInPluginApi, 'commands' | 'proposed'>, settings: Pick<DictationSettingsStore, 'get'>): DictationHost {
  /** Records until it is stopped, then resolves with the transcript; null when cancelled. */
  async function record(id: string, signal: AbortSignal, onEvent: (event: DictationEvent) => void) {
    try {
      return await hd.commands.run('hackdesk.dictation.record', { id }, { signal, onProgress: (event) => onEvent(event as DictationEvent) }) as string | null;
    } catch (error) {
      // Cancelled before the recording began, the command fails. Afterwards it says how it ended.
      if (signal.aborted) return null;
      throw error;
    }
  }

  return {
    start({ onEvent, onDone, onError }) {
      if (!settings.get().enabled) {
        toast.error(TURN_ON_FIRST);
        return null;
      }
      const id = crypto.randomUUID();
      const recording = new AbortController();
      record(id, recording.signal, (event) => {
        if (event.type === 'disconnected') toast.error('The microphone was disconnected, so dictation stopped.');
        else onEvent(event);
      }).then(onDone).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error));
        onError();
      });
      return {
        stop: () => { hd.commands.run('hackdesk.dictation.stop', { id }).catch(() => undefined); },
        cancel: () => recording.abort(),
      };
    },
    shortcutLabel: () => hd.proposed.commands.list().find(({ id }) => id === 'hackdesk.dictation.toggle')?.shortcut ?? '',
  };
}
