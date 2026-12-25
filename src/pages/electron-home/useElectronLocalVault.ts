import { MAX_NOTE_PANES } from '@/lib/electron-actions';
import { useCallback, useEffect, useMemo } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useShowHiddenFiles } from './hidden-files-preference';

import type { DocumentSummary, HackDeskElectronAPI, RepositoryValue } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';
import { stripIpcErrorPrefix } from '@/lib/note-errors';
import { getLocalVaultDocumentQueryKey, watchLocalVaultSnapshots } from './local-vault-query';
export { getLocalVaultDocumentQueryKey, getLocalVaultSnapshotQueryKey, cacheLocalVaultSnapshot } from './local-vault-query';
import { pickDocumentQueryStates } from './document-query-states';
import { getNoteIdentityKey, type NoteIdentity } from './note-workspace';
import { adaptLocalVaultSnapshot, localDocumentRepositoryValue, readVaultDocument, type LocalDocumentSummary } from './local-vault-adapter';

/** Which folder's snapshot holds each note: the open folder first, then the rest of the set. */
export function buildLocalNoteOwners(
  snapshot: LocalVaultSnapshot | null,
  workspaceSnapshots: LocalVaultSnapshot[] | undefined,
) {
  const owners = new Map<string, LocalVaultSnapshot>();
  for (const candidate of [snapshot, ...(workspaceSnapshots ?? [])]) {
    if (!candidate) continue;
    for (const note of candidate.notes) {
      if (!owners.has(note.id)) owners.set(note.id, candidate);
    }
  }
  return owners;
}

export function isLocalNoteIdentity(note: NoteIdentity | null | undefined) {
  return note?.provider === 'vault';
}

export function useElectronLocalVault({
  api,
  activeDocumentNotes,
  enabled,
  selectedNote,
  snapshot,
  workspaceSnapshots,
}: {
  api?: HackDeskElectronAPI;
  snapshot: LocalVaultSnapshot | null;
  /** Every folder of the open named set; a tab may hold a note from any of them. */
  workspaceSnapshots?: LocalVaultSnapshot[];
  activeDocumentNotes?: NoteIdentity[];
  enabled: boolean;
  selectedNote: NoteIdentity | null;
}) {
  const queryClient = useQueryClient();
  const showHidden = useShowHiddenFiles();
  // Notes that moved or left a folder are read again where folder snapshots land, in the cache.
  useEffect(() => watchLocalVaultSnapshots(queryClient), [queryClient]);
  const snapshotByNoteId = useMemo(
    () => buildLocalNoteOwners(snapshot, workspaceSnapshots),
    [snapshot, workspaceSnapshots],
  );
  const ownerOf = useCallback(
    (note: NoteIdentity) => snapshotByNoteId.get(note.id) ?? snapshot,
    [snapshot, snapshotByNoteId],
  );
  const { folders, notes } = useMemo(() => adaptLocalVaultSnapshot(snapshot, showHidden), [snapshot, showHidden]);
  const selectedDocumentNotes = useMemo(() => {
    const input = [...(activeDocumentNotes ?? [])];
    if (selectedNote && isLocalNoteIdentity(selectedNote)) {
      input.unshift(selectedNote);
    }

    const seen = new Set<string>();
    return input
      .filter(isLocalNoteIdentity)
      .filter((note) => {
        const key = getNoteIdentityKey(note);
        if (seen.has(key)) {
          return false;
        }

        seen.add(key);
        return true;
      })
      // Every pane shows its own note, so each visible one loads (not only the first two).
      .slice(0, MAX_NOTE_PANES);
  }, [activeDocumentNotes, selectedNote]);

  const read = (note: NoteIdentity) => {
    const owner = ownerOf(note);
    if (!api) throw new Error('Electron API is unavailable.');
    if (!owner) throw new Error('Local Vault is still loading. Try again when it is ready.');
    return readVaultDocument(api, note, owner);
  };
  const documentQueryResults = useQueries({
    queries: selectedDocumentNotes.map((note) => ({
      // Keyed by the folder that holds the note, so opening another folder of the set keeps it.
      queryKey: getLocalVaultDocumentQueryKey(note.id, ownerOf(note)?.vaultId),
      networkMode: 'always' as const,
      queryFn: async ({ signal }) => {
        const document = await read(note);
        signal.throwIfAborted();
        return document;
      },
      enabled: !!api && enabled && !!snapshot,
    })),
    combine: pickDocumentQueryStates,
  });

  const documentQueriesByKey = useMemo(() => {
    const entries = selectedDocumentNotes.map((note, index) => [
      getNoteIdentityKey(note),
      documentQueryResults[index],
    ] as const);
    return new Map(entries);
  }, [documentQueryResults, selectedDocumentNotes]);

  const documentsByKey = useMemo(() => {
    const entries = selectedDocumentNotes.map((note, index) => {
      const result = documentQueryResults[index];
      const value = localDocumentRepositoryValue(result?.data, ownerOf(note));
      // Report read failures like remote ones; earlier data stays only as a fallback.
      const repositoryValue: RepositoryValue<DocumentSummary> | undefined = result?.status === 'error'
        ? { source: 'error', error: stripIpcErrorPrefix(result.error instanceof Error ? result.error.message : String(result.error)), ...(value ? { data: value.data } : {}) }
        : value;
      return [getNoteIdentityKey(note), repositoryValue] as const;
    });
    return new Map(entries);
  }, [documentQueryResults, ownerOf, selectedDocumentNotes]);

  /** The note as it is on disk, or as it was last read when that fails. */
  const refetchByIdentity = async (note: NoteIdentity): Promise<LocalDocumentSummary | undefined> => {
    const query = documentQueriesByKey.get(getNoteIdentityKey(note));
    return query ? (await query.refetch()).data : read(note);
  };

  // The cache as it is now, which can be ahead of documentsByKey until the next render.
  const readLatest = useCallback((note: NoteIdentity) => localDocumentRepositoryValue(
    queryClient.getQueryData<LocalDocumentSummary>(getLocalVaultDocumentQueryKey(note.id, ownerOf(note)?.vaultId)),
    ownerOf(note),
  ), [ownerOf, queryClient]);

  return {
    snapshot,
    snapshotForNote: ownerOf,
    currentFolders: folders,
    currentNotes: notes,
    documentsByKey,
    documentQueries: {
      byKey: documentQueriesByKey,
      documentsByKey,
      readLatest,
      refetchByIdentity,
    },
  };
}
