import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PluginSource } from '@/core/plugins';
import type { HackDeskPopupAPI, PopupState } from '@/lib/electron-api';

import { Popup } from './Popup';

const started = vi.hoisted((): string[] => []);
vi.mock('@/core/plugins', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/plugins')>();
  return {
    ...actual,
    createPlugins: (...options: Parameters<typeof actual.createPlugins>) => {
      const plugins = actual.createPlugins(...options);
      return {
        ...plugins,
        add: (sources: PluginSource[]) => {
          started.push(...sources.map(({ folder }) => folder));
          return plugins.add(sources);
        },
      };
    },
  };
});

const PLUGIN = 'hackdesk.quick-hack';
const PIN = `${PLUGIN}.pin`;
/** Where the text was kept before Quick Hack was a plugin. */
const OLD_KEY = 'hackdesk_quick_capture_buffer';

type Options = {
  api?: Partial<HackDeskPopupAPI>;
  state?: Partial<PopupState>;
  keepOpen?: boolean;
  text?: string;
};

/** The real Quick Hack, in a popup window whose main process is this. */
function renderQuickHack({ api: overrides, state, keepOpen, text }: Options = {}) {
  const current: PopupState = { open: true, shortcuts: { [PIN]: 'mod+shift+p' }, ...state };
  const stored: Awaited<ReturnType<HackDeskPopupAPI['readPluginData']>> = { [PLUGIN]: { settings: keepOpen ? { keepOpen } : {}, storage: text ? { text } : {} } };
  let stateListener: (state: PopupState) => void = () => undefined;
  const api = {
    close: vi.fn(async () => undefined),
    createDraft: vi.fn<HackDeskPopupAPI['createDraft']>(async () => ({ accepted: true })),
    getState: vi.fn(async () => current),
    onStateChange: vi.fn((listener: (state: PopupState) => void) => {
      stateListener = listener;
      return () => undefined;
    }),
    readPluginData: vi.fn(async () => stored),
    setPluginData: vi.fn<HackDeskPopupAPI['setPluginData']>(async ({ id, kind, key, value }) => {
      stored[id]![kind][key] = value;
      return { value };
    }),
    onPluginDataChange: vi.fn(() => () => undefined),
    ...overrides,
  } satisfies HackDeskPopupAPI;
  window.hackdeskPopupAPI = api;
  render(
    <MemoryRouter initialEntries={[`/popup/${PLUGIN}.popup`]}>
      <Routes><Route path="/popup/:popupId" element={<Popup />} /></Routes>
    </MemoryRouter>,
  );
  return {
    api,
    /** The text that would be there after a restart. */
    kept: () => stored[PLUGIN]!.storage.text,
    emitState: (next: Partial<PopupState>) => act(() => stateListener({ ...current, ...next })),
  };
}

async function getEditor() {
  const content = await screen.findByLabelText('Quick Hack note');
  const view = EditorView.findFromDOM(content)!;
  return {
    content,
    text: () => view.state.doc.toString(),
    type: (text: string) => act(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length } });
    }),
  };
}

const getPin = () => screen.getByRole('button', { name: 'Pin Quick Hack' });
const pressCapture = () => fireEvent.click(screen.getByRole('button', { name: 'Capture' }));

