import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { MAX_ASK_NOTES_HISTORY, MAX_ASK_NOTES_SOURCE_CHARACTERS, canAskNotes, getAiErrorMessage } from '@/lib/ai';
import { getHackDeskAPI } from '@/lib/electron-api';
import type { NotePassage, NoteSearchScope } from '@/lib/note-index';

import { buildNotesPrompt, NOTES_INSTRUCTIONS } from '../../../plugins/hackdesk.ai/prompts';
import { askAi } from './ai-plugin';
import { useAiProviders } from './useAiProviders';

export type AskNotesTurn = {
  requestId: string;
  question: string;
  phase: 'searching' | 'answering' | 'done' | 'no-sources' | 'stopped' | 'error';
  /** The passages the answer may cite; `[1]` is the first. */
  sources: NotePassage[];
  answer: string;
  /** How many notes of the workspace were searched. */
  searched: number;
  error?: string;
};

/**
 * One conversation with the user's notes in the current workspace. Each question finds its own
 * passages, and earlier answers come along so a follow-up can refer to them. Moving to another
 * workspace starts over.
 */
export function useAskNotes(scope: NoteSearchScope | null) {
  const api = getHackDeskAPI();
  const { providers, onlyUnusable, providerId, setProviderId } = useAiProviders(canAskNotes);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<AskNotesTurn[]>([]);
  const turnsRef = useRef(turns);
  useLayoutEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const activeRef = useRef<{ requestId: string; controller: AbortController } | null>(null);

  const update = useCallback((requestId: string, patch: Partial<AskNotesTurn> | ((turn: AskNotesTurn) => Partial<AskNotesTurn>)) => {
    setTurns(current => current.map(turn => (turn.requestId === requestId
      ? { ...turn, ...(typeof patch === 'function' ? patch(turn) : patch) }
      : turn)));
  }, []);

  const stop = useCallback(() => {
    const active = activeRef.current;
    activeRef.current = null;
    if (!active) return;
    active.controller.abort();
    update(active.requestId, turn => (turn.phase === 'searching' || turn.phase === 'answering' ? { phase: 'stopped' } : {}));
  }, [update]);

  const reset = useCallback(() => {
    stop();
    setTurns([]);
  }, [stop]);

  const scopeKey = scope ? JSON.stringify(scope) : null;
  useEffect(() => reset, [reset, scopeKey]);

  const ask = useCallback(async (question: string) => {
    const findPassages = api?.noteIndex?.findPassages;
    if (!question.trim() || !scope || !findPassages || !providerId) return;
    stop();
    const requestId = crypto.randomUUID();
    const controller = new AbortController();
    activeRef.current = { requestId, controller };
    const isCurrent = () => activeRef.current?.requestId === requestId;
    const history = turnsRef.current.filter(turn => turn.phase === 'done').slice(-MAX_ASK_NOTES_HISTORY)
      .map(turn => ({ question: turn.question, answer: turn.answer.slice(0, MAX_ASK_NOTES_SOURCE_CHARACTERS) }));
    setTurns(current => [...current, { requestId, question: question.trim(), phase: 'searching', sources: [], answer: '', searched: 0 }]);

    try {
      const { passages, indexedCount } = await findPassages({ question, scope });
      if (!isCurrent()) return;
      if (!passages.length) {
        activeRef.current = null;
        update(requestId, { phase: 'no-sources', searched: indexedCount });
        return;
      }
      update(requestId, { phase: 'answering', sources: passages, searched: indexedCount });
      const answer = await askAi({
        provider: providerId,
        instructions: NOTES_INSTRUCTIONS,
        prompt: buildNotesPrompt({
          question,
          sources: passages.map(passage => ({ title: passage.note.title, text: passage.text })),
          history,
        }),
      }, {
        signal: controller.signal,
        onProgress: (text) => {
          if (isCurrent()) update(requestId, turn => ({ answer: turn.answer + text }));
        },
      });
      if (!isCurrent()) return;
      activeRef.current = null;
      // The whole answer, which also covers a provider that sent it in one piece.
      update(requestId, { phase: 'done', answer });
    } catch (error) {
      if (!isCurrent()) return;
      activeRef.current = null;
      update(requestId, { phase: 'error', error: getAiErrorMessage(error) });
    }
  }, [api, providerId, scope, stop, update]);

  // Whatever is still running stops with the window.
  useEffect(() => stop, [stop]);

  return {
    open,
    setOpen,
    turns,
    ask,
    stop,
    reset,
    providers,
    providerId,
    setProviderId,
    busy: turns.some(turn => turn.phase === 'searching' || turn.phase === 'answering'),
    /** The only providers turned on cannot take a question's passages. */
    needsAnotherProvider: onlyUnusable,
    available: Boolean(scope && providers.length && api?.noteIndex?.findPassages),
  };
}

export type AskNotes = ReturnType<typeof useAskNotes>;
