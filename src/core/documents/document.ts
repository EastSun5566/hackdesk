import { ChangeSet, Text, type ChangeSpec } from '@codemirror/state';

/**
 * The one authoritative copy of an open note's text (RFC 0001, Documents). Views keep their own copy
 * through a replica (see `replica.ts`) and send their edits here. Every change gets the next version
 * number, and everyone hears about the changes in that order.
 *
 * `ChangeSet` and `Text` come from CodeMirror's state package, which knows nothing about the editor:
 * they describe text and edits, so a view that isn't CodeMirror can use a document too.
 */

export type DocumentChange = {
  /** The document's version once this change is applied. */
  version: number;
  changes: ChangeSet;
  /** Who made the edit, such as `editor` or `agent`. */
  origin: string;
  /** The replica that sent the edit, or null for one made on the document itself. */
  replicaId: string | null;
};

export type ReplicaEdit = {
  replicaId: string;
  /** The version the replica had when it made the edit. */
  version: number;
  changes: ChangeSet;
  origin: string;
};

/** Lines split as the editor splits them. A document joins them with `\n`, whatever the source used. */
export function toDocumentText(content: string) {
  return Text.of(content.split(/\r\n?|\n/));
}

export function createDocument(content: string) {
  let text = toDocumentText(content);
  let savedText = text;
  /** Every change since the document opened; the change that made version n is at n - 1. */
  const history: DocumentChange[] = [];
  const listeners = new Set<(change: DocumentChange) => void>();
  const undelivered: DocumentChange[] = [];
  let delivering = false;

  function deliver() {
    // A listener may edit the document. That change waits its turn, so nobody hears them out of order.
    if (delivering) return;
    delivering = true;
    for (let change = undelivered.shift(); change; change = undelivered.shift()) {
      for (const listener of [...listeners]) {
        try {
          listener(change);
        } catch (error) {
          // The others still need this change: a replica that misses one no longer has the same text.
          console.error('A document listener failed:', error);
        }
      }
    }
    delivering = false;
  }

  function commit(changes: ChangeSet, origin: string, replicaId: string | null) {
    text = changes.apply(text);
    const change = { version: history.length + 1, changes, origin, replicaId };
    history.push(change);
    undelivered.push(change);
    deliver();
  }

  /** Commits an edit made at `version`, moved over the changes since. */
  function commitFrom(version: number, changes: ChangeSet, origin: string, replicaId: string | null) {
    if (version < 0 || version > history.length) {
      throw new RangeError(`The document is at version ${history.length}, not ${version}.`);
    }
    // One at a time, as a replica moves them: mapping over a composed change can give another result.
    commit(history.slice(version).reduce((edit, unseen) => edit.map(unseen.changes), changes), origin, replicaId);
  }

  return {
    get text() {
      return text;
    },

    get version() {
      return history.length;
    },

    /** The text last read from or written to the note's resource. */
    get savedText() {
      return savedText;
    },

    /** Compares the text, so undoing back to what was saved leaves nothing to save. */
    get dirty() {
      return !text.eq(savedText);
    },

    /**
     * Edits the text, for code that has no copy of its own to keep in step, such as an agent's edit.
     * Positions are in the text as it was at `version`, which is the current one unless given.
     */
    edit(spec: ChangeSpec, origin: string, version = history.length) {
      const changes = ChangeSet.of(spec, history[version]?.changes.length ?? text.length);
      if (!changes.empty) commitFrom(version, changes, origin, null);
    },

    /**
     * Applies a replica's edit, first moved over the changes the replica hadn't seen. The replica
     * hears it back like everyone else, which tells it the edit has arrived.
     */
    receive({ replicaId, version, changes, origin }: ReplicaEdit) {
      commitFrom(version, changes, origin, replicaId);
    },

    /**
     * Records what a save wrote. Pass the `text` the save started with: what was typed while it ran is
     * still unsaved.
     */
    markSaved(writtenText: Text) {
      savedText = writtenText;
    },

    onDidChange(listener: (change: DocumentChange) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
