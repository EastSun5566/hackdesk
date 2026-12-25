import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import { AI_PROVIDER_IDS, type AiProviderId } from '@/lib/ai';

import { aiSettings } from './ai-plugin';

const isAnyProvider = () => true;

/**
 * The AI providers turned on in Settings › AI, and the one to use: the one chosen here until the settings change,
 * otherwise the default when it is on, otherwise the first.
 * `isUsable` leaves out providers a feature cannot work with; pass a stable function.
 */
export function useAiProviders(isUsable: (id: AiProviderId) => boolean = isAnyProvider) {
  const settings = useSyncExternalStore(aiSettings.onDidChange, aiSettings.get);
  const [chosen, setChosen] = useState<{ id: AiProviderId; settings: typeof settings } | null>(null);
  const { providers, onlyUnusable, preferred } = useMemo(() => {
    const on = AI_PROVIDER_IDS.filter(id => settings.providers[id].enabled);
    const usable = on.filter(isUsable);
    const { defaultProvider } = settings;
    return {
      providers: usable,
      onlyUnusable: on.length > 0 && usable.length === 0,
      preferred: defaultProvider && usable.includes(defaultProvider) ? defaultProvider : usable[0] ?? null,
    };
  }, [settings, isUsable]);
  const setProviderId = useCallback((id: AiProviderId) => setChosen({ id, settings }), [settings]);

  return { providers, onlyUnusable, settings, providerId: chosen?.settings === settings ? chosen.id : preferred, setProviderId };
}
