import { vi } from 'vitest';

import type { DictationEvent, DictationStatus } from '../../plugins/hackdesk.dictation/dictation';
import type { DictationSettings } from '../../plugins/hackdesk.dictation/settings';
import type { HackDeskElectronAPI } from '@/lib/electron-api';
import { loadPluginData } from '@/pages/electron-home/plugin-data';

type Recording = { id: string };

/** The `main.ts` of the dictation plugin, for the `plugins` of a window's API. A recording has no end unless `record` gives one. */
export function createFakeDictation({ status = async () => { throw new Error('No status.'); }, install = async () => true, record = () => new Promise(() => undefined) }: {
  status?: () => Promise<DictationStatus>;
  install?: (locale: string, onProgress: (fraction: number) => void) => Promise<boolean>;
  record?: (recording: Recording, onEvent: (event: DictationEvent) => void) => Promise<string | null>;
} = {}) {
  const fake = {
    status: vi.fn(status), install: vi.fn(install), record: vi.fn(record),
    stop: vi.fn(async (_id: string) => undefined), removeModel: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined),
  };
  const runInBackground: NonNullable<NonNullable<HackDeskElectronAPI['plugins']>['runInBackground']> = async (commandId, args, follow) => {
    const report = (value: unknown) => follow?.onProgress?.(value);
    switch (commandId) {
      case 'hackdesk.dictation.status': return fake.status();
      case 'hackdesk.dictation.install': return fake.install((args as { locale: string }).locale, report);
      case 'hackdesk.dictation.remove-model': return fake.removeModel();
      case 'hackdesk.dictation.record': return fake.record(args as Recording, report);
      case 'hackdesk.dictation.stop': return fake.stop((args as { id: string }).id);
      default: throw new Error(`${commandId} is not a command of the dictation plugin.`);
    }
  };
  return { ...fake, plugins: { runInBackground, cancelRun: fake.cancel } };
}

/** What plugins keep when the dictation plugin has these settings. */
export const dictationPluginData = (settings: DictationSettings) => ({ 'hackdesk.dictation': { settings: {}, storage: settings } });

/** Gives this window these dictation settings, as another window changing them would. */
export const receiveDictationSettings = (settings: DictationSettings) => loadPluginData(dictationPluginData(settings));
