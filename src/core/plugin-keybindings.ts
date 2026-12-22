import { shortcutConfigsOverlap, type ShortcutOverrides } from '@/lib/keyboard-shortcuts';

import type { PluginKeybinding } from './commands';

/**
 * The key each plugin command answers to (RFC 0001, Keys). A key belongs to one command: HackDesk's
 * own actions come first, then the user's bindings for plugin commands, then the plugins' defaults.
 * A command whose key is taken gets none, so the palette never shows a key that runs something else.
 */
export function resolvePluginShortcuts({
  commandIds,
  keybindings,
  overrides,
  takenShortcuts,
  platform,
}: {
  commandIds: readonly string[];
  keybindings: readonly PluginKeybinding[];
  overrides: ShortcutOverrides | undefined;
  /** The keys HackDesk's own actions resolve to now. */
  takenShortcuts: readonly string[];
  platform: string;
}) {
  const resolved = new Map<string, string>();
  const taken = [...takenShortcuts];
  const claim = (commandId: string, shortcut: string) => {
    if (taken.some((other) => shortcutConfigsOverlap(other, shortcut, platform))) return;
    resolved.set(commandId, shortcut);
    taken.push(shortcut);
  };

  for (const commandId of commandIds) {
    const override = overrides?.[commandId];
    if (override !== undefined && override !== 'none') claim(commandId, override);
  }

  for (const { command, key } of keybindings) {
    if (!resolved.has(command) && overrides?.[command] === undefined) claim(command, key);
  }

  return resolved;
}
