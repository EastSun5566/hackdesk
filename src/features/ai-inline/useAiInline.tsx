import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

import { buildEditPrompt, EDIT_INSTRUCTIONS } from '../../../plugins/hackdesk.ai/prompts';
import { trackView } from '../../../plugins/hackdesk.editor/attach';
import {
  AI_ACTION_DETAILS,
  MAX_AI_CONTEXT_CHARACTERS,
  MAX_AI_INPUT_CHARACTERS,
  getAiErrorMessage,
  type AiAction,
  type AiDelivery,
  type AiProviderId,
} from '@/lib/ai';
import { getHackDeskAPI } from '@/lib/electron-api';
import type { AiCustomCommand } from '@/lib/settings';
import { useLatest } from '@/lib/use-latest';
import { askAi, prepareAiProvider } from '@/pages/electron-home/ai-plugin';
import { useAiProviders } from '@/pages/electron-home/useAiProviders';

import { AiInlinePanel } from './AiInlinePanel';
import { aiInline, formatAiShortcut, openAiInlineMenu, type AiInlineHost } from './extension';
import {
  appendAiInlineOutput,
  failAiInlineRun,
  finishAiInlineRun,
  getAiInlineState,
  getAiInlineTarget,
  IDLE_AI_INLINE,
  startAiInlineRun,
  type AiInlineState,
} from './state';

export type AiInlineRun = {
  action: AiAction;
  instruction?: string;
  /** Overrides the action's own placement; saved commands choose theirs. */
  delivery?: AiDelivery;
  /** Shown while it runs, such as a saved command's name. */
  label?: string;
  /** Set when the run came from a saved command, so it is not offered for saving again. */
  commandId?: string;
};

type ActiveRequest = { controller: AbortController; session: number };

export type AiInlineController = {
  providers: AiProviderId[];
  providerId: AiProviderId | null;
  setProviderId: (id: AiProviderId) => void;
  translateLanguage: string;
  customCommands: AiCustomCommand[];
  isTeamNote: boolean;
  run: (view: EditorView, request: AiInlineRun) => void;
  retry: (view: EditorView) => void;
  lastRun: AiInlineRun | null;
};

export type AiInline = {
  /** Attaches inline AI to the note's editor. */
  extension: Extension;
  /** Opens the menu on the selection, or on the whole note; false when no provider is on. */
  openMenu: () => boolean;
  /** The menu and the status, drawn in the places the extension makes for them. */
  panel: ReactNode;
};

function isLive(view: EditorView) {
  return view.dom.isConnected;
}

