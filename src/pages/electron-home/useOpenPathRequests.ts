import { useCallback, useEffect, useRef, useState } from 'react';

import { toast } from '@/components/ui/toast';
import type { HackDeskOpenTarget } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';

/** A note to open once its folder shows: the folder's own id, as `shownVaultId` names it. */
type NoteToOpen = { vaultId: string; noteId: string };

type OpenRequest =
  | { step: 'start'; target: HackDeskOpenTarget }
  | { step: 'running'; id: number }
  | { step: 'note'; note: NoteToOpen };

export type OpenPathRequestsOptions = {
  /** The window has settled on its workspace and no folder is opening, so a request can start. */
  ready: boolean;
  /** Whether the window shows this configured vault (a settings entry id) now. */
  isShowingVault: (vaultId: string) => boolean;
  /** The id of the local folder the window shows, or null. */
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
 * A newer request replaces one still waiting.
 */
export function useOpenPathRequests({
  ready,
  isShowingVault,
  shownVaultId,
  loading,
  findNoteTitle,
  switchLocalVault,
  addLocalVaultFolder,
  openNote,
}: OpenPathRequestsOptions) {
  // The request lives in a ref, which the effect advances; `version` re-runs the effect when a
  // request arrives or an asynchronous step ends.
  const request = useRef<OpenRequest | null>(null);
  const lastId = useRef(0);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const current = request.current;
    if (!current || !ready || current.step === 'running') return;
    if (current.step === 'note') {
      const { note } = current;
      if (shownVaultId !== note.vaultId) return;
      const title = findNoteTitle(note.noteId);
      if (title !== undefined) {
        request.current = null;
        openNote({ ...note, title });
      } else if (!loading) {
        request.current = null;
        toast.error('HackDesk could not find that note in the folder.');
      }
      return;
    }

    const { target } = current;
    const id = ++lastId.current;
    request.current = { step: 'running', id };
    // What comes next replaces this request only while no newer one has replaced it.
    const settle = (next: OpenRequest | null) => {
      if (request.current?.step !== 'running' || request.current.id !== id) return;
      request.current = next;
      setVersion(value => value + 1);
    };
    if (target.kind === 'vault') {
      const switched = isShowingVault(target.vaultId) ? Promise.resolve() : switchLocalVault(target.vaultId);
      switched.then(
        () => settle(target.note ? { step: 'note', note: target.note } : null),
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
        settle(snapshot && note ? { step: 'note', note: { vaultId: snapshot.vaultId, noteId: note.id } } : null);
        if (snapshot && target.notePath && !note) toast.error('HackDesk could not find that note in the folder.');
      },
      (error: unknown) => {
        settle(null);
        toast.error(errorMessage(error, 'HackDesk could not add that folder.'));
      },
    );
  }, [addLocalVaultFolder, findNoteTitle, isShowingVault, loading, openNote, ready, shownVaultId, switchLocalVault, version]);

  return useCallback((target: HackDeskOpenTarget) => {
    request.current = { step: 'start', target };
    setVersion(value => value + 1);
  }, []);
}
