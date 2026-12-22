import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import { loadPlugins } from '@/core/plugins';
import { pluginServices as services } from '@/core/plugins.test-utils';

import { usePluginCommands } from './usePluginCommands';

vi.mock('@/components/ui/toast', () => ({
  toast: { error: vi.fn() },
}));

function plugins() {
  return loadPlugins({
    manifests: {
      '/plugins/acme.a/plugin.json': {
        id: 'acme.a',
        version: '0.1.0',
        api: '1',
        title: 'A',
        contributes: {
          commands: [{ id: 'acme.a.new', title: 'New' }, { id: 'acme.a.count', title: 'Count' }],
          // mod+n is New Note's.
          keybindings: [{ command: 'acme.a.new', key: 'mod+n' }, { command: 'acme.a.count', key: 'mod+shift+y' }],
        },
      },
    },
    entries: {
      '/plugins/acme.a/ui.ts': async () => ({
        default: () => {
          throw new Error('acme.a needs a newer HackDesk.');
        },
      }),
    },
  }, { builtIn: false, services });
}

describe('usePluginCommands', () => {
  it('gives plugin commands only keys HackDesk\'s own actions leave free', () => {
    const { commands: registry } = plugins();
    const { result, rerender } = renderHook((shortcuts: Record<string, string> | undefined) => usePluginCommands({
      registry,
      shortcuts,
      characterShortcutsEnabled: true,
      platform: 'darwin',
    }), { initialProps: undefined });

    expect(result.current.commands.map((command) => command.id)).toEqual(['acme.a.new', 'acme.a.count']);
    expect(result.current.shortcuts).toEqual(new Map([['acme.a.count', 'mod+shift+y']]));

    // Once New Note moves to another key, the plugin's default is free.
    rerender({ 'new-note': 'mod+alt+n' });
    expect(result.current.shortcuts).toEqual(new Map([['acme.a.new', 'mod+n'], ['acme.a.count', 'mod+shift+y']]));
  });

  it('shows why a command failed', async () => {
    const { commands: registry } = plugins();
    const { result } = renderHook(() => usePluginCommands({
      registry,
      shortcuts: undefined,
      characterShortcutsEnabled: true,
      platform: 'darwin',
    }));

    act(() => result.current.run('acme.a.count'));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('acme.a needs a newer HackDesk.'));
    // The plugin is turned off, so its commands leave the palette.
    expect(result.current.commands).toEqual([]);
  });
});
