import { useCallback, useEffect, useRef, useState } from 'react';

import { toast } from '@/components/ui/toast';
import type { HackDeskOpenTarget } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';

/** A note to open once its folder shows: the folder's own id, as `shownVaultId` names it. */
type NoteToOpen = { vaultId: string; noteId: string };

/** The request being opened: waiting on a switch or a confirmation, or on its folder's notes. */
type ActiveRequest =
  | { step: 'running' }
  | { step: 'note'; note: NoteToOpen; since: number };

/** How long a note waits for its folder once the switch is done, before a later request may skip it. */
const NOTE_WAIT_MS = 10_000;

export type OpenPathRequestsOptions = {
  /** The window has settled on its workspace and no folder is opening, so a request can start. */
  ready: boolean;
  /** The id of the local folder the window shows (its own id, not the settings entry's), or null. */
  shownVaultId: string | null;
  /** Whether the shown folder is still loading its notes. */
  loading: boolean;
  /** The title of a note in the shown folder, or undefined when it has no such note. */
  findNoteTitle: (noteId: string) => string | undefined;
  switchLocalVault: (vaultId: string) => Promise<void>;
  addLocalVaultFolder: (path: string) => Promise<LocalVaultSnapshot | null>;
  openNote: (note: NoteToOpen & { title: string }) => void;
};

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/**
 * Opens what the hackdesk command, Finder or another launch asked for, in this window: switches to
 * a configured vault, or asks to add a folder that is no vault yet, then opens the asked-for note.
 * Requests open one after another, so several files handed over at once (a Finder selection) all
 * open.
 */
export function useOpenPathRequests({
  ready,
  shownVaultId,
  loading,
  findNoteTitle,
  switchLocalVault,
  addLocalVaultFolder,
  openNote,
}: OpenPathRequestsOptions) {
  // The requests live in refs, which the effect advances; `version` re-runs the effect when a
  // request arrives or an asynchronous step ends.
  const queue = useRef<HackDeskOpenTarget[]>([]);
  const active = useRef<ActiveRequest | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const settle = (next: ActiveRequest | null) => {
      active.current = next;
      setVersion(value => value + 1);
    };
    while (ready) {
      const current = active.current;
      if (current?.step === 'running') return;
      if (current?.step === 'note') {
        const { note } = current;
        if (shownVaultId !== note.vaultId) {
          // The user went elsewhere before the note showed: once the wait is over, the next
          // request goes ahead. The timer re-runs the effect then, even on an idle window.
          if (queue.current.length === 0) return;
          const remaining = current.since + NOTE_WAIT_MS - Date.now();
          if (remaining > 0) {
            const timer = setTimeout(() => setVersion(value => value + 1), remaining);
            return () => clearTimeout(timer);
          }
          active.current = null;
          continue;
        }
        const title = findNoteTitle(note.noteId);
        if (title !== undefined) {
          active.current = null;
          openNote({ ...note, title });
        } else if (!loading) {
          active.current = null;
          toast.error('HackDesk could not find that note in the folder.');
        } else {
          return;
        }
        continue;
      }

      const target = queue.current.shift();
      if (!target) return;
      active.current = { step: 'running' };
      if (target.kind === 'vault') {
        // Compared by the folder's own id, so a vault configured through a link still matches.
        const showing = target.folderId !== undefined && target.folderId === shownVaultId;
        const switched = showing ? Promise.resolve() : switchLocalVault(target.vaultId);
        switched.then(
          () => settle(target.note ? { step: 'note', note: target.note, since: Date.now() } : null),
          (error: unknown) => {
            settle(null);
            toast.error(errorMessage(error, 'HackDesk could not open that folder.'));
          },
        );
        return;
      }
      addLocalVaultFolder(target.path).then(
        (snapshot) => {
          const note = snapshot && target.notePath ? snapshot.notes.find(candidate => candidate.relativePath === target.notePath) : undefined;
          settle(snapshot && note ? { step: 'note', note: { vaultId: snapshot.vaultId, noteId: note.id }, since: Date.now() } : null);
          if (snapshot && target.notePath && !note) toast.error('HackDesk could not find that note in the folder.');
        },
        (error: unknown) => {
          settle(null);
          toast.error(errorMessage(error, 'HackDesk could not add that folder.'));
        },
      );
      return;
    }
  }, [addLocalVaultFolder, findNoteTitle, loading, openNote, ready, shownVaultId, switchLocalVault, version]);

  return useCallback((target: HackDeskOpenTarget) => {
    queue.current.push(target);
    setVersion(value => value + 1);
  }, []);
}
