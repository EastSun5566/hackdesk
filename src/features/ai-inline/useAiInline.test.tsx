import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notifyAiSettingsChanged, type AiProviderId } from '@/lib/ai';
import type { AiCustomCommand } from '@/lib/settings';
import { aiSettingsWith, createFakeAi } from '@/test/fake-ai';

import { closeAiInline, getAiInlineState } from './state';
import { useAiInline, type AiInline } from './useAiInline';

/** Settings and AI providers the test can change, as Settings would. */
function installApi(providers: AiProviderId[] = ['claude']) {
  const saved = { providers, customCommands: [] as AiCustomCommand[] };
  const { plugins, ask, cancel, prepare } = createFakeAi();
  const readSettings = vi.fn(async () => ({ ai: aiSettingsWith(saved.providers, { customCommands: saved.customCommands }) }));
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    settings: { get: readSettings },
    plugins,
  } as unknown as typeof window.hackdeskAPI;
  return { saved, ask, cancel, prepare, readSettings };
}

let ai: AiInline;
function Note() {
  ai = useAiInline({ noteTitle: 'Note', isTeamNote: false })!;
  return <>{ai.panel}</>;
}

/** An editor with only inline AI attached, as opening a note creates it. */
function openEditor(doc = 'Notes') {
  let view!: EditorView;
  act(() => {
    view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({ doc, extensions: [ai.extension] }),
    });
  });
  return view;
}

const openMenu = () => {
  let opened = false;
  act(() => { opened = ai.openMenu(); });
  return opened;
};

afterEach(() => {
  delete window.hackdeskAPI;
  document.body.innerHTML = '';
});

describe('useAiInline', () => {
  it('runs a saved command with its placement and reloads commands when Settings saves', async () => {
    const { saved, ask } = installApi();
    saved.customCommands = [{ id: 'c1', name: 'To-dos', prompt: 'List the to-dos', delivery: 'insert-below' }];
    render(<Note />);
    const view = openEditor();
    await waitFor(() => expect(openMenu()).toBe(true));

    fireEvent.click(await screen.findByText('To-dos'));
    expect(getAiInlineState(view.state)).toMatchObject({ phase: 'running', delivery: 'insert-below' });
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(ask.mock.calls[0]![0].prompt).toContain('reply with only the new text to add after it: "List the to-dos"');

    saved.customCommands = [];
    act(() => notifyAiSettingsChanged());
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    openMenu();
    await waitFor(() => expect(screen.queryByText('To-dos')).toBeNull());
    expect(screen.getByText('Fix spelling & grammar')).toBeInTheDocument();
    view.destroy();
  });

  it('picks up a provider turned on in Settings without reopening the note', async () => {
    const api = installApi([]);
    render(<Note />);
    const view = openEditor();
    await waitFor(() => expect(api.readSettings).toHaveBeenCalledOnce());
    expect(openMenu()).toBe(false);

    api.saved.providers = ['claude'];
    act(() => notifyAiSettingsChanged());
    await waitFor(() => expect(openMenu()).toBe(true));
    view.destroy();
  });

  it('sends the text around the selection with it, except to Apple Intelligence', async () => {
    const api = installApi();
    render(<Note />);
    const view = openEditor('Before. Helo. After.');
    act(() => view.dispatch({ selection: { anchor: 8, head: 13 } }));
    const fix = async () => {
      await waitFor(() => expect(openMenu()).toBe(true));
      fireEvent.click(await screen.findByText('Fix spelling & grammar'));
      await waitFor(() => expect(api.ask).toHaveBeenCalled());
      return api.ask.mock.lastCall![0];
    };
    const { provider, prompt, instructions } = await fix();
    expect(api.prepare).toHaveBeenCalledExactlyOnceWith('claude');
    expect(provider).toBe('claude');
    expect(instructions).toContain('Only the <selection> may change');
    expect(prompt).toContain('Note title: Note\n\n<before>\nBefore. \n</before>\n<selection>\nHelo.\n</selection>\n<after>\n After.\n</after>');

    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    expect(api.cancel).toHaveBeenCalledOnce();
    api.saved.providers = ['apple'];
    api.ask.mockClear();
    api.readSettings.mockClear();
    act(() => notifyAiSettingsChanged());
    await waitFor(() => expect(api.readSettings).toHaveBeenCalled());
    await act(async () => undefined);
    const apple = await fix();
    expect(apple).toMatchObject({ provider: 'apple', prompt: expect.stringContaining('<selection>\nHelo.\n</selection>') });
    expect(apple.prompt).not.toMatch(/<before>|<after>/);
    view.destroy();
  });

  it('gives focus back to the editor only when nothing else has it', async () => {
    installApi();
    render(<Note />);
    const view = openEditor();
    await waitFor(() => expect(openMenu()).toBe(true));
    fireEvent.click(await screen.findByText('Fix spelling & grammar'));
    const title = document.body.appendChild(document.createElement('input'));
    act(() => title.focus());
    // The session ends under the user, who has moved on to another field.
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    expect(title).toHaveFocus();

    openMenu();
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    expect(view.hasFocus).toBe(true);
    view.destroy();
  });

  it('starts clean in the next note, whose editor it attaches to', async () => {
    installApi();
    render(<Note />);
    const first = openEditor('First');
    await waitFor(() => expect(openMenu()).toBe(true));
    fireEvent.click(await screen.findByText('Fix spelling & grammar'));
    expect(first.dom.querySelector('.cm-ai-status')).not.toBeEmptyDOMElement();

    // React mounts the next editor before it destroys the last one.
    const second = openEditor('Second');
    act(() => first.destroy());
    expect(screen.queryByRole('dialog', { name: 'Ask AI' })).toBeNull();
    openMenu();
    expect(getAiInlineState(second.state)).toMatchObject({ phase: 'menu', original: 'Second' });
    expect(within(second.dom).getByRole('dialog', { name: 'Ask AI' })).toBeInTheDocument();

    act(() => second.destroy());
    expect(openMenu()).toBe(false);
  });
});
