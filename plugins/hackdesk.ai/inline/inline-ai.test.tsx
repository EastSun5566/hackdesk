import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { forEachAiProvider, type AiProviderId } from '../ai';
import { defaultAiSettings, openAiSettings, type AiSettings } from '../settings';
import { createInlineAi, type AiInlineServices } from './inline-ai';
import { closeAiInline, getAiInlineState } from './state';

const settingsWith = (providers: AiProviderId[], more: Partial<AiSettings> = {}): AiSettings => ({
  ...defaultAiSettings,
  providers: forEachAiProvider(id => ({ ...defaultAiSettings.providers[id], enabled: providers.includes(id) })),
  ...more,
});

const views: EditorView[] = [];
afterEach(() => {
  act(() => views.splice(0).forEach(view => view.destroy()));
  document.body.innerHTML = '';
});

/** Inline AI with settings the test can change, as Settings would, and a provider that never answers. */
function setup(initial = settingsWith(['claude'])) {
  let stored = initial;
  const listeners = new Set<() => void>();
  const change = (next: AiSettings) => act(() => {
    stored = next;
    listeners.forEach(listener => listener());
  });
  const settings = openAiSettings({
    get: <Value,>(key: string) => stored[key as keyof AiSettings] as Value,
    set: async (key, value) => change({ ...stored, [key]: value }),
    onDidChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
  const ask = vi.fn<AiInlineServices['ask']>(() => new Promise(() => undefined));
  const prepare = vi.fn();
  const ai = createInlineAi({ settings, ask, prepare, getNoteTitle: () => 'Note' });

  const openEditor = (doc = 'Notes') => {
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({ doc, extensions: [ai.extension] }),
    });
    views.push(view);
    act(() => view.focus());
    return view;
  };
  return { ask, prepare, change, openEditor, openMenu: () => act(() => ai.openMenu()), stored: () => stored };
}

const menu = (view: EditorView) => within(view.dom).queryByRole('dialog', { name: 'Ask AI' });
const fix = () => fireEvent.click(screen.getByText('Fix spelling & grammar'));