describe('Quick Hack in its popup', () => {
  afterEach(() => {
    window.localStorage.clear();
    delete window.hackdeskPopupAPI;
  });

  it('starts only its own plugin and the editor', async () => {
    started.length = 0;
    renderQuickHack();
    await getEditor();
    expect(started).toEqual([PLUGIN, 'hackdesk.editor']);
    expect(screen.getByRole('heading', { name: 'Quick Hack' })).toBeInTheDocument();
  });

  it('focuses the editor on mount and whenever the window regains focus', async () => {
    renderQuickHack();
    const { content } = await getEditor();
    const captureButton = screen.getByRole('button', { name: 'Capture' });

    await waitFor(() => expect(content).toHaveFocus());
    captureButton.focus();
    expect(captureButton).toHaveFocus();

    fireEvent.focus(window);

    await waitFor(() => expect(content).toHaveFocus());
  });

  it('keeps each change of the text and starts from it', async () => {
    const { kept } = renderQuickHack({ text: 'Saved locally' });
    const editor = await getEditor();
    expect(editor.text()).toBe('Saved locally');

    editor.type('Updated locally');
    expect(kept()).toBe('Updated locally');
  });

  it('takes over the text an older HackDesk kept, once', async () => {
    window.localStorage.setItem(OLD_KEY, JSON.stringify({ version: 1, content: 'From before' }));
    const { kept } = renderQuickHack();
    expect((await getEditor()).text()).toBe('From before');
    expect(kept()).toBe('From before');
    await waitFor(() => expect(window.localStorage.getItem(OLD_KEY)).toBeNull());
  });

  it('leaves the old text where it is until the new place has it', async () => {
    window.localStorage.setItem(OLD_KEY, JSON.stringify({ version: 1, content: 'From before' }));
    renderQuickHack({ api: { setPluginData: vi.fn(async () => { throw new Error('No space left.'); }) } });
    expect((await getEditor()).text()).toBe('From before');
    expect(window.localStorage.getItem(OLD_KEY)).toContain('From before');
  });

  it('captures with Mod+Enter, then forgets the text and closes', async () => {
    const { api, kept } = renderQuickHack();
    const editor = await getEditor();

    editor.type('  # Captured\nBody  ');
    fireEvent.keyDown(editor.content, { key: 'Enter', ctrlKey: true });

    await waitFor(() => expect(api.createDraft).toHaveBeenCalledWith('  # Captured\nBody  '));
    await waitFor(() => expect(editor.text()).toBe(''));
    expect(kept()).toBeUndefined();
    expect(api.close).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('keeps blank captures in the window and shows an error', async () => {
    const { api } = renderQuickHack();
    const { content } = await getEditor();

    pressCapture();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Write something before capturing.');
    expect(content).toHaveAttribute('aria-invalid', 'true');
    expect(content).toHaveAttribute('aria-describedby', alert.id);
    expect(api.createDraft).not.toHaveBeenCalled();
  });

  it('closes with Escape from any focused control and keeps the text', async () => {
    const { api, kept } = renderQuickHack();
    const editor = await getEditor();

    editor.type('Keep this');
    const captureButton = screen.getByRole('button', { name: 'Capture' });
    captureButton.focus();
    fireEvent.keyDown(captureButton, { key: 'Escape' });

    expect(api.close).toHaveBeenCalledOnce();
    expect(editor.text()).toBe('Keep this');
    expect(kept()).toBe('Keep this');
  });

  // On macOS, the Escape that cancels an input method's composition reaches the page as Escape.
  it('stays open when Escape only cancels an input method composition', async () => {
    const { api } = renderQuickHack();
    await getEditor();

    fireEvent.keyDown(window, { key: 'Escape', isComposing: true });

    expect(api.close).not.toHaveBeenCalled();
  });

  it('keeps the text and says why when HackDesk can’t take it', async () => {
    const { api, kept } = renderQuickHack({
      api: { createDraft: vi.fn(async () => ({ accepted: false as const, error: 'Connect HackMD in Settings first.' })) },
    });
    const editor = await getEditor();

    editor.type('Unsynced capture');
    pressCapture();

    expect(await screen.findByRole('alert')).toHaveTextContent('Connect HackMD in Settings first.');
    expect(editor.text()).toBe('Unsynced capture');
    await waitFor(() => expect(editor.content).toHaveFocus());
    expect(kept()).toBe('Unsynced capture');
    expect(api.close).not.toHaveBeenCalled();
  });

  it('captures a text that can’t be kept', async () => {
    const { api } = renderQuickHack({ api: { setPluginData: vi.fn(async () => { throw new Error('More than 1 MB.'); }) } });
    const editor = await getEditor();
    editor.type('Too long to keep');

    pressCapture();

    await waitFor(() => expect(api.createDraft).toHaveBeenCalledWith('Too long to keep'));
  });

  it('keeps the text when the request itself fails', async () => {
    const { kept } = renderQuickHack({ api: { createDraft: vi.fn(async () => { throw new Error('HackDesk IPC is unavailable.'); }) } });
    const editor = await getEditor();

    editor.type('Recover this capture');
    pressCapture();

    expect(await screen.findByRole('alert')).toHaveTextContent('HackDesk IPC is unavailable.');
    expect(editor.text()).toBe('Recover this capture');
    await waitFor(() => expect(editor.content).toHaveFocus());
    expect(kept()).toBe('Recover this capture');
  });

  it('can be closed while a capture is on its way, which then closes nothing more', async () => {
    let resolveDraft!: (result: { accepted: true }) => void;
    const { api, emitState } = renderQuickHack({
      api: { createDraft: vi.fn(() => new Promise<{ accepted: true }>((resolve) => { resolveDraft = resolve; })) },
    });
    const editor = await getEditor();
    editor.type('Pending capture');
    pressCapture();

    await waitFor(() => expect(editor.content).toHaveAttribute('contenteditable', 'false'));
    expect(screen.getByRole('status')).toHaveTextContent('Capturing…');
    // A second capture while the first is on its way does nothing.
    fireEvent.keyDown(editor.content, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    emitState({ open: false });

    expect(api.close).toHaveBeenCalledOnce();
    expect(api.createDraft).toHaveBeenCalledOnce();
    await act(async () => resolveDraft({ accepted: true }));
    await waitFor(() => expect(editor.text()).toBe(''));
    expect(api.close).toHaveBeenCalledOnce();
  });

  it('pins with the button and the shortcut, and starts each opening from the setting', async () => {
    const { emitState } = renderQuickHack();
    await getEditor();
    const pin = getPin();
    expect(pin).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(pin);
    expect(pin).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(pin).toHaveAttribute('aria-pressed', 'false'));

    fireEvent.click(pin);
    emitState({ open: false });
    emitState({ open: true });
    expect(pin).toHaveAttribute('aria-pressed', 'false');
  });

  it('follows the pin shortcut chosen in Settings, also while open', async () => {
    const { emitState } = renderQuickHack({ state: { shortcuts: { [PIN]: 'mod+alt+k' } } });
    const editor = await getEditor();
    const pin = getPin();
    expect(pin).toHaveAttribute('aria-keyshortcuts', 'Control+Alt+K');
    expect(pin).toHaveAttribute('title', 'Pin to keep open after capture (Ctrl+Alt+K)');

    fireEvent.keyDown(editor.content, { key: 'P', ctrlKey: true, shiftKey: true });
    await act(async () => undefined);
    expect(pin).toHaveAttribute('aria-pressed', 'false');

    // Pressed in the editor, the pin wins over any editor binding on the same keys.
    const reachedEditor = vi.fn();
    editor.content.addEventListener('keydown', reachedEditor);
    fireEvent.keyDown(editor.content, { key: 'k', ctrlKey: true, altKey: true });
    await waitFor(() => expect(pin).toHaveAttribute('aria-pressed', 'true'));
    expect(reachedEditor).not.toHaveBeenCalled();

    emitState({ shortcuts: { [PIN]: 'none' } });
    expect(pin).not.toHaveAttribute('aria-keyshortcuts');
    expect(pin).toHaveAttribute('title', 'Pinned: stays open after capture');
    fireEvent.keyDown(editor.content, { key: 'k', ctrlKey: true, altKey: true });
    await act(async () => undefined);
    expect(pin).toHaveAttribute('aria-pressed', 'true');
  });

  it('clears and stays ready for the next idea after a pinned capture', async () => {
    const { api } = renderQuickHack({ keepOpen: true });
    const editor = await getEditor();
    expect(getPin()).toHaveAttribute('aria-pressed', 'true');

    editor.type('- first idea');
    fireEvent.keyDown(editor.content, { key: 'Enter', ctrlKey: true });

    await waitFor(() => expect(api.createDraft).toHaveBeenCalledWith('- first idea'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Captured'));
    expect(editor.text()).toBe('');
    await waitFor(() => expect(editor.content).toHaveFocus());
    expect(api.close).not.toHaveBeenCalled();

    editor.type('second');
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
