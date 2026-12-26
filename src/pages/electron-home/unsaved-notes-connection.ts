import type { SaveResult, SaveTarget } from '@/core/documents/save-notes';
import { createUnsavedNotesCopy, type Draft, type UnsavedNotesHost } from '@/core/documents/unsaved-notes-copy';
import type { HackDeskElectronAPI } from '@/lib/electron-api';
import { stripIpcErrorPrefix } from '@/lib/note-errors';

type Channel = NonNullable<HackDeskElectronAPI['unsavedNotes']>;

type ConnectionState = {
  /** Whether the main process has told of every note with unsaved text. */
  isReady: boolean;
  /** The notes, by key, that could not be written to disk. */
  notKept: readonly string[];
  /** The notes, by key, with edits by an agent that the user hasn't saved, undone or kept. */
  agentEdited: readonly string[];
};

function connect(channel: Channel) {
  let state: ConnectionState = { isReady: false, notKept: [], agentEdited: [] };
  const listeners = new Set<() => void>();
  const setState = (next: Partial<ConnectionState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  /** The window's workspace, once it is there. Nothing is shown before. */
  let workspace: UnsavedNotesHost | null = null;
  const copy = createUnsavedNotesCopy({
    windowId: crypto.randomUUID(),
    send(request) {
      channel.send(request).catch((error: unknown) => {
        console.error('The main process refused a change to an unsaved note:', error);
        if (state.isReady) {
          copy.restart();
          return;
        }
        // Better a window on its own than one that never opens.
        copy.stop();
        setState({ isReady: true });
      });
    },
    host: {
      show: (key, draft) => workspace?.show(key, draft),
      clear: (key, content) => workspace?.clear(key, content),
      saved: (saved) => workspace?.saved(saved),
    },
  });
  channel.onMessage((message) => {
    if (message.type === 'not-kept') setState({ notKept: message.keys });
    else if (message.type === 'agent-edited') setState({ agentEdited: message.keys });
    else copy.receive(message);
    if (message.type === 'all' && !state.isReady) setState({ isReady: true });
  });
  copy.start();

  return {
    copy,
    /** From here on, the window's workspace hears of the notes. */
    attach(host: UnsavedNotesHost) {
      workspace = host;
      return () => { if (workspace === host) workspace = null; };
    },
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /**
     * Saves a note with everything typed so far. The workspace hears of it as `saved`. `draft` is what a tab has of
     * the note, and `newTitle` a title it is given with this save.
     */
    async save(key: string, draft: Draft, target: SaveTarget, newTitle?: string): Promise<SaveResult> {
      await new Promise<void>((resolve) => { copy.sendAll(key, draft, newTitle, resolve); });
      const isAlone = !copy.isSharing;
      const { content, ...details } = draft;
      const result = await channel.save({ key, target, ...(isAlone ? { own: { text: content, details } } : {}) })
        .catch((error: Error) => { throw new Error(stripIpcErrorPrefix(error.message)); });
      // Such a window hears nothing from the main process.
      if (isAlone && result.status === 'saved' && result.saved) workspace?.saved(result.saved);
      return result;
    },
    compareAgentEdits: channel.compareAgentEdits,
    undoAgentEdits: channel.undoAgentEdits,
    dismissAgentEdits: channel.dismissAgentEdits,
    /** Writes them all to disk now. Gives false when one could not be written. */
    flush: () => channel.flush().catch(() => false),
    /**
     * The notes, by key, whose unsaved text was still in the window's stored tabs, where earlier versions kept
     * it. It stays there until the main process has it on disk.
     */
    toMove: new Set<string>(),
  };
}

export type UnsavedNotesConnection = ReturnType<typeof connect>;

const connections = new WeakMap<Channel, UnsavedNotesConnection>();

/** Connects this window, once, to the notes with unsaved text. Null without a main process to keep them. */
export function connectUnsavedNotes(api: HackDeskElectronAPI | undefined): UnsavedNotesConnection | null {
  const channel = api?.unsavedNotes;
  if (!channel) return null;
  const connection = connections.get(channel) ?? connect(channel);
  connections.set(channel, connection);
  return connection;
}
