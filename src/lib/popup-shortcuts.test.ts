import { describe, expect, it } from 'vitest';

import { toGlobalShortcutAccelerator } from './keyboard-shortcuts';
import { getPopupShortcutProblem, recordGlobalShortcutFromEvent } from './popup-shortcuts';

describe('a shortcut in a popup', () => {
  it('can be `none`, or keys with Command, Control or Alt', () => {
    for (const config of ['mod+shift+p', 'none', 'mod+alt+k', 'ctrl+shift+space', 'alt+f2', 'mod+shift+b']) {
      expect(getPopupShortcutProblem(config)).toBeNull();
    }
  });

  it('can not be keys that would type into the note', () => {
    for (const config of ['k', 'shift+k', 'f2']) expect(getPopupShortcutProblem(config)).toBe('modifier');
  });

  it('can not be keys the system or the text field uses', () => {
    for (const config of ['mod+z', 'mod+1']) expect(getPopupShortcutProblem(config)).toBe('reserved');
    // Ctrl+B is bold off macOS, where `mod` means Ctrl.
    for (const config of ['mod+enter', 'Mod+B', 'mod+i', 'ctrl+b']) expect(getPopupShortcutProblem(config)).toBe('field');
  });
});

describe('a global shortcut', () => {
  const getProblem = (config: string) => getPopupShortcutProblem(config, { global: true });

  it('can be `none`, or keys the system can name', () => {
    for (const config of ['control+alt+h', 'none', 'mod+shift+space', 'ctrl+alt+f12', 'mod+alt+arrowup', 'control+alt+comma', 'mod+ctrl+k']) {
      expect(getProblem(config)).toBeNull();
    }
  });

  it('can not be keys that would take typing from every app, or that the system can not name', () => {
    expect(getProblem('shift+f5')).toBe('modifier');
    expect(getProblem('h')).toBe('modifier');
    expect(getProblem('mod+c')).toBe('reserved');
    expect(getProblem('control+alt+˙')).toBe('key');
    expect(getPopupShortcutProblem('control+alt+˙')).toBeNull();
    expect(getProblem('mod+i')).toBe('field');
  });

  it('becomes an Electron accelerator for the platform', () => {
    expect(toGlobalShortcutAccelerator('control+alt+h', 'darwin')).toBe('Control+Alt+H');
    expect(toGlobalShortcutAccelerator('mod+ctrl+k', 'darwin')).toBe('Command+Control+K');
    expect(toGlobalShortcutAccelerator('mod+shift+space', 'win32')).toBe('Control+Shift+Space');
    expect(toGlobalShortcutAccelerator('control+alt+comma', 'linux')).toBe('Control+Alt+,');
    expect(toGlobalShortcutAccelerator('none', 'darwin')).toBeUndefined();
  });

  it('records the physical key when Shift or Option changes the character', () => {
    const press = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);
    expect(recordGlobalShortcutFromEvent(press({ key: '˙', code: 'KeyH', ctrlKey: true, altKey: true }), 'darwin'))
      .toBe('ctrl+alt+h');
    expect(recordGlobalShortcutFromEvent(press({ key: '¡', code: 'Digit1', metaKey: true, altKey: true }), 'darwin'))
      .toBe('mod+alt+1');
    expect(recordGlobalShortcutFromEvent(press({ key: 'K', code: 'KeyK', metaKey: true, shiftKey: true }), 'darwin'))
      .toBe('mod+shift+k');
    expect(recordGlobalShortcutFromEvent(press({ key: '(', code: 'Digit9', ctrlKey: true, shiftKey: true }), 'win32'))
      .toBe('mod+shift+9');
  });
});
