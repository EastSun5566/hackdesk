import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getFeatures } from '@/core/providers/features';
import { registerEditor } from '@/core/editors';
import type { ElectronActionContext } from '@/lib/electron-actions';
import type { ShortcutOverrides } from '@/lib/keyboard-shortcuts';

import { publishEditorLink, publishEditorStatus, clearEditorStatus } from '@/lib/editor-status-store';
import { createFakeEditor } from '@/test/fake-editor';

import { KeyHintBar } from './KeyHintBar';

const actionContext = {
  workspaceProblem: null, workspaceFeatures: getFeatures('hackmd'), noteFeatures: getFeatures('hackmd'), selectedNoteId: 'note-1', noteDirty: false,
  openTabCount: 1, paneCount: 1, activePaneTabCount: 1, activePaneTabsToLeftCount: 0, activePaneTabsToRightCount: 0,
  selectedFolderId: null, canModifySelectedFolder: false, inspectorCollapsed: true, navigatorCollapsed: false,
} as unknown as ElectronActionContext;

const registerTestEditor = (element: HTMLElement | null) => { if (element) registerEditor(element, createFakeEditor()); };

function setup({ shortcuts, characterShortcutsEnabled = true, platform = 'darwin', splitStatusLine = false, ...rest }: {
  shortcuts?: ShortcutOverrides;
  characterShortcutsEnabled?: boolean;
  platform?: string;
  splitStatusLine?: boolean;
  sidebarWidth?: number;
  navigatorCollapsed?: boolean;
  keyHintsVisible?: boolean;
} = {}) {
  const onOpenShortcuts = vi.fn();
  render(
    <>
      <div data-hackdesk-focus="navigator">
        <input name="noteSearch" aria-label="Search notes" />
        <button type="button" role="treeitem">Plan</button>
      </div>
      <div data-hackdesk-focus="editor"><div ref={registerTestEditor}><div role="textbox" tabIndex={0} aria-label="Note" /></div></div>
      <KeyHintBar
        actionContext={actionContext}
        shortcuts={shortcuts}
        platform={platform}
        characterShortcutsEnabled={characterShortcutsEnabled}
        onOpenShortcuts={onOpenShortcuts}
        onRunCommand={vi.fn()}
        splitStatusLine={splitStatusLine}
        {...rest}
      />
    </>,
  );
  return { bar: screen.getByRole('note', { name: 'Keys you can press' }), onOpenShortcuts };
}

afterEach(() => {
  vi.useRealTimers();
  clearEditorStatus();
  publishEditorLink('pointer', null);
  publishEditorLink('cursor', null);
});

