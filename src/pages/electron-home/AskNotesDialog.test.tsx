import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NotePassage, NotePassagesInput, NoteSearchScope } from '@/lib/note-index';
import { aiSettingsWith, createFakeAi, receiveAiSettings } from '@/test/fake-ai';

import { AskNotesDialog } from './AskNotesDialog';
import { useAskNotes } from './useAskNotes';

const passage = (noteId: string, title: string, text: string): NotePassage => ({
  note: { kind: 'local', vaultId: 'vault-1', noteId, title, snippet: null },
  text,
});

function installApi({ passages, askNotes }: {
  passages: NotePassage[];
  askNotes: NonNullable<Parameters<typeof createFakeAi>[0]>['ask'];
}) {
  const { plugins, ...ai } = createFakeAi({ ask: askNotes });
  receiveAiSettings(aiSettingsWith(['claude']));
  const api = {
    getRuntimeEnvironment: () => 'electron',
    plugins,
    noteIndex: { findPassages: vi.fn(async (_input: NotePassagesInput) => ({ passages, indexedCount: 3 })) },
  };
  window.hackdeskAPI = api as unknown as typeof window.hackdeskAPI;
  return { ...api, ai };
}

const SCOPE: NoteSearchScope = { type: 'local', vaultId: 'vault-1' };

function Harness({ onOpenNote }: { onOpenNote: (note: NotePassage['note']) => void }) {
  const askNotes = useAskNotes(SCOPE);
  return (
    <>
      <button type="button" onClick={() => askNotes.setOpen(true)}>Open</button>
      <AskNotesDialog askNotes={askNotes} onOpenNote={onOpenNote} />
    </>
  );
}

async function ask(question: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  const box = await screen.findByRole('textbox', { name: 'Question' });
  fireEvent.change(box, { target: { value: question } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

afterEach(() => {
  delete window.hackdeskAPI;
});

describe('useAskNotes', () => {
  it('leaves out Apple Intelligence, even as the default, and says so when nothing else is on', async () => {
    installApi({ passages: [], askNotes: async () => '' });
    receiveAiSettings(aiSettingsWith(['claude', 'apple'], { defaultProvider: 'apple' }));
    const both = renderHook(() => useAskNotes(SCOPE));
    expect(both.result.current).toMatchObject({ providerId: 'claude', providers: ['claude'], available: true, needsAnotherProvider: false });

    act(() => receiveAiSettings(aiSettingsWith(['apple'], { defaultProvider: 'apple' })));
    const onlyApple = renderHook(() => useAskNotes(SCOPE));
    expect(onlyApple.result.current).toMatchObject({ needsAnotherProvider: true, available: false });
  });

  it('asks the provider chosen in the dialog until the settings change', () => {
    installApi({ passages: [], askNotes: async () => '' });
    receiveAiSettings(aiSettingsWith(['codex', 'claude'], { defaultProvider: 'claude' }));
    const { result } = renderHook(() => useAskNotes(SCOPE));
    act(() => result.current.setProviderId('codex'));
    expect(result.current.providerId).toBe('codex');
    act(() => receiveAiSettings(aiSettingsWith(['claude'])));
    expect(result.current.providerId).toBe('claude');
  });
});

describe('AskNotesDialog', () => {
  it('shows the sources, streams a cited answer, and opens a cited note', async () => {
    let answered = () => {};
    const finish = new Promise<void>((resolve) => { answered = resolve; });
    const api = installApi({
      passages: [passage('weekly', '產品週會', '結論：先做離線閱讀。'), passage('plan', 'Plan', 'Offline first.')],
      askNotes: async (_input, onDelta) => {
        onDelta('先做離線閱讀 [1]');
        onDelta('，計畫也這麼寫 [2]。[9]');
        await finish;
        return '先做離線閱讀 [1]，計畫也這麼寫 [2]。[9]';
      },
    });
    const onOpenNote = vi.fn();
    render(<Harness onOpenNote={onOpenNote} />);
    await ask('離線閱讀的結論？');

    // Before the whole answer is there.
    await screen.findByText(/計畫也這麼寫/);
    answered();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    expect(api.noteIndex.findPassages).toHaveBeenCalledWith({ question: '離線閱讀的結論？', scope: SCOPE });
    const [question] = api.ai.ask.mock.calls[0]!;
    expect(question.provider).toBe('claude');
    expect(question.instructions).toContain('Answer only from the text inside <source> tags');
    expect(question.prompt).toMatch(/^<source id="1" title="產品週會">\n結論：先做離線閱讀。\n<\/source>\n<source id="2" title="Plan">\nOffline first\.\n<\/source>\n/);
    expect(question.prompt).toMatch(/Question: 離線閱讀的結論？$/);
    expect(screen.getByRole('list', { name: 'Sources' }).textContent).toContain('產品週會');
    // A number that names no source stays text.
    expect(screen.queryByRole('button', { name: /^Source 9/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Source 2: Plan' }));
    expect(onOpenNote).toHaveBeenCalledWith(expect.objectContaining({ noteId: 'plan' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when no notes match without asking AI, and sends earlier answers with a follow-up', async () => {
    let passages: NotePassage[] = [];
    const api = installApi({ passages, askNotes: async () => 'Offline reading ships first [1].' });
    api.noteIndex.findPassages.mockImplementation(async () => ({ passages, indexedCount: 3 }));
    render(<Harness onOpenNote={vi.fn()} />);

    await ask('Anything about llamas?');
    await screen.findByText('No notes match. HackDesk searched 3 notes in this workspace.');
    expect(api.ai.ask).not.toHaveBeenCalled();

    passages = [passage('plan', 'Plan', 'Offline first.')];
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), { target: { value: 'What ships first?' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Question' }), { key: 'Enter' });
    await screen.findByRole('button', { name: 'Source 1: Plan' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), { target: { value: 'And after that?' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Question' }), { key: 'Enter' });
    await waitFor(() => expect(api.ai.ask).toHaveBeenCalledTimes(2));
    expect(api.ai.ask.mock.calls[1]![0].prompt).toMatch(/^<earlier_question>\nWhat ships first\?\n<\/earlier_question>\n<earlier_answer>\nOffline reading ships first \[1\]\.\n/);
  });

  it('stops a running answer', async () => {
    const api = installApi({ passages: [passage('plan', 'Plan', 'Offline first.')], askNotes: () => new Promise<string>(() => undefined) });
    render(<Harness onOpenNote={vi.fn()} />);
    await ask('What ships first?');
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    });
    expect(api.ai.cancel).toHaveBeenCalledOnce();
    expect(await screen.findByText('Stopped.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});
