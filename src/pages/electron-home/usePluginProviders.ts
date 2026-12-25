import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { setPluginProviders, type PluginProvider } from '@/core/providers/features';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { getPluginNotesQueryKey } from './repository';

const PLUGIN_PROVIDERS_QUERY_KEY = ['electron', 'plugin-providers'] as const;
const NO_PROVIDERS: PluginProvider[] = [];

/** The notes that plugins provide, as they are turned on and off. */
export function usePluginProviders(api: Pick<HackDeskElectronAPI, 'providers'> | undefined) {
  const queryClient = useQueryClient();
  const { data = NO_PROVIDERS, isLoading } = useQuery({
    queryKey: PLUGIN_PROVIDERS_QUERY_KEY,
    queryFn: async () => {
      const providers = await api?.providers.listPlugins?.() ?? NO_PROVIDERS;
      setPluginProviders(providers);
      return providers;
    },
    enabled: !!api,
    staleTime: Infinity,
  });
  useEffect(() => api?.providers.onDidChangePlugins?.((providers) => {
    setPluginProviders(providers);
    queryClient.setQueryData(PLUGIN_PROVIDERS_QUERY_KEY, providers);
    // One that hasn't started is newly on or has new code, which may list other notes.
    for (const { scheme, features } of providers) {
      if (!features) void queryClient.invalidateQueries({ queryKey: getPluginNotesQueryKey(scheme) });
    }
  }), [api, queryClient]);
  return { pluginProviders: data, isLoadingPluginProviders: isLoading };
}
