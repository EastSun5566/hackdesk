import type { ChangeSet } from '@codemirror/state';

import type { DocumentChange, ReplicaEdit } from './document';

/**
 * Keeps one view's copy of a document in step with the document (RFC 0001, Documents). The view shows
 * its own edits at once and never waits. The document may be in another process, so changes can cross
 * on the way: the replica moves each incoming change over the edits the document doesn't have yet.
 *
 * It has at most one edit on the way. Edits made meanwhile are combined and sent once that one is back.
 */
export function createReplica({ id, version: initialVersion, origin, send, apply }: {
  id: string;
  /** The version of the text the view started with. */
  version: number;
  /** What the document reports as the origin of this view's edits. */
  origin: string;
  /** Takes an edit to `document.receive`, now or later, in order. */
  send: (edit: ReplicaEdit) => void;
  /** Applies someone else's change to the view's text. */
  apply: (changes: ChangeSet, origin: string) => void;
}) {
  let version = initialVersion;
  let sent: ChangeSet | null = null;
  let waiting: ChangeSet | null = null;

  function sendWaiting() {
    if (sent || !waiting) return;
    // Set before sending: a document in the same process answers during the call.
    sent = waiting;
    waiting = null;
    send({ replicaId: id, version, changes: sent, origin });
  }

  return {
    /** The last version the replica has heard of. */
    get version() {
      return version;
    },

    /** What the view has changed that the document hasn't confirmed, or null. */
    get pending() {
      return sent && waiting ? sent.compose(waiting) : sent ?? waiting;
    },

    /** Whether some of that hasn't been sent yet. */
    get isWaiting() {
      return waiting !== null;
    },

    /** Call with each edit the view has just made to its own text. */
    edit(changes: ChangeSet) {
      if (changes.empty) return;
      waiting = waiting ? waiting.compose(changes) : changes;
      sendWaiting();
    },

    /**
     * Call with every change the document reports, in order, the view's own included. When the view
     * can't apply one, every later change is refused as well: the texts are no longer the same.
     */
    receive(change: DocumentChange) {
      if (change.version !== version + 1) {
        throw new Error(`Replica ${id} is at version ${version} and got version ${change.version}.`);
      }
      const before = { version, sent, waiting };
      version = change.version;

      if (change.replicaId === id) {
        sent = null;
        sendWaiting();
        return;
      }

      // `true` puts the document's change first where both insert at the same place, as the document
      // itself does when the view's edit arrives there.
      let incoming = change.changes;
      if (sent) {
        const moved: ChangeSet = sent.map(incoming);
        incoming = incoming.map(sent, true);
        sent = moved;
      }
      if (waiting) {
        const moved: ChangeSet = waiting.map(incoming);
        incoming = incoming.map(waiting, true);
        waiting = moved;
      }
      if (incoming.empty) return;
      try {
        apply(incoming, change.origin);
      } catch (error) {
        ({ version, sent, waiting } = before);
        throw error;
      }
    },
  };
}
