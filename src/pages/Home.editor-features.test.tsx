import { currentCompletions, startCompletion } from '@codemirror/autocomplete';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { AiProviderId } from '@/lib/ai';
import type { DictationEvent } from '../../plugins/hackdesk.dictation/dictation';
import { createFakeDictation, dictationPluginData } from '@/test/fake-dictation';
import type { ElectronActionId, HackDeskCommandPaletteCommand, HackDeskElectronAPI } from '@/lib/electron-api';
import { aiPluginData, aiSettingsWith, createFakeAi } from '@/test/fake-ai';

import { setBuiltInsOff } from './electron-home/plugins';
import {
  createApi,
  createDeferred,
  createSafeSettings,
  document,
  findRenderedNoteTitle,
  note,
  renderHome,
  useHomeTestLifecycle,
  type HackDeskElectronAPIOverrides,
  type TestApi,
} from './Home.test-utils';

vi.setConfig({ testTimeout: 15_000 });

type UserPluginsAPI = NonNullable<HackDeskElectronAPI['plugins']>;

/** Opens the window, and gives a way to run HackDesk's commands as its menus do. */
async function openHome(overrides: HackDeskElectronAPIOverrides = {}) {
  let runCommand: ((command: HackDeskCommandPaletteCommand) => void) | null = null;
  const api = createApi({
    ...overrides,
    app: {
      ...overrides.app,
      onCommand: vi.fn((handler) => {
        runCommand = handler;
        return () => undefined;
      }),
    },
  });
  renderHome(api);
  await waitFor(() => expect(runCommand).not.toBeNull());
  return (type: ElectronActionId) => act(() => runCommand!({ type }));
}

/** Opens the note in the real editor. */
async function openNote(overrides: HackDeskElectronAPIOverrides = {}) {
  const run = await openHome(overrides);
  await findRenderedNoteTitle();
  const editor = await screen.findByTestId('hackmd-markdown-editor', {}, { timeout: 5_000 });
  await waitFor(() => expect(editor.querySelector('.cm-editor')).not.toBeNull());
  return {
    view: () => EditorView.findFromDOM(screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!)!,
    run,
  };
}

const asPluginsAPI = (plugins: Partial<UserPluginsAPI>) => ({
  ...plugins, open: async () => ({ plugins: [], off: [], safeMode: null }), onDidChange: () => () => undefined,
}) as Partial<UserPluginsAPI> as UserPluginsAPI;

function withAi(providers: AiProviderId[], { plugins } = createFakeAi()): HackDeskElectronAPIOverrides {
  return {
    plugins: asPluginsAPI({ ...plugins, readData: async () => aiPluginData(aiSettingsWith(providers)) }),
  };
}

