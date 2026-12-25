import { keymap, type EditorView, type KeyBinding } from '@codemirror/view';

export const isMac = (platform: string) => platform === 'darwin' || platform.toLowerCase().includes('mac');

function keyOn(platform: string, binding: KeyBinding) {
  if (isMac(platform)) return binding.mac ?? binding.key;
  return (platform === 'win32' ? binding.win : binding.linux) ?? binding.key;
}

/** The letters `view` uses with ⌘ (Ctrl on Windows and Linux) and no other modifier; null when it may use any. */
export function getShortcutLetters(view: EditorView, platform: string): ReadonlySet<string> | null {
  const { editorMode, editorModeLoading } = view.dom.dataset;
  if (editorModeLoading === 'true') return null;
  const mac = isMac(platform);
  // Modal modes handle some Ctrl keys themselves, outside the keymap.
  if (!mac && editorMode !== 'standard') return null;
  const letters = new Set<string>();
  for (const binding of view.state.facet(keymap).flat()) {
    if (binding.any) return null; // It could handle any key.
    for (const stroke of keyOn(platform, binding)?.split(' ') ?? []) {
      const parts = stroke.toLowerCase().split('-');
      const primary = parts.includes('mod') || parts.includes(mac ? 'meta' : 'ctrl');
      const additional = parts.some(part => ['shift', 'alt', mac ? 'ctrl' : 'meta'].includes(part));
      if (primary && !additional) letters.add(parts.at(-1)!);
    }
  }
  return letters;
}
