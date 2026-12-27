import { definePlugin } from '@hackdesk/plugin/proposed';

import type { DictationStatus } from './dictation';
import { DictationSettings, type Recognizer } from './DictationSettings';
import { openDictationSettings } from './settings';

export default definePlugin((hd) => {
  const settings = openDictationSettings(hd.storage);
  const recognizer: Recognizer = {
    status: async () => await hd.commands.run('hackdesk.dictation.status') as DictationStatus,
    install: async (locale, { signal, onProgress }) => {
      await hd.commands.run('hackdesk.dictation.install', { locale }, { signal, onProgress: (fraction) => onProgress(fraction as number) });
    },
    removeModel: async () => { await hd.commands.run('hackdesk.dictation.remove-model'); },
  };
  hd.proposed.settings.register('hackdesk.dictation.settings', {
    component: ({ active }) => <DictationSettings active={active} settings={settings} recognizer={recognizer} />,
    reset: settings.reset,
  });
});
