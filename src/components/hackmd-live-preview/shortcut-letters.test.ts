import { EditorState } from '@codemirror/state';
import { EditorView, keymap, type KeyBinding } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';

import { getShortcutLetters } from './shortcut-letters';

let view: EditorView | null = null;
afterEach(() => { view?.destroy(); view = null; });

function letters(platform: string, bindings: KeyBinding[], { mode = 'standard', loading = false } = {}) {
  view?.destroy();
  view = new EditorView({ parent: document.body, state: EditorState.create({ extensions: keymap.of(bindings) }) });
  view.dom.dataset.editorMode = mode;
  if (loading) view.dom.dataset.editorModeLoading = 'true';
  const used = getShortcutLetters(view, platform);
  return used && [...used].sort().join('');
}

describe('getShortcutLetters', () => {
  it.each(['darwin', 'win32', 'linux'])('gives the letters used with the main modifier alone on %s', (platform) => {
    expect(letters(platform, [{ key: 'Mod-i' }, { key: 'Mod-Shift-l' }, { key: 'Mod-Alt-g' }, { key: 'x' }, { key: 'Mod-k Mod-c' }])).toBe('cik');
  });

  it('reads the key of the platform it runs on', () => {
    const bindings = [{ key: 'Ctrl-d', mac: 'Meta-e', win: 'Ctrl-w' }];
    expect(letters('darwin', bindings)).toBe('e');
    expect(letters('win32', bindings)).toBe('w');
    expect(letters('linux', bindings)).toBe('d');
  });

  it('gives null when any letter may be used', () => {
    expect(letters('darwin', [{ any: () => false }])).toBeNull();
    expect(letters('darwin', [], { loading: true })).toBeNull();
    // Modal modes take Ctrl keys outside the keymap; on macOS the main modifier is ⌘.
    expect(letters('linux', [{ key: 'Mod-i' }], { mode: 'vim' })).toBeNull();
    expect(letters('darwin', [{ key: 'Mod-i' }], { mode: 'vim' })).toBe('i');
  });
});
