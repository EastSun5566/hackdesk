import {
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete';
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import { isInCodeOrFrontMatter } from '../text-context';
import { noteLinksHost, type NoteLinkCandidate } from './host';

const MAX_OPTIONS = 20;
/** URL formats are offered only right after the paste. */
const PASTE_WINDOW_MS = 1_000;

function matches(candidates: NoteLinkCandidate[], term: string) {
  const query = term.trim().toLowerCase();
  return candidates
    .filter(candidate => !query || candidate.title.toLowerCase().includes(query) || candidate.detail.toLowerCase().includes(query))
    .slice(0, MAX_OPTIONS);
}

/** `[text](` searches notes by what is typed in the parentheses, or by the link text when nothing is typed yet. */
function linkSource(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const match = /(?<!!)\[([^\]]+)\]\(([^)\s]*)$/.exec(before);
  if (!match || isInCodeOrFrontMatter(context.state, context.pos)) return null;
  const typed = match[2]!;
  // A web address is being typed, not a note.
  if (/^[a-z][a-z0-9+.-]*:/i.test(typed)) return null;
  const options = matches(context.state.facet(noteLinksHost).candidates(), typed || match[1]!).map((candidate): Completion => ({
    label: candidate.title,
    detail: candidate.detail,
    type: 'text',
    apply: (view, _completion, from, to) => {
      const closes = view.state.sliceDoc(to, to + 1) === ')';
      view.dispatch({
        changes: { from, to, insert: closes ? candidate.link : `${candidate.link})` },
        selection: { anchor: from + candidate.link.length + 1 },
      });
    },
  }));
  return options.length ? { from: context.pos - typed.length, options, filter: false } : null;
}

/** `{%hackmd ` lists the notes HackMD can embed, by the reference it understands. */
function embedSource(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const match = /^\s*\{%hackmd\s+([^\s%]*)$/.exec(before);
  if (!match) return null;
  const typed = match[1]!;
  const options = matches(context.state.facet(noteLinksHost).candidates().filter(candidate => candidate.embedRef), typed).map((candidate): Completion => ({
    label: candidate.title,
    detail: candidate.embedRef!,
    type: 'text',
    apply: (view, _completion, from, to) => {
      const rest = view.state.sliceDoc(to, line.to);
      const insert = /^\s*%\}/.test(rest) ? candidate.embedRef! : `${candidate.embedRef} %}`;
      view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
    },
  }));
  return options.length ? { from: context.pos - typed.length, options, filter: false } : null;
}

type Paste = { url: string; from: number; to: number; at: number };
const recordPaste = StateEffect.define<Paste | null>();
const pasteField = StateField.define<Paste | null>({
  create: () => null,
  update(paste, transaction) {
    for (const effect of transaction.effects) if (effect.is(recordPaste)) return effect.value;
    if (!paste || !transaction.docChanged) return paste;
    return { ...paste, from: transaction.changes.mapPos(paste.from, -1), to: transaction.changes.mapPos(paste.to, 1) };
  },
});

/** Right after pasting a URL: keep it, make it a Reference `[title](url)`, or a Preview card. */
async function pastedUrlSource(context: CompletionContext): Promise<CompletionResult | null> {
  const paste = context.state.field(pasteField, false);
  if (!paste || Date.now() - paste.at > PASTE_WINDOW_MS || context.pos !== paste.to) return null;
  if (context.state.sliceDoc(paste.from, paste.to) !== paste.url) return null;
  const title = (await context.state.facet(noteLinksHost).titleForUrl(paste.url).catch(() => null)) ?? 'Link';
  const replace = (insert: string): Completion['apply'] => (view) => {
    view.dispatch({
      changes: { from: paste.from, to: paste.to, insert },
      selection: { anchor: paste.from + insert.length },
      effects: recordPaste.of(null),
    });
  };
  return {
    from: paste.from,
    to: paste.to,
    filter: false,
    options: [
      { label: 'URL', detail: 'Keep the address', apply: replace(paste.url) },
      { label: 'Reference', detail: `[${title}](…)`, apply: replace(`[${title.replace(/[[\]]/g, '\\$&')}](${paste.url})`) },
      { label: 'Preview', detail: '{%preview %} card', apply: replace(`{%preview ${paste.url} %}`) },
    ],
  };
}

/** Records a pasted single URL and opens the format menu for it. */
const pasteHandler = EditorView.domEventHandlers({
  paste(event, view) {
    const text = event.clipboardData?.getData('text/plain')?.trim() ?? '';
    if (!/^https?:\/\/\S+$/i.test(text)) return false;
    const { from } = view.state.selection.main;
    if (isInCodeOrFrontMatter(view.state, from)) return false;
    // Let the paste happen first, then offer formats for what landed.
    queueMicrotask(() => {
      const to = view.state.selection.main.head;
      if (view.state.sliceDoc(to - text.length, to) !== text) return;
      view.dispatch({ effects: recordPaste.of({ url: text, from: to - text.length, to, at: Date.now() }) });
      startCompletion(view);
    });
    return false;
  },
});

/** Records pasted URLs so the next completion can offer their formats. */
export const pastedUrlTracking: Extension = [pasteField, pasteHandler];

/** HackMD's ways of linking notes: `[text](` searches notes, `{%hackmd ` lists embeddable notes, pasted URLs offer formats. */
export const noteLinkSources: CompletionSource[] = [linkSource, embedSource, pastedUrlSource];
