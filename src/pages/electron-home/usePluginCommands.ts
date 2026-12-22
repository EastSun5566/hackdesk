import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { toast } from '@/components/ui/toast';
import type { CommandRegistry } from '@/core/commands';
import { resolvePluginShortcuts } from '@/core/plugin-keybindings';
import { builtInPlugins } from '@/core/plugins';
import { ELECTRON_ACTIONS, resolveWorkbenchShortcut } from '@/lib/electron-actions';
import type { ShortcutOverrides } from '@/lib/keyboard-shortcuts';

/** Plugin commands for the palette and the keyboard, and a way to run one that reports failures. */
export function usePluginCommands({
  registry = builtInPlugins.commands,
  shortcuts,
  characterShortcutsEnabled,
  platform,
}: {
  registry?: CommandRegistry;
  shortcuts: ShortcutOverrides | undefined;
  characterShortcutsEnabled: boolean;
  platform: string;
}) {
  const commands = useSyncExternalStore(registry.subscribe, registry.list);

  const pluginShortcuts = useMemo(() => resolvePluginShortcuts({
    commandIds: commands.map((command) => command.id),
    keybindings: registry.keybindings(),
    overrides: shortcuts,
    takenShortcuts: ELECTRON_ACTIONS.flatMap((action) => {
      const shortcut = resolveWorkbenchShortcut(action.id, shortcuts, characterShortcutsEnabled);
      return shortcut && shortcut !== 'none' ? [shortcut] : [];
    }),
    platform,
  }), [characterShortcutsEnabled, commands, platform, registry, shortcuts]);

  const run = useCallback((commandId: string) => {
    registry.run(commandId).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : `Could not run ${commandId}.`);
    });
  }, [registry]);

  return { commands, shortcuts: pluginShortcuts, run };
}