describe('KeyHintBar', () => {
  it('shows the keys for where focus is, and follows it', () => {
    const { bar } = setup();
    act(() => screen.getByRole('treeitem').focus());
    expect(bar).toHaveTextContent('Open');
    expect(bar).toHaveTextContent('New note');

    act(() => screen.getByRole('textbox', { name: 'Search notes' }).focus());
    expect(bar).toHaveTextContent('Filter notes');

    act(() => screen.getByRole('textbox', { name: 'Note' }).focus());
    expect(bar).toHaveTextContent('Open note');
    expect(bar).not.toHaveTextContent('New note');
  });

  it('fades while typing in a note, and returns on a pause, the pointer, or a modifier', () => {
    vi.useFakeTimers();
    setup();
    const hints = screen.getByTestId('key-hints');
    const note = screen.getByRole('textbox', { name: 'Note' });
    act(() => note.focus());

    fireEvent.keyDown(note, { key: 'a' });
    expect(hints).toHaveClass('opacity-0');
    expect(screen.getByRole('button', { name: /Shortcuts/ })).toHaveClass('opacity-0');
    act(() => { vi.advanceTimersByTime(1500); });
    expect(hints).not.toHaveClass('opacity-0');

    fireEvent.keyDown(note, { key: 'b' });
    fireEvent.pointerMove(document);
    expect(hints).not.toHaveClass('opacity-0');

    fireEvent.keyDown(note, { key: 'c' });
    fireEvent.keyDown(note, { key: 'Meta', metaKey: true });
    expect(hints).not.toHaveClass('opacity-0');
  });

  it('keeps showing while keys move around outside a note', () => {
    setup();
    const hints = screen.getByTestId('key-hints');
    const row = screen.getByRole('treeitem');
    act(() => row.focus());
    fireEvent.keyDown(row, { key: 'ArrowDown' });
    expect(hints).not.toHaveClass('opacity-0');
  });

  it('shows the default ? shortcut and opens Keyboard Shortcuts', () => {
    const { onOpenShortcuts } = setup();
    const button = screen.getByRole('button', { name: /Shortcuts/ });
    expect(button.querySelector('kbd')).toHaveTextContent('?');
    fireEvent.click(button);
    expect(onOpenShortcuts).toHaveBeenCalledOnce();
  });

  it('in split mode keeps fixed hint text and only shifts emphasis on focus', () => {
    const { bar } = setup({ splitStatusLine: true, sidebarWidth: 280 });
    publishEditorStatus({
      active: true,
      editorMode: 'vim',
      vimMode: 'NORMAL',
      kakouneMode: null,
      line: 1,
      column: 1,
      wordCount: 3,
    });
    act(() => screen.getByRole('treeitem').focus());
    const left = screen.getByTestId('key-hint-half-left');
    const right = screen.getByTestId('key-hint-half-right');
    expect(left).toHaveTextContent('Open');
    expect(left).not.toHaveClass('opacity-50');
    expect(right).toHaveTextContent('Find');
    expect(right).toHaveClass('opacity-50');
    const leftBefore = left.textContent;

    act(() => screen.getByRole('textbox', { name: 'Note' }).focus());
    expect(bar).toHaveAttribute('data-status-emphasis', 'right');
    expect(left).toHaveTextContent('Open');
    expect(left.textContent).toBe(leftBefore);
    expect(left).toHaveClass('opacity-50');
    expect(right).not.toHaveClass('opacity-50');
  });

  it('in split mode hides the left half when the sidebar is collapsed', () => {
    setup({ splitStatusLine: true, sidebarWidth: 280, navigatorCollapsed: true });
    expect(screen.queryByTestId('key-hint-half-left')).toBeNull();
    expect(screen.getByTestId('key-hint-half-right')).toBeTruthy();
  });

  it('tracks sidebar width locally and disconnects its observer', () => {
    let notify: ResizeObserverCallback = () => {};
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { notify = callback; }
      observe = observe;
      disconnect = disconnect;
    });
    const panel = document.createElement('aside');
    panel.id = 'test-sidebar';
    document.body.append(panel);
    let width = 280;
    vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(() => ({ width } as DOMRect));
    let parentRenders = 0;
    function Parent() {
      parentRenders++;
      return <KeyHintBar actionContext={actionContext} shortcuts={undefined} platform="darwin"
        characterShortcutsEnabled onOpenShortcuts={() => {}} onRunCommand={() => {}} splitStatusLine sidebarPanelId={panel.id} />;
    }
    const view = render(<Parent />);
    expect(observe).toHaveBeenCalledWith(panel);
    expect(screen.getByRole('note')).toHaveStyle({ '--status-split': '264px' });
    width = 320;
    act(() => notify([], {} as ResizeObserver));
    expect(screen.getByRole('note')).toHaveStyle({ '--status-split': '304px' });
    expect(parentRenders).toBe(1);
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
    panel.remove();
    vi.unstubAllGlobals();
  });

  it('with the experiment off matches the classic swapping bar', () => {
    const { bar } = setup({ splitStatusLine: false });
    expect(bar).not.toHaveAttribute('data-split-status-line');
    act(() => screen.getByRole('treeitem').focus());
    expect(bar).toHaveTextContent('New note');
    act(() => screen.getByRole('textbox', { name: 'Note' }).focus());
    expect(bar).toHaveTextContent('Open note');
    expect(bar).not.toHaveTextContent('New note');
  });

  it.each([
    { name: 'custom macOS binding', shortcuts: { 'show-keyboard-shortcuts': 'mod+shift+h' }, platform: 'darwin', characterShortcutsEnabled: true, expected: '⇧⌘H' },
    { name: 'custom Windows binding', shortcuts: { 'show-keyboard-shortcuts': 'mod+shift+h' }, platform: 'win32', characterShortcutsEnabled: true, expected: 'Ctrl+Shift+H' },
    { name: 'disabled binding', shortcuts: { 'show-keyboard-shortcuts': 'none' }, characterShortcutsEnabled: true, expected: undefined },
    { name: 'character shortcuts off', shortcuts: undefined, characterShortcutsEnabled: false, expected: undefined },
    { name: 'custom binding with character shortcuts off', shortcuts: { 'show-keyboard-shortcuts': 'mod+shift+h' }, characterShortcutsEnabled: false, expected: '⇧⌘H' },
  ])('keeps the button usable with $name', ({ expected, ...options }) => {
    const { onOpenShortcuts } = setup(options);
    const button = screen.getByRole('button', { name: /Shortcuts/ });
    const badge = button.querySelector('kbd');
    if (expected) expect(badge).toHaveTextContent(expected);
    else expect(badge).toBeNull();
    fireEvent.click(button);
    expect(onOpenShortcuts).toHaveBeenCalledOnce();
  });

  it('over a link in a note, shows where it goes and the click that opens it', () => {
    const { bar } = setup({ platform: 'darwin' });
    act(() => screen.getByRole('textbox', { name: 'Note' }).focus());
    expect(bar).toHaveTextContent('Palette');

    act(() => publishEditorLink('pointer', 'https://example.com/docs'));
    expect(within(bar).getByTestId('editor-link-target')).toHaveTextContent('https://example.com/docs');
    expect(bar).toHaveTextContent('Cmd+Click');
    expect(bar).toHaveTextContent('Open link');
    expect(bar).not.toHaveTextContent('Palette');

    act(() => publishEditorLink('pointer', null));
    expect(within(bar).queryByTestId('editor-link-target')).toBeNull();
    expect(bar).not.toHaveTextContent('Open link');
    expect(bar).toHaveTextContent('Palette');
  });

  it('in split mode shows the link beside the editor status, with Ctrl off macOS', () => {
    publishEditorStatus({ active: true, editorMode: 'standard', vimMode: null, kakouneMode: null, line: 2, column: 5, wordCount: 3 });
    const { bar } = setup({ platform: 'win32', splitStatusLine: true, sidebarWidth: 280 });
    act(() => publishEditorLink('pointer', './B.md'));
    const right = within(bar).getByTestId('key-hint-half-right');
    expect(right).toHaveTextContent('Ln 2, Col 5');
    expect(right).toHaveTextContent('Ctrl+Click');
    expect(within(right).getByTestId('editor-link-target')).toHaveTextContent('./B.md');
    expect(within(bar).getByTestId('key-hint-half-left')).not.toHaveTextContent('Open link');
  });

  it('with the cursor in a link, adds the click that opens it last while Cmd is held alone', () => {
    vi.useFakeTimers();
    const { bar } = setup({ platform: 'darwin' });
    const note = screen.getByRole('textbox', { name: 'Note' });
    act(() => note.focus());
    act(() => publishEditorLink('cursor', 'https://example.com/docs'));
    // Only while the key is held: the cursor alone is no reason to click.
    expect(bar).not.toHaveTextContent('Open link');

    fireEvent.keyDown(note, { key: 'Meta', metaKey: true });
    // A moment first, so a shortcut such as Cmd+S never flashes it.
    act(() => { vi.advanceTimersByTime(250); });
    expect(bar).not.toHaveTextContent('Open link');
    act(() => { vi.advanceTimersByTime(300); });
    const hint = within(bar).getByTestId('editor-caret-link-hint');
    expect(hint).toHaveTextContent('Cmd+ClickOpen link');
    expect(bar).toHaveTextContent('Palette');
    // After the editor's keys, and before where it goes.
    const lastKey = within(bar).getAllByRole('listitem').at(-1)!;
    expect(lastKey.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hint.nextElementSibling).toHaveTextContent('https://example.com/docs');

    // A shortcut while it is held is not a click.
    fireEvent.keyDown(note, { key: 's', metaKey: true });
    expect(bar).not.toHaveTextContent('Open link');
    fireEvent.keyUp(note, { key: 's', metaKey: true });
    act(() => { vi.advanceTimersByTime(300); });
    expect(bar).not.toHaveTextContent('Open link');

    // Shift let go with Cmd still held leaves Cmd alone again.
    fireEvent.keyDown(note, { key: 'Shift', metaKey: true, shiftKey: true });
    fireEvent.keyUp(note, { key: 'Shift', metaKey: true, shiftKey: false });
    act(() => { vi.advanceTimersByTime(300); });
    expect(bar).toHaveTextContent('Open link');
    fireEvent.keyUp(note, { key: 'Meta', metaKey: false });

    fireEvent.keyDown(note, { key: 'Meta', metaKey: true });
    act(() => { vi.advanceTimersByTime(300); });
    expect(bar).toHaveTextContent('Open link');
    // A release the page never saw shows on the next pointer move.
    fireEvent.pointerMove(document, { metaKey: false });
    expect(bar).not.toHaveTextContent('Open link');
    expect(within(bar).queryByTestId('editor-link-target')).toBeNull();

    // Ctrl is no such key on macOS.
    fireEvent.keyDown(note, { key: 'Control', ctrlKey: true });
    act(() => { vi.advanceTimersByTime(300); });
    expect(bar).not.toHaveTextContent('Open link');
  });

  it('with the cursor in a link, adds the Ctrl click last in split mode off macOS', () => {
    vi.useFakeTimers();
    const { bar } = setup({ platform: 'win32', splitStatusLine: true, sidebarWidth: 280 });
    const note = screen.getByRole('textbox', { name: 'Note' });
    act(() => note.focus());
    act(() => publishEditorLink('cursor', './B.md'));
    fireEvent.keyDown(note, { key: 'Control', ctrlKey: true });
    act(() => { vi.advanceTimersByTime(300); });
    const right = within(bar).getByTestId('key-hint-half-right');
    expect(within(right).getByTestId('editor-caret-link-hint')).toHaveTextContent('Ctrl+ClickOpen link');
    expect(within(right).getByTestId('editor-link-target')).toHaveTextContent('./B.md');

    // Focus elsewhere, the editor's cursor is not where the keys go.
    act(() => screen.getByRole('treeitem').focus());
    expect(bar).not.toHaveTextContent('Open link');
  });

  it('with key hints off, names no click for the cursor\'s link', () => {
    vi.useFakeTimers();
    const { bar } = setup({ splitStatusLine: true, sidebarWidth: 280, keyHintsVisible: false });
    const note = screen.getByRole('textbox', { name: 'Note' });
    act(() => note.focus());
    act(() => publishEditorLink('cursor', 'https://example.com/docs'));
    fireEvent.keyDown(note, { key: 'Meta', metaKey: true });
    act(() => { vi.advanceTimersByTime(300); });
    expect(bar).not.toHaveTextContent('Open link');
    expect(within(bar).queryByTestId('editor-link-target')).toBeNull();
  });

  it('with key hints off, still shows where a hovered link goes, without the hint', () => {
    const { bar } = setup({ splitStatusLine: true, sidebarWidth: 280, keyHintsVisible: false });
    act(() => publishEditorLink('pointer', 'https://example.com/docs'));
    expect(within(bar).getByTestId('editor-link-target')).toHaveTextContent('https://example.com/docs');
    expect(bar).not.toHaveTextContent('Open link');
  });
});
