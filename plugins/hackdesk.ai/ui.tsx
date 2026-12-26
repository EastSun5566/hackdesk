import { definePlugin } from '@hackdesk/plugin/proposed';

import type { EditorApi } from '../hackdesk.editor/api';
import type { AiProviderId, AiProviderStatus } from './ai';
import { AiSettingsSections } from './AiSettings';
import { createInlineAi } from './inline/inline-ai';
import { openAiSettings } from './settings';

export default definePlugin((hd) => {
  const settings = openAiSettings(hd.storage);
  const check = async (provider: AiProviderId) => await hd.commands.run('hackdesk.ai.check', { provider }) as AiProviderStatus;
  hd.proposed.settings.register('hackdesk.ai.settings', {
    component: ({ active }) => <AiSettingsSections active={active} settings={settings} check={check} />,
    reset: settings.reset,
  });

  const inline = createInlineAi({
    settings,
    ask: async (question, { signal, onProgress }) => (
      await hd.commands.run('hackdesk.ai.ask', question, { signal, onProgress: (text) => onProgress(text as string) }) as string
    ),
    // Asking says what is wrong when it can't start.
    prepare: (provider) => { hd.commands.run('hackdesk.ai.prepare', { provider }).catch(() => undefined); },
    getNoteTitle: () => hd.documents.active()?.title,
  });
  const editor = hd.plugins.get<EditorApi>('hackdesk.editor');
  editor.addExtension(inline.extension);
  hd.commands.handle('hackdesk.ai.menu', () => inline.openMenu(editor.focusedView()));
});
