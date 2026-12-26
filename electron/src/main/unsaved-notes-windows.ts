import type { Event, WebContents, WebContentsDidStartNavigationEventParams } from 'electron';

import { renameKeptNotes } from '../../../src/core/documents/earlier-note-names';
import { createNoteOpener } from '../../../src/core/documents/open-notes';
import { createNoteSaver, type SaveEvents } from '../../../src/core/documents/save-notes';
import { moveHistoryNotes } from '../../../src/core/documents/unsaved-history-notes';
import { createUnsavedNotes, type UnsavedNotesRequest } from '../../../src/core/documents/unsaved-notes';
import type { NoteProviders } from '../../../src/core/providers/note-provider';
import { ELECTRON_CHANNELS } from '../shared/channels';
import { createUnsavedNotesFiles } from './unsaved-notes-files';

/** The unsaved notes as an earlier version left them, copied once before their names change. */
const COPY_BEFORE_RENAME = 'unsaved-notes-before-rename-v1';

/**
 * Connects the windows to the notes with unsaved text, which are kept in `folder` until one of the
 * `providers` saves them. A window that closes, reloads or crashes has none open.
 */
export function createUnsavedNotesWindows({ folder, providers, events, onDidChange, log }: {
  folder: string;
  providers: NoteProviders;
  events?: SaveEvents;
  /** A note's unsaved text has changed, come or gone. */
  onDidChange?: () => void;
  log: (message: string, error?: unknown) => void;
}) {
  const windows = new Map<string, WebContents>();
  const idOf = new WeakMap<WebContents, string>();
  const watched = new WeakSet<WebContents>();
  const notes = createUnsavedNotes((windowId, message) => {
    for (const [id, contents] of windows) {
      if ((windowId === null || windowId === id) && !contents.isDestroyed()) contents.send(ELECTRON_CHANNELS.unsavedNotesChanged, message);
    }
  }, (id) => {
    files.change(id);
    onDidChange?.();
  });
  const files = createUnsavedNotesFiles({ folder, read: notes.read, onFailed: notes.setNotKept, log });
  const { notes: named, renamed } = renameKeptNotes(files.load());
  if (renamed.length > 0) files.copyTo(COPY_BEFORE_RENAME);
  const kept = moveHistoryNotes(named);
  notes.restore(kept.notes);
  for (const id of [...renamed, ...kept.moved]) files.change(id);
  const saver = createNoteSaver({ notes, providers, events });

  const opener = createNoteOpener({ notes, providers, save: saver.save });

  function close(contents: WebContents) {
    const windowId = idOf.get(contents);
    if (windowId === undefined) return;
    idOf.delete(contents);
    windows.delete(windowId);
    notes.closeWindow(windowId);
  }

  function watch(contents: WebContents) {
    if (watched.has(contents)) return;
    watched.add(contents);
    contents.on('destroyed', () => close(contents));
    contents.on('render-process-gone', () => close(contents));
    contents.on('did-start-navigation', (details: Event<WebContentsDidStartNavigationEventParams>) => {
      if (details.isMainFrame && !details.isSameDocument) close(contents);
    });
  }

  return {
    receive(contents: WebContents, request: UnsavedNotesRequest) {
      if (request.type === 'start' && idOf.get(contents) !== request.windowId) {
        close(contents);
        watch(contents);
        idOf.set(contents, request.windowId);
        windows.set(request.windowId, contents);
      }
      const windowId = idOf.get(contents);
      if (windowId !== undefined) notes.receive(windowId, request);
    },
    save: saver.save,
    opener,
    /** What agents do to notes. */
    forAgents: { start: notes.startForAgent, edit: notes.editForAgent, countOpened: notes.countOpenedForAgent },
    compareAgentEdits: notes.compareAgentEdits,
    undoAgentEdits: (contents: WebContents, key: string) => notes.undoAgentEdits(key, idOf.get(contents) ?? null),
    dismissAgentEdits: notes.dismissAgentEdits,
    finishSaves: saver.finish,
    /** Writes everything to disk now. Gives false when a note could not be written. */
    flush: files.flush,
    dispose: files.dispose,
  };
}
