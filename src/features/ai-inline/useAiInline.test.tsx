import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notifyAiSettingsChanged, type AiProviderStatus } from '@/lib/ai';
import { defaultSettings, type AiCustomCommand } from '@/lib/settings';

import { closeAiInline, getAiInlineState } from './state';
import { useAiInline, type AiInline } from './useAiInline';

function status(id: AiProviderStatus['id'], enabled: boolean): AiProviderStatus {
  return { id, enabled, phase: 'ready', message: null, version: '1', command: null, plan: null, models: [], usage: null, apiKeyInEnvironment: false };
}

/** Settings and AI providers the test can change, as Settings would. */
function installApi({ enabled = true }: { enabled?: boolean } = {}) {
  const saved = { enabled, customCommands: [] as AiCustomCommand[] };
  const runTurn = vi.fn(() => new Promise<string>(() => undefined));
  const cancelTurn = vi.fn(async () => undefined);
  const listProviders = vi.fn(async () => [status('codex', false), status('claude', saved.enabled)]);
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    settings: { get: vi.fn(async () => ({ ai: { ...defaultSettings.ai, customCommands: saved.customCommands } })) },
    ai: { listProviders, refreshProvider: vi.fn(), runTurn, cancelTurn, prewarm: vi.fn(async () => undefined) },
  } as unknown as typeof window.hackdeskAPI;
  return { saved, runTurn, cancelTurn, listProviders };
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
    const { saved, runTurn } = installApi();
    saved.customCommands = [{ id: 'c1', name: 'To-dos', prompt: 'List the to-dos', delivery: 'insert-below' }];
    render(<Note />);
    const view = openEditor();
    await waitFor(() => expect(openMenu()).toBe(true));

    fireEvent.click(await screen.findByText('To-dos'));
    expect(getAiInlineState(view.state)).toMatchObject({ phase: 'running', delivery: 'insert-below' });
    expect(runTurn).toHaveBeenCalledWith(expect.objectContaining({ action: 'custom', instruction: 'List the to-dos', delivery: 'insert-below' }), expect.any(Function));

    saved.customCommands = [];
    act(() => notifyAiSettingsChanged());
    act(() => view.dispatch({ effects: closeAiInline.of(null) }));
    openMenu();
    await waitFor(() => expect(screen.queryByText('To-dos')).toBeNull());
    expect(screen.getByText('Fix spelling & grammar')).toBeInTheDocument();
    view.destroy();
  });

  it('picks up a provider turned on in Settings without reopening the note', async () => {
    const api = installApi({ enabled: false });
    render(<Note />);
    const view = openEditor();
    await waitFor(() => expect(api.listProviders).toHaveBeenCalledOnce());
    expect(openMenu()).toBe(false);

    api.saved.enabled = true;
    act(() => notifyAiSettingsChanged());
    await waitFor(() => expect(openMenu()).toBe(true));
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
