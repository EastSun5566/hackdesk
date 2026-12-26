import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import { AI_PROVIDER_IDS, type AiProviderId } from '@/lib/ai';

import { aiSettings } from './ai-plugin';

/**
 * The AI providers turned on in Settings › AI, and the one to use: the one chosen here until the settings change,
 * otherwise the default when it is on, otherwise the first.
 */
export function useAiProviders() {
  const settings = useSyncExternalStore(aiSettings.onDidChange, aiSettings.get);
  const [chosen, setChosen] = useState<{ id: AiProviderId; settings: typeof settings } | null>(null);
  const { providers, preferred } = useMemo(() => {
    const on = AI_PROVIDER_IDS.filter(id => settings.providers[id].enabled);
    const { defaultProvider } = settings;
    return { providers: on, preferred: defaultProvider && on.includes(defaultProvider) ? defaultProvider : on[0] ?? null };
  }, [settings]);
  const setProviderId = useCallback((id: AiProviderId) => setChosen({ id, settings }), [settings]);

  return { providers, settings, providerId: chosen?.settings === settings ? chosen.id : preferred, setProviderId };
}
