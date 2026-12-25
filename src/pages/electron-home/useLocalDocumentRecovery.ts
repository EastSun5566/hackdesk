import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getLocalRevision, type LocalNoteListSummary } from '@/core/providers/vault-lists';
import { toast } from '@/components/ui/toast';

import { toNoteIdentity } from '@/core/documents/document-key';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary, UpdateNoteInput } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';

import { toDocumentSummary, toVaultDocument, type LocalDocumentSummary } from './local-vault-adapter';
import { getTabDraft, isBlankNoteTab, isDraftNoteTab, toTabNoteIdentity, type NoteDocumentDraft, type NoteIdentity, type OpenNoteTab } from './note-workspace';
import {
  getLocalVaultDocumentQueryKey,
  cacheLocalVaultSnapshot,
} from './useElectronLocalVault';

type LocalDocumentQueries = {
  refetchByIdentity: (note: NoteIdentity) => Promise<LocalDocumentSummary | undefined>;
};

export function useLocalDocumentRecovery({
  api,
  clearDraft,
  documentQueries,
  drafts,
  enabled,
  getTabsMatching,
  notes,
  openNote,
  clearSaveFailure,
  snapshotForNote,
  syncNoteSummary,
  tabs,
  trackRecentNote,
}: {
  api?: HackDeskElectronAPI;
  clearDraft: (tabId: string) => void;
  documentQueries: LocalDocumentQueries;
  drafts: Record<string, NoteDocumentDraft>;
  enabled: boolean;
  getTabsMatching: (note: NoteIdentity) => OpenNoteTab[];
  /** Every note a tab may hold: in a named set, the notes of all its folders. */
  notes: NoteSummary[];
  /** The scan of the folder holding a note, when it is not the open folder. */
  snapshotForNote?: (note: NoteIdentity) => LocalVaultSnapshot | null;
  openNote: (note: NoteSummary) => void;
  /** Clears a note's failed save once the person resolves it another way. */
  clearSaveFailure: (identity: NoteIdentity) => void;
  syncNoteSummary: (note: NoteSummary) => void;
  tabs: Record<string, OpenNoteTab>;
  trackRecentNote: (note: NoteSummary) => void;
}) {
  const queryClient = useQueryClient();
  const latestLocalRevisionByNoteId = useMemo(() => {
    const revisions = new Map<string, string>();
    for (const note of notes as LocalNoteListSummary[]) {
      const revision = getLocalRevision(note);
      if (note.provider === 'vault' && revision) {
        revisions.set(note.id, revision);
      }
    }
    return revisions;
  }, [notes]);
  const reloadingCleanTabsRef = useRef(new Set<string>());

  const refetchLocalDocument = useCallback(async (note: NoteIdentity) => {
    const document = await documentQueries.refetchByIdentity(note);
    if (document) {
      // A note from another folder of the set is described by that folder, not the open one.
      const active = await api?.localVault.getSnapshot();
      const owner = snapshotForNote?.(note);
      const snapshot = owner && owner.vaultId !== active?.vaultId
        && owner.notes.some((candidate) => candidate.id === document.id)
        ? owner
        : active;
      if (snapshot) {
        const summary = toVaultDocument(note, { ...document, revision: document.localRevision }, snapshot, document);
        syncNoteSummary(summary);
        cacheLocalVaultSnapshot(queryClient, snapshot);
        queryClient.setQueryData(getLocalVaultDocumentQueryKey(document.id, snapshot.vaultId), summary);
      }
    }
    return document;
  }, [api, documentQueries, queryClient, snapshotForNote, syncNoteSummary]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    for (const tab of Object.values(tabs)) {
      if (isDraftNoteTab(tab) || isBlankNoteTab(tab)) {
        continue;
      }

      if (tab.provider !== 'vault' || getTabDraft({ drafts }, tab)) {
        continue;
      }

      const latestRevision = latestLocalRevisionByNoteId.get(tab.noteId);
      if (!latestRevision || tab.localRevision === latestRevision || reloadingCleanTabsRef.current.has(tab.tabId)) {
        continue;
      }

      reloadingCleanTabsRef.current.add(tab.tabId);
      void refetchLocalDocument(toTabNoteIdentity(tab))
        .catch((error) => {
          toast.error(error instanceof Error ? error.message : 'Failed to reload note from disk.');
        })
        .finally(() => {
          reloadingCleanTabsRef.current.delete(tab.tabId);
        });
    }
  }, [drafts, enabled, latestLocalRevisionByNoteId, refetchLocalDocument, tabs]);

  const reloadFromDisk = useCallback((document: DocumentSummary) => {
    const identity = toNoteIdentity(document);
    void refetchLocalDocument(identity)
      .then(() => {
        for (const tab of getTabsMatching(identity)) {
          clearDraft(tab.tabId);
        }
        clearSaveFailure(identity);
      })
      .catch((error) => {
        toast.error(error instanceof Error ? error.message : 'Failed to reload note from disk.');
      });
  }, [clearDraft, getTabsMatching, refetchLocalDocument, clearSaveFailure]);

  const saveAsCopy = useCallback((document: DocumentSummary, input: UpdateNoteInput) => {
    if (!api) {
      toast.error('Electron API is unavailable.');
      return;
    }

    if (document.provider !== 'vault') {
      toast.error('Save as copy is only available for local vault notes.');
      return;
    }

    void (async () => {
      const { saved } = await api.providers.call('vault', 'create', {
        workspace: (document as LocalDocumentSummary).localVaultId,
        folder: document.folderPaths.at(-1)?.id ?? null,
      }, {
        title: `${(input.title ?? document.title).trim() || 'Untitled'} copy`,
        content: input.content ?? document.content ?? '',
      });
      if (saved.kind !== 'vault') return;

      const { snapshot } = saved;
      const createdSummary = toDocumentSummary(saved.document, snapshot);
      cacheLocalVaultSnapshot(queryClient, snapshot);
      queryClient.setQueryData(getLocalVaultDocumentQueryKey(createdSummary.id, snapshot.vaultId), createdSummary);
      openNote(createdSummary);
      trackRecentNote(createdSummary);
      // The edits went to the copy, so the original's failed save is resolved.
      clearSaveFailure(toNoteIdentity(document));
      toast.success('Saved as a local copy.');
    })().catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to save note as copy.');
    });
  }, [api, openNote, queryClient, clearSaveFailure, trackRecentNote]);

  return {
    latestLocalRevisionByNoteId,
    reloadFromDisk,
    saveAsCopy,
  };
}
