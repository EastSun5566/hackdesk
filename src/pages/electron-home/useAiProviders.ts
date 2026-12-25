import { useEffect, useState } from 'react';

import { onAiSettingsChanged, type AiProviderId } from '@/lib/ai';
import { getHackDeskAPI } from '@/lib/electron-api';
import type { AppSettings } from '@/lib/settings';

const isAnyProvider = () => true;

/**
 * The AI providers turned on in Settings › AI, and the one to use: the default when it is on,
 * otherwise the first. Read once, and again whenever Settings › AI saves.
 * `isUsable` leaves out providers a feature cannot work with; pass a stable function.
 */
export function useAiProviders(isUsable: (id: AiProviderId) => boolean = isAnyProvider) {
  const api = getHackDeskAPI();
  const [state, setState] = useState<{ providers: AiProviderId[]; onlyUnusable: boolean; settings: Partial<AppSettings['ai']> | undefined }>({
    providers: [],
    onlyUnusable: false,
    settings: undefined,
  });
  const [providerId, setProviderId] = useState<AiProviderId | null>(null);

  useEffect(() => {
    if (!api?.ai) return undefined;
    const ai = api.ai;
    let generation = 0;
    const load = () => {
      const current = ++generation;
      void Promise.all([ai.listProviders(), api.settings.get()]).then(([statuses, settings]) => {
        if (current !== generation) return;
        const allEnabled = statuses.filter(status => status.enabled).map(status => status.id);
        const enabled = allEnabled.filter(isUsable);
        const preferred = settings.ai?.defaultProvider;
        setState({ providers: enabled, onlyUnusable: allEnabled.length > 0 && enabled.length === 0, settings: settings.ai });
        setProviderId(preferred && enabled.includes(preferred) ? preferred : enabled[0] ?? null);
      }).catch(() => undefined);
    };
    load();
    const unsubscribe = onAiSettingsChanged(load);
    return () => {
      generation += 1;
      unsubscribe();
    };
  }, [api, isUsable]);

  return { providers: state.providers, onlyUnusable: state.onlyUnusable, settings: state.settings, providerId, setProviderId };
}
