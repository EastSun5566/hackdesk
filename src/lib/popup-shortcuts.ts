import {
  isReservedShortcutConfig,
  isValidCustomShortcutConfig,
  parseShortcutConfig,
  recordShortcutFromEvent,
  shortcutConfigsOverlap,
  type ShortcutPlatform,
} from './keyboard-shortcuts';

/**
 * Keys the text field of a popup uses: submit, bold, italic and redo (Ctrl+Y off macOS). Its other
 * bindings may be taken; a popup's own shortcut wins over them, as the person chose it.
 */
const FIELD_SHORTCUTS = ['mod+enter', 'mod+b', 'mod+i', 'mod+y'];

/** Keys a global shortcut can name on every platform: letters, digits, F-keys, Space, arrows, punctuation. */
const GLOBAL_SHORTCUT_KEY = /^(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-4])|space|arrow(?:up|down|left|right)|comma|minus|plus|[.;'/\\[\]=`])$/;

/**
 * Why a shortcut can't be used from any app, or in a popup: reserved by the editor or system, missing
 * Command, Control or Alt, taken by the popup's text field, or a key a global shortcut can't name.
 */
export type PopupShortcutProblem = 'reserved' | 'modifier' | 'field' | 'key';

/** Null for one that can be used. `none` turns the shortcut off. */
export function getPopupShortcutProblem(config: string, { global = false }: { global?: boolean } = {}): PopupShortcutProblem | null {
  const value = config.trim().toLowerCase();
  if (value === 'none') return null;
  if (!isValidCustomShortcutConfig(value)) return isReservedShortcutConfig(value) ? 'reserved' : 'modifier';

  // Shift alone still types, so these need Command, Control or Alt.
  const [shortcut] = parseShortcutConfig(value, 'darwin');
  if (!shortcut || !(shortcut.alt || shortcut.ctrl || shortcut.meta)) return 'modifier';
  if (FIELD_SHORTCUTS.some((kept) => ['darwin', 'win32'].some((platform) => shortcutConfigsOverlap(kept, value, platform)))) return 'field';
  return global && !GLOBAL_SHORTCUT_KEY.test(shortcut.key) ? 'key' : null;
}

/**
 * Records a global shortcut by the physical key where the character would mislead: Shift turns a
 * digit into a symbol (Shift+9 types `(`), and on macOS Option changes letters too (Option+H
 * types ˙). The shortcut belongs to the key.
 */
export function recordGlobalShortcutFromEvent(event: KeyboardEvent, platform: ShortcutPlatform) {
  const recorded = recordShortcutFromEvent(event, platform);
  if (!recorded) return recorded;
  const digit = /^Digit(\d)$/.exec(event.code)?.[1];
  const letter = event.altKey ? /^Key([A-Z])$/.exec(event.code)?.[1] : undefined;
  const physicalKey = digit ?? letter;
  if (!physicalKey) return recorded;
  const parts = recorded.split('+');
  parts[parts.length - 1] = physicalKey.toLowerCase();
  return parts.join('+');
}
