import { definePlugin } from '@hackdesk/plugin/proposed';

import type { AiProviderId, AiProviderStatus } from './ai';
import { AiSettingsSections } from './AiSettings';
import { openAiSettings } from './settings';

export default definePlugin((hd) => {
  const settings = openAiSettings(hd.storage);
  const check = async (provider: AiProviderId) => await hd.commands.run('hackdesk.ai.check', { provider }) as AiProviderStatus;
  hd.proposed.settings.register('hackdesk.ai.settings', {
    component: ({ active }) => <AiSettingsSections active={active} settings={settings} check={check} />,
    reset: settings.reset,
  });
});
