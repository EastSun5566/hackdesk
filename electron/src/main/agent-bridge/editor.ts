import { randomUUID } from 'node:crypto';

import { ChangeSet, type ChangeSpec } from '@codemirror/state';

import { toDocumentText } from '../../../../src/core/documents/document';
import { parseDocumentKey } from '../../../../src/core/documents/document-key';
import type { NoteOpener } from '../../../../src/core/documents/open-notes';
import type { AgentEditTarget, OpenUnsavedText, UnsavedNoteDetails } from '../../../../src/core/documents/unsaved-notes';
import { formatResourceUri, parseResourceUri } from '../../../../src/core/resource-uri';
import type { AgentTab, AgentTabInput } from '../../../../src/lib/agent-bridge';
import { CliError } from './cli';
import { getAnswer, type AgentWindowResult } from './window';

/** So many notes that the user didn't open can wait with an agent's edits (RFC 0002, Undo). */
const MAX_OPENED = 10;
const FULL = `${MAX_OPENED} notes that the user didn’t open already have edits by agents. The user has to save, undo or keep some before you edit another one.`;

export type AgentTextChange = { from: number; to: number; insert: string };

type Text = { text: string; details: UnsavedNoteDetails };

/**
 * Edits notes for agents (RFC 0002, Editing). An edit is never saved: it joins the note's unsaved text, in a tab
 * where the user sees it and can undo it.
 */
export function createAgentEditor({ getOpener, getNotes, openTab }: {
  getOpener: () => Pick<NoteOpener, 'look'>;
  getNotes: () => {
    start: (note: Text & { key: string }, edits: ChangeSpec, target: AgentEditTarget) => void;
    edit: (id: string, edits: ChangeSpec, target: AgentEditTarget) => void;
    countOpened: () => number;
  };
  openTab: (input: AgentTabInput) => Promise<AgentWindowResult<AgentTab>>;
}) {
  async function requestTab(input: Omit<AgentTabInput, 'mayOpen'>) {
    const tab = getAnswer(await openTab({ ...input, mayOpen: getNotes().countOpened() < MAX_OPENED }));
    if ('problem' in tab) throw new CliError(tab.problem === 'full' ? FULL : 'HackDesk is still loading. Try again in a moment.');
    return tab;
  }

  return {
    /** What `change` would make of a note. It gives a function that looks again, for a note that may change meanwhile. */
    async preview(uri: string, change: (text: string) => AgentTextChange[]) {
      const { peek, read } = await getOpener().look(uri);
      let saved: Text | undefined;
      // A file is quick to read again. HackMD would be asked at every change of any note.
      const readAgain = parseResourceUri(uri)?.scheme === 'vault';
      return async () => {
        const unsaved = peek();
        if (!unsaved && (!saved || readAgain)) saved = await read();
        const before = unsaved?.text ?? saved!.text;
        const text = toDocumentText(before);
        return { title: unsaved?.title ?? saved!.details.title, before, after: ChangeSet.of(change(before), text.length).apply(text).toString() };
      };
    },

    /**
     * Changes a note. `change` gets its text, unsaved edits included, and gives the edits, or fails; it can run again
     * with a later text. `vault` is the folder of a Local Vault note.
     */
    async change(uri: string, vault: AgentTabInput['vault'], change: (text: string) => AgentTextChange[]) {
      const { draftKey, peek, read } = await getOpener().look(uri);
      let unsaved: OpenUnsavedText | null = peek();
      let saved: Text | null = unsaved ? null : await read();
      // Before a tab opens for nothing.
      if (change(unsaved?.text ?? saved!.text).length === 0) return { edits: [], onScreen: true };

      const tab = await requestTab({ draftKey, title: unsaved?.title ?? saved!.details.title, scopeKey: unsaved && parseDocumentKey(unsaved.key)[0], vault });
      unsaved = peek();
      if (!unsaved && !saved) {
        // It was saved meanwhile.
        saved = await read();
        unsaved = peek();
      }
      // From here on nothing can come between.
      const target = { windowId: tab.windowId, opened: tab.opened };
      const edits = change(unsaved?.text ?? saved!.text);
      if (edits.length > 0) {
        if (unsaved) getNotes().edit(unsaved.id, edits, target);
        else getNotes().start({ key: tab.key, ...saved! }, edits, target);
      }
      return { edits, onScreen: tab.onScreen };
    },

    /** Makes a new note in the window's workspace, not saved yet, and gives its URI. */
    async create(title: string, content: string) {
      const draftId = `agent-${randomUUID()}`;
      const { key, windowId, opened } = await requestTab({ draftKey: `draft:${draftId}`, title, scopeKey: null, vault: null });
      getNotes().start({ key, text: '', details: { title } }, { from: 0, insert: toDocumentText(content) }, { windowId, opened });
      return formatResourceUri({ scheme: 'draft', draftId });
    },
  };
}

export type AgentEditor = ReturnType<typeof createAgentEditor>;
