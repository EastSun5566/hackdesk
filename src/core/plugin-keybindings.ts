import { shortcutConfigsOverlap, type ShortcutOverrides } from '@/lib/keyboard-shortcuts';

import type { PluginKeybinding } from './commands';

/**
 * The key each plugin command answers to (RFC 0001, Keys). The user's own binding always wins. A
 * plugin's default yields to any key that is already taken: by a HackDesk action, by a binding the
 * user saved, or by a plugin loaded earlier.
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

  for (const commandId of commandIds) {
    const override = overrides?.[commandId];
    if (override === undefined) continue;
    if (override !== 'none') resolved.set(commandId, override);
    taken.push(override);
  }

  for (const { command, key } of keybindings) {
    if (resolved.has(command) || overrides?.[command] !== undefined) continue;
    if (taken.some((shortcut) => shortcut !== 'none' && shortcutConfigsOverlap(shortcut, key, platform))) continue;
    resolved.set(command, key);
    taken.push(key);
  }

  return resolved;
}
