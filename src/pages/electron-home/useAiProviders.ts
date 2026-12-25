import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import type { AiProviderId } from '@/lib/ai';

import { getAiProviders } from '../../../plugins/hackdesk.ai/settings';
import { aiSettings } from './ai-plugin';

/**
 * The AI providers turned on in Settings › AI, and the one to use: the one chosen here until the settings change,
 * otherwise the plugin's choice. `isUsable` leaves out providers a feature cannot work with; pass a stable function.
 */
export function useAiProviders(isUsable: (id: AiProviderId) => boolean) {
  const settings = useSyncExternalStore(aiSettings.onDidChange, aiSettings.get);
  const [chosen, setChosen] = useState<{ id: AiProviderId; settings: typeof settings } | null>(null);
  const { preferred, ...found } = useMemo(() => getAiProviders(settings, isUsable), [settings, isUsable]);
  const setProviderId = useCallback((id: AiProviderId) => setChosen({ id, settings }), [settings]);

  return { ...found, providerId: chosen?.settings === settings ? chosen.id : preferred, setProviderId };
}
