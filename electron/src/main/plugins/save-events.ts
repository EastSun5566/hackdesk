import { parseDocumentKey } from '../../../../src/core/documents/document-key';
import type { SaveEvents, SaveRequest } from '../../../../src/core/documents/save-notes';
import type { TextEdit } from '../../../../src/core/plugin-api';
import { formatResourceUri } from '../../../../src/core/resource-uri';
import type { NoteEvent } from '../../shared/plugin-host';
import type { NoteEventListener } from './plugin-host';

/** How long a save waits for all plugins together. */
const LONGEST_WAIT_MS = 2_000;
/** A plugin that fails at this many saves in a row is no longer asked. */
const MAX_FAILURES = 3;

const TOO_LATE = Symbol('too late');

function waitAtMost<T>(work: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof TOO_LATE>((resolve) => { timer = setTimeout(resolve, ms, TOO_LATE); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Lets the `main.ts` of plugins change a note before it is saved, and tells them after (RFC 0001, Documents).
 * One that is slow or fails never stops the save.
 */
export function createSaveEvents({ listenersOf, locateNote }: {
  listenersOf: (event: NoteEvent) => NoteEventListener[];
  /** Where a Local Vault note is. */
  locateNote: (noteId: string) => Promise<{ vaultId: string; relativePath: string } | null>;
}): SaveEvents {
  /** How many saves in a row each start of a plugin failed at. */
  const failures = new Map<number, number>();

  async function getUri({ key, target }: Pick<SaveRequest, 'key' | 'target'>) {
    switch (target.kind) {
      case 'hackmd':
        return formatResourceUri({ scheme: 'hackmd', noteId: target.note.id, teamPath: target.note.teamPath ?? null });
      case 'vault': {
        const location = await locateNote(target.noteId);
        return location && formatResourceUri({ scheme: 'vault', vaultId: location.vaultId, path: location.relativePath });
      }
      case 'new-in-hackmd':
      case 'new-in-vault':
        return formatResourceUri({ scheme: 'draft', draftId: parseDocumentKey(key)[1].replace(/^draft:/, '') });
    }
  }

  function count(listener: NoteEventListener, failed: boolean) {
    const inARow = failed ? (failures.get(listener.key) ?? 0) + 1 : 0;
    if (inARow > 0 && inARow < MAX_FAILURES) failures.set(listener.key, inARow);
    else failures.delete(listener.key);
    if (inARow === MAX_FAILURES) {
      listener.stopListening(`It failed or was too slow at ${MAX_FAILURES} saves in a row. Notes are now saved without it.`);
    }
  }

  return {
    async willSave(request, look) {
      const listeners = listenersOf('will-save');
      if (listeners.length === 0) return;
      // Without one the note is gone, and the save says so.
      const uri = await getUri(request).catch(() => null);
      if (!uri) return;

      const end = Date.now() + LONGEST_WAIT_MS;
      const asked: { listener: NoteEventListener; failed: boolean; took: number }[] = [];
      for (const listener of listeners) {
        const note = look();
        if (!note) break;
        const start = Date.now();
        const outcome = { listener, failed: false, took: 0 };
        asked.push(outcome);
        try {
          const edits = await waitAtMost(listener.tell({ uri, title: note.title, text: note.text }), end - start);
          outcome.took = Date.now() - start;
          if (edits === TOO_LATE) {
            // Not always the one that ran out of time: another may have left it none.
            const slowest = asked.reduce((slow, other) => (other.took > slow.took ? other : slow));
            slowest.failed = true;
            slowest.listener.log('It took too long before a note was saved.');
            break;
          }
          note.edit(edits as TextEdit[], listener.pluginId);
        } catch {
          // The plugin's log has the error.
          outcome.failed = true;
        }
      }
      for (const { listener, failed } of asked) count(listener, failed);
    },

    didSave({ text, details: { title }, note }) {
      const listeners = listenersOf('did-save');
      if (listeners.length === 0) return;
      const uri = note.kind === 'vault'
        ? formatResourceUri({ scheme: 'vault', vaultId: note.snapshot.vaultId, path: note.document.relativePath })
        : formatResourceUri({ scheme: 'hackmd', noteId: note.document.id, teamPath: note.document.teamPath ?? null });
      for (const { tell } of listeners) tell({ uri, title, text }).catch(() => undefined);
    },
  };
}
