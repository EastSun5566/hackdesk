import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getFeatures, setPluginProviders, type PluginProvider } from '@/core/providers/features';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { getPluginNotesQueryKey } from './repository';
import { usePluginProviders } from './usePluginProviders';

const box: PluginProvider = { scheme: 'box', title: 'Box', features: null };

describe('usePluginProviders', () => {
  afterEach(() => setPluginProviders([]));

  it('follows the plugins as they are turned on, start and are turned off', async () => {
    let tell: (providers: PluginProvider[]) => void = () => undefined;
    const stop = vi.fn();
    const api = { providers: {
      listPlugins: async () => [box],
      onDidChangePlugins: (callback: typeof tell) => { tell = callback; return stop; },
    } } as unknown as HackDeskElectronAPI;
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result, unmount } = renderHook(() => usePluginProviders(api), { wrapper });
    expect(result.current).toEqual({ pluginProviders: [], isLoadingPluginProviders: true });
    await waitFor(() => expect(result.current).toEqual({ pluginProviders: [box], isLoadingPluginProviders: false }));

    const listKey = [...getPluginNotesQueryKey('box'), 'notes'];
    const isStale = () => client.getQueryState(listKey)?.isInvalidated;
    client.setQueryData(listKey, []);
    // It has started, for the list that was asked for.
    const started = { ...box, features: ['newNotes' as const] };
    act(() => tell([started]));
    await waitFor(() => expect(result.current.pluginProviders).toEqual([started]));
    expect([getFeatures('box'), isStale()]).toEqual([['newNotes'], false]);
    // New code may list other notes.
    act(() => tell([box]));
    expect([getFeatures('box'), isStale()]).toEqual([[], true]);

    act(() => tell([]));
    await waitFor(() => expect(result.current.pluginProviders).toEqual([]));
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  });
});
