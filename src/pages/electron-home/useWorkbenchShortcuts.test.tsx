import { fireEvent, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_NOTE_FINDER_STATE, type NoteFinderState } from '@/lib/electron-note-finder';

import { useWorkbenchShortcuts, type WorkbenchShortcutHandlers } from './useWorkbenchShortcuts';

function createHandlers(overrides: Partial<WorkbenchShortcutHandlers> = {}): WorkbenchShortcutHandlers {
  return {
    activeFinderState: DEFAULT_NOTE_FINDER_STATE,
    closeTransientLayer: vi.fn(() => false),
    handleCreateNote: vi.fn(),
    noteDirty: true,
    platform: 'darwin',
    refreshWorkspace: vi.fn(),
    runAction: vi.fn(),
    selectedFolderId: null,
    setFinderState: vi.fn(),
    setSelectedFolderId: vi.fn(),
    switchWorkspaceAtIndex: vi.fn(() => true),
    ...overrides,
  };
}

describe('useWorkbenchShortcuts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles ? and / only outside editing, with custom keys and disabling respected', () => {
    const handlers = createHandlers();
    const { rerender } = renderHook((props: WorkbenchShortcutHandlers) => useWorkbenchShortcuts(props), { initialProps: handlers });
    fireEvent.keyDown(window, { key: '?', shiftKey: true });
    expect(handlers.runAction).toHaveBeenCalledWith('show-keyboard-shortcuts');
    const input = document.createElement('input'); document.body.append(input);
    vi.mocked(handlers.runAction).mockClear();
    fireEvent.keyDown(input, { key: '?' }); fireEvent.keyDown(input, { key: '/' });
    expect(handlers.runAction).not.toHaveBeenCalled();
    rerender({ ...handlers, characterShortcutsEnabled: false, shortcuts: { 'show-keyboard-shortcuts': 'mod+e' } });
    fireEvent.keyDown(window, { key: '/' }); fireEvent.keyDown(window, { key: '?' });
    expect(handlers.runAction).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'e', metaKey: true });
    expect(handlers.runAction).toHaveBeenCalledWith('show-keyboard-shortcuts');
    input.remove();
  });

  it('leaves a global shortcut to the system, which also runs it', () => {
    const handlers = createHandlers();
    renderHook(() => useWorkbenchShortcuts(handlers));
    const isUnused = fireEvent.keyDown(window, { key: 'h', ctrlKey: true, altKey: true });
    expect(isUnused).toBe(true);
    expect(handlers.runAction).not.toHaveBeenCalled();
  });

  it('releases Ctrl+Tab aliases when next/previous actions are overridden or disabled', () => {
    const handlers = createHandlers({ shortcuts: { 'focus-next-tab': 'none', 'focus-previous-tab': 'mod+e' } });
    renderHook(() => useWorkbenchShortcuts(handlers));
    expect(fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true })).toBe(true);
    expect(handlers.runAction).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'e', metaKey: true });
    expect(handlers.runAction).toHaveBeenCalledWith('focus-previous-tab');
  });

  it('does not swallow half-page keys when no scroll action can run', () => {
    const handlers = createHandlers({ runAction: vi.fn(() => false) });
    renderHook(() => useWorkbenchShortcuts(handlers));
    expect(fireEvent.keyDown(window, { key: 'd', ctrlKey: true })).toBe(true);
    expect(handlers.runAction).toHaveBeenCalledWith('scroll-half-page-down');
  });

  it('takes the key of an unavailable action, so nothing else runs it again', () => {
    const handlers = createHandlers({ runAction: vi.fn(() => 'unavailable' as const) });
    renderHook(() => useWorkbenchShortcuts(handlers));
    expect(fireEvent.keyDown(window, { key: 'ArrowRight', metaKey: true, altKey: true })).toBe(false);
    expect(handlers.runAction).toHaveBeenCalledWith('focus-next-tab');
  });

  it('keeps Cmd+F for in-note search and releases Cmd+Shift+F', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: 'f', metaKey: true });
    const workspaceSearchEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'f',
      metaKey: true,
      shiftKey: true,
    });
    window.dispatchEvent(workspaceSearchEvent);

    expect(handlers.runAction).toHaveBeenCalledOnce();
    expect(handlers.runAction).toHaveBeenCalledWith('find-in-note');
    expect(workspaceSearchEvent.defaultPrevented).toBe(false);
  });

  it('opens the command palette with Cmd+K or Cmd+Shift+P and Quick Open with Cmd+P', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.keyDown(window, { key: 'p', metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'p', metaKey: true });

    expect(vi.mocked(handlers.runAction).mock.calls).toEqual([['hackdesk.palette.show'], ['hackdesk.palette.show'], ['hackdesk.search.quick-open']]);
  });

  it('uses custom shortcut overrides and replaces default aliases', () => {
    const handlers = createHandlers({
      shortcuts: {
        'hackdesk.palette.show': 'mod+e',
        'hackdesk.search.quick-open': 'none',
      },
    });

    renderHook(() => useWorkbenchShortcuts(handlers));
    const defaultPaletteEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'k',
      metaKey: true,
    });
    const disabledQuickOpenEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'p',
      metaKey: true,
    });
    window.dispatchEvent(defaultPaletteEvent);
    window.dispatchEvent(disabledQuickOpenEvent);
    fireEvent.keyDown(window, { key: 'e', metaKey: true });

    expect(defaultPaletteEvent.defaultPrevented).toBe(false);
    expect(disabledQuickOpenEvent.defaultPrevented).toBe(false);
    expect(vi.mocked(handlers.runAction).mock.calls).toEqual([['hackdesk.palette.show']]);
  });

  it('gives a command for the editor its key before the editor, once while it is held', () => {
    const handlers = createHandlers({ platform: 'linux' });
    renderHook(() => useWorkbenchShortcuts(handlers));
    const editor = document.createElement('div');
    editor.dataset.hackdeskFocus = 'editor';
    editor.innerHTML = '<p></p><div role="dialog"><input></div>';
    document.body.append(editor);
    const seen = vi.fn();
    editor.addEventListener('keydown', seen);
    const keys = { key: 'd', keyCode: 68, ctrlKey: true, shiftKey: true };
    const text = editor.querySelector('p')!;
    expect(fireEvent.keyDown(text, keys)).toBe(false);
    expect(fireEvent.keyDown(text, { ...keys, repeat: true })).toBe(false);
    expect(handlers.runAction).toHaveBeenCalledExactlyOnceWith('hackdesk.dictation.toggle');
    expect(seen).not.toHaveBeenCalled();

    // Other keys, those of a word being composed, and those for what is on top of the note are left alone.
    fireEvent.keyDown(text, { ...keys, shiftKey: false });
    fireEvent.keyDown(text, { ...keys, isComposing: true });
    fireEvent.keyDown(editor.querySelector('input')!, keys);
    expect(seen).toHaveBeenCalledTimes(3);
    editor.remove();
  });

  it('uses Ctrl+Shift+P and Ctrl+P on Windows', () => {
    const handlers = createHandlers({ platform: 'win32' });

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true });

    expect(vi.mocked(handlers.runAction).mock.calls).toEqual([['hackdesk.palette.show'], ['hackdesk.search.quick-open']]);
  });

  it('keeps bare Option+B for text input and uses Cmd+B for the sidebar', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    const optionOnlyEvent = new KeyboardEvent('keydown', {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: 'b',
    });
    window.dispatchEvent(optionOnlyEvent);
    fireEvent.keyDown(window, { key: 'b', altKey: true, metaKey: true });
    fireEvent.keyDown(window, { key: 'b', metaKey: true });

    expect(optionOnlyEvent.defaultPrevented).toBe(false);
    expect(handlers.runAction).toHaveBeenCalledOnce();
    expect(handlers.runAction).toHaveBeenCalledWith('toggle-navigator');
  });

  it('leaves macOS Ctrl letter shortcuts available for editor text navigation', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    for (const key of ['b', 'f', 's', 'w', 't', 'k', 'r', 'e']) {
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        key,
      });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(handlers.runAction).not.toHaveBeenCalled();
    expect(handlers.refreshWorkspace).not.toHaveBeenCalled();
  });

  it('focuses the navigator with Cmd+Shift+E and leaves Option region keys available', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: 'e', metaKey: true, shiftKey: true });
    for (const key of ['1', '2', '3', '4']) {
      const event = new KeyboardEvent('keydown', {
        altKey: true,
        bubbles: true,
        cancelable: true,
        key,
      });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(handlers.runAction).toHaveBeenCalledOnce();
    expect(handlers.runAction).toHaveBeenCalledWith('focus-navigator');
  });

  it('leaves Option+I available and lets users assign Option shortcuts manually', () => {
    const handlers = createHandlers({
      shortcuts: {
        'focus-workspace': 'alt+1',
      },
    });

    renderHook(() => useWorkbenchShortcuts(handlers));
    const optionIEvent = new KeyboardEvent('keydown', {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: 'i',
    });
    window.dispatchEvent(optionIEvent);
    fireEvent.keyDown(window, { key: '1', altKey: true });

    expect(optionIEvent.defaultPrevented).toBe(false);
    expect(handlers.runAction).toHaveBeenCalledOnce();
    expect(handlers.runAction).toHaveBeenCalledWith('focus-workspace');
  });

  it('imports markdown with Cmd+O', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: 'o', metaKey: true });

    expect(handlers.runAction).toHaveBeenCalledOnce();
    expect(handlers.runAction).toHaveBeenCalledWith('import-markdown-note');
  });

  it('routes Cmd+bracket navigation shortcuts through actions', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: '[', metaKey: true });
    fireEvent.keyDown(window, { key: ']', metaKey: true });

    expect(handlers.runAction).toHaveBeenNthCalledWith(1, 'navigate-back');
    expect(handlers.runAction).toHaveBeenNthCalledWith(2, 'navigate-forward');
  });

  it('leaves primary modifier plus Option brackets for editor folding', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    const foldEvent = new KeyboardEvent('keydown', {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: '[',
      metaKey: true,
    });
    const unfoldEvent = new KeyboardEvent('keydown', {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: ']',
      metaKey: true,
    });
    window.dispatchEvent(foldEvent);
    window.dispatchEvent(unfoldEvent);

    expect(foldEvent.defaultPrevented).toBe(false);
    expect(unfoldEvent.defaultPrevented).toBe(false);
    expect(handlers.runAction).not.toHaveBeenCalled();
  });

  it('leaves bare Option brackets available for text input', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    const optionNextEvent = new KeyboardEvent('keydown', {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: ']',
    });
    const optionPreviousEvent = new KeyboardEvent('keydown', {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: '[',
    });
    window.dispatchEvent(optionNextEvent);
    window.dispatchEvent(optionPreviousEvent);

    expect(optionNextEvent.defaultPrevented).toBe(false);
    expect(optionPreviousEvent.defaultPrevented).toBe(false);
    expect(handlers.runAction).not.toHaveBeenCalled();
  });

  it('focuses the note filter with slash outside editing and transient surfaces', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: '/' });

    expect(handlers.runAction).toHaveBeenCalledOnce();
    expect(handlers.runAction).toHaveBeenCalledWith('search-notes');
  });

  it('leaves slash available in editors, form controls, and dialogs', () => {
    const handlers = createHandlers();
    const editor = document.createElement('div');
    editor.dataset.hackdeskFocus = 'editor';
    const input = document.createElement('input');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const dialogButton = document.createElement('button');
    dialog.append(dialogButton);
    document.body.append(editor, input);

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(editor, { key: '/' });
    fireEvent.keyDown(input, { key: '/' });
    expect(handlers.runAction).not.toHaveBeenCalled();

    document.body.append(dialog);
    fireEvent.keyDown(dialogButton, { key: '/' });

    expect(handlers.runAction).not.toHaveBeenCalled();
    editor.remove();
    input.remove();
    dialog.remove();
  });

  it('ignores composing and already-handled key events', () => {
    const handlers = createHandlers();
    renderHook(() => useWorkbenchShortcuts(handlers));
    const composingEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: '/',
    });
    const handledEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: '/',
    });
    handledEvent.preventDefault();

    window.dispatchEvent(composingEvent);
    window.dispatchEvent(handledEvent);

    expect(handlers.runAction).not.toHaveBeenCalled();
  });

  it('does not intercept Cmd+D or replace the split pane shortcut', () => {
    const handlers = createHandlers();
    renderHook(() => useWorkbenchShortcuts(handlers));
    const selectNextOccurrenceEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'd',
      metaKey: true,
    });
    window.dispatchEvent(selectNextOccurrenceEvent);
    fireEvent.keyDown(window, { key: '\\', metaKey: true });

    expect(selectNextOccurrenceEvent.defaultPrevented).toBe(false);
    expect(handlers.runAction).toHaveBeenCalledOnce();
    expect(handlers.runAction).toHaveBeenCalledWith('split-pane-right');
  });

  it('keeps tab switching shortcuts separate from pane switching', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true, metaKey: true });
    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true, metaKey: true });
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });

    expect(handlers.runAction).toHaveBeenNthCalledWith(1, 'focus-next-tab');
    expect(handlers.runAction).toHaveBeenNthCalledWith(2, 'focus-previous-tab');
    expect(handlers.runAction).toHaveBeenNthCalledWith(3, 'focus-next-tab');
    expect(handlers.runAction).toHaveBeenNthCalledWith(4, 'focus-previous-tab');
  });

  it('maps Cmd+1 through Cmd+9 to workspace positions', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: '1', metaKey: true });
    fireEvent.keyDown(window, { key: '9', metaKey: true });

    expect(handlers.switchWorkspaceAtIndex).toHaveBeenNthCalledWith(1, 0);
    expect(handlers.switchWorkspaceAtIndex).toHaveBeenNthCalledWith(2, 8);
  });

  it('does not consume a workspace shortcut when that position is unavailable', () => {
    const handlers = createHandlers({ switchWorkspaceAtIndex: vi.fn(() => false) });

    renderHook(() => useWorkbenchShortcuts(handlers));
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: '9',
      metaKey: true,
    });
    window.dispatchEvent(event);

    expect(handlers.switchWorkspaceAtIndex).toHaveBeenCalledWith(8);
    expect(event.defaultPrevented).toBe(false);
  });

  it('leaves macOS Ctrl+number available', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    const ctrlOneEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: '1',
    });
    const ctrlTwoEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: '2',
    });
    window.dispatchEvent(ctrlOneEvent);
    window.dispatchEvent(ctrlTwoEvent);

    expect(ctrlOneEvent.defaultPrevented).toBe(false);
    expect(ctrlTwoEvent.defaultPrevented).toBe(false);
    expect(handlers.switchWorkspaceAtIndex).not.toHaveBeenCalled();
  });

  it('creates notes with Cmd+N but leaves Ctrl+N for editor navigation conventions', () => {
    const handlers = createHandlers();

    renderHook(() => useWorkbenchShortcuts(handlers));
    const ctrlNEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: 'n',
    });
    window.dispatchEvent(ctrlNEvent);
    fireEvent.keyDown(window, { key: 'n', metaKey: true });

    expect(ctrlNEvent.defaultPrevented).toBe(false);
    expect(handlers.handleCreateNote).toHaveBeenCalledOnce();
  });

  it('uses Ctrl as the primary app shortcut modifier on Windows and Linux', () => {
    const handlers = createHandlers({ platform: 'win32' });

    renderHook(() => useWorkbenchShortcuts(handlers));
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    fireEvent.keyDown(window, { key: '1', ctrlKey: true });
    fireEvent.keyDown(window, { key: '2', ctrlKey: true });

    expect(handlers.runAction).toHaveBeenNthCalledWith(1, 'find-in-note');
    expect(handlers.runAction).toHaveBeenNthCalledWith(2, 'toggle-navigator');
    expect(handlers.runAction).toHaveBeenNthCalledWith(3, 'save-note');
    expect(handlers.switchWorkspaceAtIndex).toHaveBeenNthCalledWith(1, 0);
    expect(handlers.switchWorkspaceAtIndex).toHaveBeenNthCalledWith(2, 1);
  });

  it('clears finder query, filters, and selected folder with Escape outside editor zones', () => {
    const setFinderState = vi.fn((updater: NoteFinderState | ((current: NoteFinderState) => NoteFinderState)) => (
      typeof updater === 'function' ? updater({
        ...DEFAULT_NOTE_FINDER_STATE,
        query: 'draft',
        tagFilters: ['work'],
      }) : updater
    ));
    const setSelectedFolderId = vi.fn();
    const { rerender } = renderHook((props: WorkbenchShortcutHandlers) => useWorkbenchShortcuts(props), {
      initialProps: createHandlers({
        activeFinderState: { ...DEFAULT_NOTE_FINDER_STATE, query: 'draft' },
        setFinderState,
        setSelectedFolderId,
        selectedFolderId: 'folder-1',
      }),
    });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(setFinderState).toHaveBeenCalledOnce();
    expect(setFinderState.mock.results[0]?.value).toMatchObject({ query: '' });
    expect(setSelectedFolderId).not.toHaveBeenCalled();

    setFinderState.mockClear();
    rerender(createHandlers({
      activeFinderState: { ...DEFAULT_NOTE_FINDER_STATE, tagFilters: ['work'] },
      setFinderState,
      setSelectedFolderId,
      selectedFolderId: 'folder-1',
    }));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(setFinderState).toHaveBeenCalledOnce();
    expect(setFinderState.mock.results[0]?.value).toMatchObject({ tagFilters: [] });
    expect(setSelectedFolderId).not.toHaveBeenCalled();

    setFinderState.mockClear();
    rerender(createHandlers({
      setFinderState,
      setSelectedFolderId,
      selectedFolderId: 'folder-1',
    }));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(setSelectedFolderId).toHaveBeenCalledWith(null);
  });

  it('opens the leader menu with Space where Space is not typed or used to press something', () => {
    const openLeaderMenu = vi.fn();
    const handlers = createHandlers({ openLeaderMenu });
    const { rerender } = renderHook((props: WorkbenchShortcutHandlers) => useWorkbenchShortcuts(props), { initialProps: handlers });
    document.body.innerHTML = '<button role="treeitem">Plan</button><button>Refresh</button><input aria-label="Search"><div data-hackdesk-focus="editor"><div contenteditable="true">Note</div></div>';
    const press = (target: Element) => fireEvent.keyDown(target, { key: ' ' });

    expect(press(document.querySelector('[role="treeitem"]')!)).toBe(false);
    expect(openLeaderMenu).toHaveBeenCalledOnce();

    // A button, a field and the editor keep Space.
    press(document.querySelector('button:not([role])')!);
    press(document.querySelector('input')!);
    press(document.querySelector('[contenteditable]')!);
    fireEvent.keyDown(document.querySelector('[role="treeitem"]')!, { key: ' ', shiftKey: true });
    expect(openLeaderMenu).toHaveBeenCalledOnce();

    rerender({ ...handlers, characterShortcutsEnabled: false });
    press(document.querySelector('[role="treeitem"]')!);
    expect(openLeaderMenu).toHaveBeenCalledOnce();
    document.body.innerHTML = '';
  });

  it('opens the leader menu with ⌘J anywhere, including the editor', () => {
    const runAction = vi.fn(() => true);
    renderHook(() => useWorkbenchShortcuts(createHandlers({ runAction })));
    document.body.innerHTML = '<div data-hackdesk-focus="editor"><div contenteditable="true">Note</div></div>';
    fireEvent.keyDown(document.querySelector('[contenteditable]')!, { key: 'j', metaKey: true });
    expect(runAction).toHaveBeenCalledWith('open-leader-menu');
    document.body.innerHTML = '';
  });
});