describe('inline AI', () => {
  it('runs a saved command with its placement and shows commands as Settings has them now', () => {
    const { ask, change, openEditor, openMenu } = setup(settingsWith(['claude'], {
      customCommands: [{ id: crypto.randomUUID(), name: 'To-dos', prompt: 'List the to-dos', delivery: 'insert-below' }],
    }));
    const view = openEditor();
    openMenu();
    fireEvent.click(screen.getByText('To-dos'));
    expect(getAiInlineState(view.state)).toMatchObject({ phase: 'running', delivery: 'insert-below' });
    expect(ask.mock.lastCall![0].prompt).toContain('reply with only the new text to add after it: "List the to-dos"');
    expect(within(view.dom).getByRole('status')).toHaveTextContent('To-dos…');

    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    openMenu();
    expect(screen.getByText('To-dos')).toBeInTheDocument();
    // Also in a menu that is open.
    change(settingsWith(['claude']));
    expect(screen.queryByText('To-dos')).toBeNull();
    expect(screen.getByText('Fix spelling & grammar')).toBeInTheDocument();
  });

  it('picks up a provider turned on in Settings without reopening the note', () => {
    const { change, openEditor, openMenu } = setup(settingsWith([]));
    const view = openEditor();
    expect(openMenu).toThrow('Turn on an AI provider in Settings › AI to use AI in the editor.');
    change(settingsWith(['claude']));
    openMenu();
    expect(menu(view)).toBeInTheDocument();
  });

  it('sends the text around the selection with it, except to Apple Intelligence', () => {
    const { ask, prepare, change, openEditor, openMenu } = setup();
    const view = openEditor('Before. Helo. After.');
    act(() => view.dispatch({ selection: { anchor: 8, head: 13 } }));
    openMenu();
    fix();
    const [{ provider, prompt, instructions }, { signal }] = ask.mock.lastCall!;
    expect(prepare).toHaveBeenCalledExactlyOnceWith('claude');
    expect(provider).toBe('claude');
    expect(instructions).toContain('Only the <selection> may change');
    expect(prompt).toContain('Note title: Note\n\n<before>\nBefore. \n</before>\n<selection>\nHelo.\n</selection>\n<after>\n After.\n</after>');

    expect(signal.aborted).toBe(false);
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    expect(signal.aborted).toBe(true);
    change(settingsWith(['apple']));
    openMenu();
    fix();
    const apple = ask.mock.lastCall![0];
    expect(apple).toMatchObject({ provider: 'apple', prompt: expect.stringContaining('<selection>\nHelo.\n</selection>') });
    expect(apple.prompt).not.toMatch(/<before>|<after>/);
  });

  it('uses the provider picked in the menu until the settings change', () => {
    const { ask, change, openEditor, openMenu } = setup(settingsWith(['claude', 'codex'], { defaultProvider: 'claude' }));
    const view = openEditor();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Provider: Claude. Switch provider' }));
    expect(screen.getByRole('button', { name: 'Provider: Codex. Switch provider' })).toBeInTheDocument();
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    openMenu();
    fix();
    expect(ask.mock.lastCall![0].provider).toBe('codex');

    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    change(settingsWith(['claude', 'codex'], { defaultProvider: 'claude' }));
    openMenu();
    expect(screen.getByRole('button', { name: 'Provider: Claude. Switch provider' })).toBeInTheDocument();
  });

  it('shows the words as they come, and why there is no answer', async () => {
    const { ask, openEditor, openMenu } = setup();
    let fail!: (error: Error) => void;
    ask.mockImplementationOnce((_question, { onProgress }) => {
      onProgress('Hel');
      onProgress('lo');
      return new Promise((_resolve, reject) => { fail = reject; });
    });
    const view = openEditor();
    openMenu();
    fix();
    expect(view.dom.querySelector('.cm-ai-inserted-block')).toHaveTextContent('Hello');
    await act(async () => fail(new Error('Claude is signed out.')));
    expect(within(view.dom).getByRole('alert')).toHaveTextContent('Claude is signed out.');
    expect(view.state.doc.toString()).toBe('Notes');
  });

  it('asks nothing about text that is too long', () => {
    const { ask, openEditor, openMenu } = setup();
    const view = openEditor('x'.repeat(200_001));
    openMenu();
    fix();
    expect(ask).not.toHaveBeenCalled();
    expect(within(view.dom).getByRole('alert')).toHaveTextContent('This text is too long for AI.');
  });

  it('saves a typed request as a command, after those that are there', async () => {
    const saved = { id: crypto.randomUUID(), name: 'To-dos', prompt: 'List the to-dos', delivery: 'insert-below' as const };
    const { ask, openEditor, openMenu, stored } = setup(settingsWith(['claude'], { customCommands: [saved] }));
    ask.mockResolvedValueOnce('Notes, formally');
    openEditor();
    openMenu();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Make it formal' } });
    fireEvent.click(screen.getByText(/Ask AI: Make it formal/));
    fireEvent.click(await screen.findByRole('button', { name: 'Save as command' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(stored().customCommands).toEqual([
      saved,
      { id: expect.any(String), name: 'Make it formal', prompt: 'Make it formal', delivery: 'replace' },
    ]));
  });

  it('gives focus back to the editor only when nothing else has it', () => {
    const { openEditor, openMenu } = setup();
    const view = openEditor();
    openMenu();
    fix();
    const title = document.body.appendChild(document.createElement('input'));
    act(() => title.focus());
    // The session ends under the user, who has moved on to another field.
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    expect(title).toHaveFocus();

    act(() => view.focus());
    openMenu();
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    expect(view.hasFocus).toBe(true);
  });

  it('works on the editor with the focus, and leaves the others alone', async () => {
    const { ask, openEditor, openMenu } = setup();
    const [first, second] = [openEditor('First'), openEditor('Second')];
    openMenu();
    expect(getAiInlineState(second.state)).toMatchObject({ phase: 'menu', original: 'Second' });
    fix();
    act(() => first.focus());
    openMenu();
    expect(menu(first)).toBeInTheDocument();
    expect(menu(second)).toBeNull();
    expect(within(second.dom).getByRole('status')).toBeInTheDocument();

    // A note closed mid-answer stops its CLI, and its menu goes with it.
    const { signal } = ask.mock.lastCall![1];
    const panel = menu(first)!.parentElement!;
    await act(async () => first.destroy());
    expect(panel).toBeEmptyDOMElement();
    expect(signal.aborted).toBe(false);
    act(() => second.destroy());
    expect(signal.aborted).toBe(true);
    expect(openMenu).toThrow('Put the cursor in a note first.');
  });
});
