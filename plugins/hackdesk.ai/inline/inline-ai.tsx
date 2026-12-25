import { createRoot, type Root } from 'react-dom/client';
import { ViewPlugin, type EditorView } from '@codemirror/view';

import {
  AI_ACTION_DETAILS,
  MAX_AI_CONTEXT_CHARACTERS,
  MAX_AI_INPUT_CHARACTERS,
  type AiAction,
  type AiDelivery,
  type AiProviderId,
} from '../ai';
import { errorMessage } from '../error-message';
import { buildEditPrompt, EDIT_INSTRUCTIONS } from '../prompts';
import { createAiCustomCommand, getAiProviders, type AiCommandDraft, type AiCustomCommand, type AiSettings, type AiSettingsStore } from '../settings';
import { AiInlinePanel } from './AiInlinePanel';
import { aiInline, formatAiShortcut, openAiInlineMenu, type AiInlineHost } from './extension';
import {
  appendAiInlineOutput,
  failAiInlineRun,
  finishAiInlineRun,
  getAiInlineState,
  getAiInlineTarget,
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

export type AiInlineController = {
  providers: AiProviderId[];
  providerId: AiProviderId | null;
  setProviderId: (id: AiProviderId) => void;
  translateLanguage: string;
  customCommands: AiCustomCommand[];
  saveCommand: (draft: AiCommandDraft) => Promise<void>;
  run: (view: EditorView, request: AiInlineRun) => void;
  retry: (view: EditorView) => void;
  lastRun: AiInlineRun | null;
};

export type AiInlineServices = {
  settings: AiSettingsStore;
  /** Gives the whole answer, and its next words to `onProgress` as they come. */
  ask: (
    question: { provider: AiProviderId; instructions: string; prompt: string },
    options: { signal: AbortSignal; onProgress: (text: string) => void },
  ) => Promise<string>;
  /** Starts a provider the user is about to ask. */
  prepare: (provider: AiProviderId) => void;
  /** The title of the note the user is in. */
  getNoteTitle: () => string | undefined;
};

/** Inline AI in one open editor. */
type InlineEditor = {
  /** The answer that is still coming. */
  active: { controller: AbortController; session: number } | null;
  lastRun: AiInlineRun | null;
  /** The menu or the status on screen. */
  panel: { dom: HTMLElement; root: Root } | null;
};

function isLive(view: EditorView) {
  return view.dom.isConnected;
}

/** Inline AI for every open editor: which providers are on, the answers that are coming, and ending those no longer wanted. */
export function createInlineAi({ settings, ask, prepare, getNoteTitle }: AiInlineServices) {
  const editors = new Map<EditorView, InlineEditor>();
  /** The provider picked in the menu, until the settings change. */
  let chosen: { id: AiProviderId; settings: AiSettings } | null = null;

  function getProviders() {
    const current = settings.get();
    const { providers, preferred } = getAiProviders(current);
    return { providers, providerId: chosen?.settings === current ? chosen.id : preferred };
  }

  function draw(view: EditorView) {
    const editor = editors.get(view);
    if (!editor?.panel) return;
    const { translateLanguage, customCommands } = settings.get();
    editor.panel.root.render(
      <AiInlinePanel
        view={view}
        session={getAiInlineState(view.state)}
        controller={{ ...getProviders(), setProviderId, translateLanguage, customCommands, saveCommand, run, retry, lastRun: editor.lastRun }}
      />,
    );
  }
  const drawAll = () => [...editors.keys()].forEach(draw);

  function setProviderId(id: AiProviderId) {
    chosen = { id, settings: settings.get() };
    drawAll();
  }

  const saveCommand = (draft: AiCommandDraft) => (
    settings.changeCommands(commands => [...commands, createAiCustomCommand(draft)])
  );

  function cancel(editor: InlineEditor) {
    const { active } = editor;
    editor.active = null;
    active?.controller.abort();
  }

  function run(view: EditorView, request: AiInlineRun) {
    const editor = editors.get(view);
    const session = getAiInlineState(view.state);
    const delivery = request.delivery ?? AI_ACTION_DETAILS[request.action].delivery;
    const { providerId } = getProviders();
    if (!editor || !providerId || session.phase === 'idle') return;
    if (!session.original.trim()) return;
    if (session.original.length > MAX_AI_INPUT_CHARACTERS) {
      view.dispatch({ effects: [startAiInlineRun.of({ delivery })] });
      view.dispatch({ effects: failAiInlineRun.of({ session: session.session, message: 'This text is too long for AI. Select a shorter part of the note.' }) });
      return;
    }
    cancel(editor);
    editor.lastRun = request;
    const controller = new AbortController();
    editor.active = { controller, session: session.session };
    const isCurrent = () => editor.active?.controller === controller && isLive(view);
    view.dispatch({ effects: startAiInlineRun.of({ delivery }) });
    // Enter accepts and Escape discards from the editor, so it keeps the keyboard while the answer streams.
    view.focus();
    const { doc } = view.state;
    const prompt = buildEditPrompt({
      action: request.action,
      text: session.original,
      noteTitle: getNoteTitle(),
      targetLanguage: settings.get().translateLanguage,
      instruction: request.instruction,
      delivery,
      // Apple's small context window is better spent on the text itself than on what surrounds it.
      context: providerId === 'apple' ? undefined : {
        before: doc.sliceString(Math.max(0, session.from - MAX_AI_CONTEXT_CHARACTERS), session.from),
        after: doc.sliceString(session.to, Math.min(doc.length, session.to + MAX_AI_CONTEXT_CHARACTERS)),
      },
    });
    void ask({ provider: providerId, instructions: EDIT_INSTRUCTIONS, prompt }, {
      signal: controller.signal,
      onProgress: (text) => {
        if (isCurrent()) view.dispatch({ effects: appendAiInlineOutput.of({ session: session.session, text }) });
      },
    }).then((output) => {
      if (!isCurrent()) return;
      editor.active = null;
      view.dispatch({ effects: finishAiInlineRun.of({ session: session.session, output }) });
    }, (error: unknown) => {
      if (!isCurrent()) return;
      editor.active = null;
      view.dispatch({ effects: failAiInlineRun.of({ session: session.session, message: errorMessage(error) }) });
    });
  }

  function retry(view: EditorView) {
    const lastRun = editors.get(view)?.lastRun;
    if (lastRun) run(view, lastRun);
  }

  function onStateChange(session: AiInlineState, view: EditorView) {
    const editor = editors.get(view);
    if (!editor) return;
    // Discarded, edited under, or replaced by a new session: the old answer is no longer wanted.
    if (editor.active && (session.phase === 'idle' || session.session !== editor.active.session)) cancel(editor);
    // A panel that held focus took it along when it closed; give it back, but never take it from
    // a field the user moved to while the session ended under them.
    const focusLost = !document.activeElement || document.activeElement === document.body;
    if (session.phase === 'idle' && focusLost && isLive(view)) view.focus();
    const { providerId } = getProviders();
    if (session.phase === 'menu' && providerId) prepare(providerId);
    draw(view);
  }

  const roots = new Map<HTMLElement, Root>();
  const host: AiInlineHost = {
    isAvailable: () => getProviders().providers.length > 0,
    showSelectionChip: () => settings.get().selectionChip,
    shortcutLabel: formatAiShortcut,
    mountPanel: (dom, view) => {
      const root = createRoot(dom);
      roots.set(dom, root);
      const editor = editors.get(view);
      if (editor) editor.panel = { dom, root };
      draw(view);
    },
    releasePanel: (dom) => {
      for (const editor of editors.values()) if (editor.panel?.dom === dom) editor.panel = null;
      const root = roots.get(dom);
      roots.delete(dom);
      // Not now: React may be closing the note this panel is in.
      queueMicrotask(() => root?.unmount());
    },
    onStateChange,
  };

  /** Knows the editor while it is open. A note closed mid-answer stops its CLI. */
  const attach = ViewPlugin.define((view) => {
    const editor: InlineEditor = { active: null, lastRun: null, panel: null };
    editors.set(view, editor);
    return {
      destroy() {
        cancel(editor);
        editors.delete(view);
      },
    };
  });
  settings.onDidChange(drawAll);

  return {
    /** Attaches inline AI to an editor. */
    extension: [attach, aiInline(host)],
    /** Opens the menu on the selection of the editor with the focus, or on its whole note. Fails when no provider is on. */
    openMenu() {
      const view = [...editors.keys()].find(({ root, contentDOM }) => root.activeElement === contentDOM);
      if (!view) throw new Error('Put the cursor in a note first.');
      if (!openAiInlineMenu(view, host, getAiInlineTarget(view.state))) {
        throw new Error('Turn on an AI provider in Settings › AI to use AI in the editor.');
      }
    },
  };
}