/** Owns inline AI for one note: which providers are on, the running request, and its cancellation. */
export function useAiInline({ noteTitle, isTeamNote }: { noteTitle: string; isTeamNote: boolean }): AiInline | null {
  const api = getHackDeskAPI();
  const { providers, settings, providerId, setProviderId } = useAiProviders();
  const selectionChip = settings?.selectionChip ?? true;
  const translateLanguage = settings?.translateLanguage ?? 'English';
  const customCommands = useMemo(() => settings?.customCommands ?? [], [settings]);
  const [lastRun, setLastRun] = useState<AiInlineRun | null>(null);
  const activeRef = useRef<ActiveRequest | null>(null);
  const noteTitleRef = useLatest(noteTitle);
  const [session, setSession] = useState<AiInlineState>(IDLE_AI_INLINE);
  const [panelPlace, setPanelPlace] = useState<{ dom: HTMLElement; view: EditorView } | null>(null);

  const cancelActive = useCallback(() => {
    const active = activeRef.current;
    activeRef.current = null;
    active?.controller.abort();
  }, []);

  // A note closed mid-answer stops its CLI.
  useEffect(() => cancelActive, [cancelActive]);

  const run = useCallback((view: EditorView, request: AiInlineRun) => {
    const session = getAiInlineState(view.state);
    const delivery = request.delivery ?? AI_ACTION_DETAILS[request.action].delivery;
    if (!providerId || session.phase === 'idle') return;
    if (!session.original.trim()) return;
    if (session.original.length > MAX_AI_INPUT_CHARACTERS) {
      view.dispatch({ effects: [startAiInlineRun.of({ delivery })] });
      view.dispatch({ effects: failAiInlineRun.of({ session: session.session, message: 'This text is too long for AI. Select a shorter part of the note.' }) });
      return;
    }
    cancelActive();
    setLastRun(request);
    const controller = new AbortController();
    activeRef.current = { controller, session: session.session };
    const isCurrent = () => activeRef.current?.controller === controller && isLive(view);
    view.dispatch({ effects: startAiInlineRun.of({ delivery }) });
    // Enter accepts and Escape discards from the editor, so it keeps the keyboard while the answer streams.
    view.focus();
    const { doc } = view.state;
    const prompt = buildEditPrompt({
      action: request.action,
      text: session.original,
      noteTitle: noteTitleRef.current,
      targetLanguage: translateLanguage,
      instruction: request.instruction,
      delivery,
      // Apple's small context window is better spent on the text itself than on what surrounds it.
      context: providerId === 'apple' ? undefined : {
        before: doc.sliceString(Math.max(0, session.from - MAX_AI_CONTEXT_CHARACTERS), session.from),
        after: doc.sliceString(session.to, Math.min(doc.length, session.to + MAX_AI_CONTEXT_CHARACTERS)),
      },
    });
    void askAi({ provider: providerId, instructions: EDIT_INSTRUCTIONS, prompt }, {
      signal: controller.signal,
      onProgress: (text) => {
        if (isCurrent()) view.dispatch({ effects: appendAiInlineOutput.of({ session: session.session, text }) });
      },
    }).then((output) => {
      if (!isCurrent()) return;
      activeRef.current = null;
      view.dispatch({ effects: finishAiInlineRun.of({ session: session.session, output }) });
    }, (error: unknown) => {
      if (!isCurrent()) return;
      activeRef.current = null;
      view.dispatch({ effects: failAiInlineRun.of({ session: session.session, message: getAiErrorMessage(error) }) });
    });
  }, [cancelActive, noteTitleRef, providerId, translateLanguage]);

  const retry = useCallback((view: EditorView) => {
    if (lastRun) run(view, lastRun);
  }, [lastRun, run]);

  const onSessionChange = useCallback((session: AiInlineState, view: EditorView) => {
    const active = activeRef.current;
    // Discarded, edited under, or replaced by a new session: the old answer is no longer wanted.
    if (active && (session.phase === 'idle' || session.session !== active.session)) cancelActive();
    // A panel that held focus took it along when it closed; give it back, but never take it from
    // a field the user moved to while the session ended under them.
    const focusLost = !document.activeElement || document.activeElement === document.body;
    if (session.phase === 'idle' && focusLost && isLive(view)) view.focus();
    if (session.phase === 'menu' && providerId) void prepareAiProvider(providerId).catch(() => undefined);
  }, [cancelActive, providerId]);

  const controller = useMemo<AiInlineController>(() => ({
    providers,
    providerId,
    setProviderId,
    translateLanguage,
    customCommands,
    isTeamNote,
    run,
    retry,
    lastRun,
  }), [customCommands, isTeamNote, lastRun, providerId, providers, retry, run, setProviderId, translateLanguage]);

  // The editor keeps the extension it opened with, which asks for what is current.
  const latest = useLatest({ available: providers.length > 0, selectionChip, onSessionChange });
  const attached = useMemo(() => {
    if (!api) return null;
    const view = trackView();
    const host: AiInlineHost = {
      isAvailable: () => latest.current.available,
      showSelectionChip: () => latest.current.selectionChip,
      shortcutLabel: formatAiShortcut,
      mountPanel: (dom, editor) => setPanelPlace({ dom, view: editor }),
      releasePanel: dom => setPanelPlace(current => (current?.dom === dom ? null : current)),
      onStateChange: (next, editor) => {
        setSession(next);
        latest.current.onSessionChange(next, editor);
      },
    };
    return {
      extension: [view.extension, aiInline(host)],
      openMenu: () => {
        const editor = view.current();
        if (!editor) return false;
        editor.focus();
        return openAiInlineMenu(editor, host, getAiInlineTarget(editor.state));
      },
    };
  }, [api, latest]);

  return useMemo(() => attached && {
    ...attached,
    panel: panelPlace && session.phase !== 'idle'
      ? createPortal(<AiInlinePanel view={panelPlace.view} session={session} controller={controller} />, panelPlace.dom)
      : null,
  }, [attached, controller, panelPlace, session]);
}