describe('AI in the open note', () => {
  useHomeTestLifecycle();

  it('asks about the whole note from the command, and stops when the note is edited under it', async () => {
    const ai = createFakeAi();
    const { view, run } = await openNote(withAi(['claude'], ai));
    run('hackdesk.ai.menu');

    const menu = await screen.findByRole('dialog', { name: 'Ask AI' });
    fireEvent.click(within(menu).getByText('Fix spelling & grammar'));
    await waitFor(() => expect(ai.ask).toHaveBeenCalledOnce());
    const { prompt } = ai.ask.mock.calls[0]![0];
    expect(prompt).toContain(`<selection>\n${view().state.doc.toString()}\n</selection>`);
    expect(prompt).toContain(`Note title: ${document.title}\n`);
    expect(screen.queryByRole('dialog', { name: 'Ask AI' })).toBeNull();
    // Its status is drawn in the note.
    expect(await within(view().dom).findByRole('button', { name: /Stop|Cancel|Discard/ })).toBeInTheDocument();

    act(() => view().dispatch({ changes: { from: 1, insert: 'x' } }));
    await waitFor(() => expect(ai.cancel).toHaveBeenCalledOnce());
    expect(within(view().dom).queryByRole('button', { name: /Stop|Cancel|Discard/ })).toBeNull();
  });

  it('retries, copies and discards an answer, and stops the one still coming when the note closes', async () => {
    const answers = ['One', 'Two'];
    const ai = createFakeAi({ ask: async () => answers.shift() ?? await new Promise<string>(() => undefined) });
    const writeClipboardText = vi.fn(async () => undefined);
    const { view, run } = await openNote({ ...withAi(['claude'], ai), app: { writeClipboardText } });
    const text = view().state.doc.toString();
    run('hackdesk.ai.menu');
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Ask AI' })).getByText('Fix spelling & grammar'));
    const result = async () => within(await within(view().dom).findByRole('toolbar', { name: 'AI result' }));
    await result();
    expect(view().dom.querySelector('.cm-ai-inserted')).toHaveTextContent('One');

    fireEvent.click((await result()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(view().dom.querySelector('.cm-ai-inserted')).toHaveTextContent('Two'));
    expect(ai.ask.mock.calls[1]![0]).toEqual(ai.ask.mock.calls[0]![0]);
    fireEvent.click((await result()).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeClipboardText).toHaveBeenCalledExactlyOnceWith('Two'));

    fireEvent.click((await result()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(ai.ask).toHaveBeenCalledTimes(3));
    expect(view().state.doc.toString()).toBe(text);
    expect(ai.cancel).not.toHaveBeenCalled();
    run('close-tab');
    await waitFor(() => expect(ai.cancel).toHaveBeenCalledOnce());
  });

  it('says how to turn AI on when no provider is', async () => {
    const error = vi.spyOn(toast, 'error');
    const { run } = await openNote(withAi([]));
    run('hackdesk.ai.menu');
    await waitFor(() => expect(error).toHaveBeenCalledWith('Turn on an AI provider in Settings › AI to use AI in the editor.'));
    expect(screen.queryByRole('dialog', { name: 'Ask AI' })).toBeNull();
  });

  it('says to open a note when the open one could not be loaded, and does not open later by itself', async () => {
    const error = vi.spyOn(toast, 'error').mockClear();
    const getNote = vi.fn<TestApi['hackmd']['getNote']>(async () => ({ source: 'error', error: 'HackMD is down.' }));
    const run = await openHome({ ...withAi(['claude']), hackmd: { getNote } });
    const retry = await screen.findByRole('button', { name: 'Retry' });
    run('hackdesk.ai.menu');
    await waitFor(() => expect(error).toHaveBeenCalledExactlyOnceWith('Open a note first.'));

    getNote.mockResolvedValue({ source: 'remote', data: document });
    fireEvent.click(retry);
    await screen.findByTestId('hackmd-markdown-editor', {}, { timeout: 5_000 });
    run('hackdesk.ai.menu');
    expect(await screen.findAllByRole('dialog', { name: 'Ask AI' })).toHaveLength(1);
    expect(error).toHaveBeenCalledOnce();
  });
});

describe('Dictation in the open note', () => {
  useHomeTestLifecycle();

  it('starts and stops from the command, and writes the transcript at the cursor', async () => {
    const transcript = createDeferred<string | null>();
    let hear: ((event: DictationEvent) => void) | undefined;
    const { plugins, record, stop } = createFakeDictation({
      record: (_input, onEvent) => {
        hear = onEvent;
        return transcript.promise;
      },
    });
    const { view, run } = await openNote({ plugins: asPluginsAPI({ ...plugins, readData: async () => dictationPluginData({ enabled: true, locale: null }) }) });
    act(() => view().dispatch({ selection: { anchor: view().state.doc.length } }));
    const before = view().state.doc.toString();

    run('hackdesk.dictation.toggle');
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    act(() => hear!({ type: 'ready' }));
    expect(within(view().dom).getByRole('status')).toHaveTextContent('Listening · ⇧⌘D or Enter to insert');

    run('hackdesk.dictation.toggle');
    await waitFor(() => expect(stop).toHaveBeenCalledExactlyOnceWith(record.mock.calls[0]![0].id));
    await act(async () => transcript.resolve('hello there'));
    expect(view().state.doc.toString()).toMatch(/hello there$/);
    expect(view().state.doc.toString().startsWith(before)).toBe(true);
  });

  it('takes its keys before the editor does, and shows the ones that were chosen', async () => {
    const { plugins, record } = createFakeDictation({
      record: (_input, onEvent) => {
        onEvent({ type: 'ready' });
        return new Promise(() => undefined);
      },
    });
    const { view } = await openNote({
      plugins: asPluginsAPI({ ...plugins, readData: async () => dictationPluginData({ enabled: true, locale: null }) }),
      settings: { get: async () => createSafeSettings({ shortcuts: { 'hackdesk.dictation.toggle': 'mod+b' } }) },
    });
    const text = view().state.doc.toString();
    act(() => view().focus());
    // ⌘B makes text bold in the editor.
    fireEvent.keyDown(view().contentDOM, { key: 'b', keyCode: 66, metaKey: true });
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    expect(view().state.doc.toString()).toBe(text);
    expect(within(view().dom).getByRole('status')).toHaveTextContent('Listening · ⌘B or Enter to insert');
  });

  it('records nothing until it is on in Settings, and says so', async () => {
    const error = vi.spyOn(toast, 'error').mockClear();
    const { plugins, record } = createFakeDictation();
    const { view, run } = await openNote({ plugins: asPluginsAPI({ ...plugins, readData: async () => dictationPluginData({ enabled: false, locale: null }) }) });
    run('hackdesk.dictation.toggle');
    await waitFor(() => expect(error).toHaveBeenCalledExactlyOnceWith('Turn on dictation in Settings › Dictation first.'));
    expect(record).not.toHaveBeenCalled();
    expect(within(view().dom).queryByRole('status')).toBeNull();
  });

  it('stops recording when the plugin is turned off', async () => {
    const { plugins, record, cancel } = createFakeDictation();
    const { view, run } = await openNote({ plugins: asPluginsAPI({ ...plugins, readData: async () => dictationPluginData({ enabled: true, locale: null }) }) });
    run('hackdesk.dictation.toggle');
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    try {
      act(() => setBuiltInsOff(['hackdesk.dictation']));
      await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
      expect(within(view().dom).queryByRole('status')).toBeNull();
    } finally {
      act(() => setBuiltInsOff([]));
    }
  });
});

describe('Note links in the open note', () => {
  useHomeTestLifecycle();

  it('suggests the workspace\'s other notes and tags', async () => {
    const other = { ...note, id: 'note-2', shortId: 'zeta', title: 'Zeta plan', tags: ['planning'] };
    const noteIndex = { resolveLink: vi.fn(async () => null) } as unknown as NonNullable<HackDeskElectronAPI['noteIndex']>;
    const { view } = await openNote({
      noteIndex,
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: [note, other] })),
      },
    });
    const suggestions = async (text: string) => {
      act(() => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text }, selection: { anchor: text.length } }));
      act(() => void startCompletion(view()));
      await waitFor(() => expect(currentCompletions(view().state)).not.toEqual([]));
      return currentCompletions(view().state).map(option => option.label);
    };
    expect(await suggestions('[zeta](')).toEqual(['Zeta plan']);
    expect(await suggestions('###### tags: `pl')).toEqual(['planning']);
  });
});
