import { MAX_NOTE_PANES } from '@/lib/electron-actions';
import { useCallback, useMemo } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import type { DocumentSummary, HackDeskElectronAPI, RepositoryValue } from '@/lib/electron-api';
import { runHackmdRequest } from '@/lib/hackmd-requests';
import { useHistoryDismissals, withoutDismissedHistory } from '@/lib/history-dismissals';

import { pickDocumentQueryStates } from './document-query-states';
import { getNoteIdentityKey, type NoteIdentity } from './note-workspace';
import {
  EMPTY_FOLDER_ORDER,
  EMPTY_FOLDERS,
  EMPTY_NOTES,
  EMPTY_TEAMS,
  getFolderOrderQueryKey,
  getFoldersQueryKey,
  getWorkspaceQueryKey,
  isTokenConfigured,
  unwrapRepositoryValue,
} from './repository';
import type { WorkspaceScope } from './types';
import type { useElectronSettings } from './useElectronSettings';

export function useElectronHackmdQueries({
  api,
  settingsQuery,
  scope,
  selectedNote,
  activeDocumentNotes,
}: {
  api?: HackDeskElectronAPI;
  settingsQuery: ReturnType<typeof useElectronSettings>;
  scope: WorkspaceScope;
  selectedNote: NoteIdentity | null;
  activeDocumentNotes?: NoteIdentity[];
}) {
  const {
    data: settings,
    isFetching: settingsIsFetching,
    isLoading: settingsIsLoading,
    refetch: refetchSettings,
  } = settingsQuery;
  const hasToken = isTokenConfigured(settings);
  const remoteScope = scope.type !== 'local';

  const {
    data: userData,
    isFetching: userIsFetching,
    isLoading: userIsLoading,
    refetch: refetchUser,
  } = useQuery({
    queryKey: ['electron', 'hackmd', 'current-user'],
    queryFn: ({ signal }) => api ? runHackmdRequest(api.hackmd, signal, api.hackmd.getCurrentUser, []) : Promise.resolve(undefined),
    enabled: !!api && hasToken,
  });
  const {
    data: teamsData,
    isFetching: teamsIsFetching,
    isLoading: teamsIsLoading,
    refetch: refetchTeams,
  } = useQuery({
    queryKey: ['electron', 'hackmd', 'teams'],
    queryFn: ({ signal }) => api ? runHackmdRequest(api.hackmd, signal, api.hackmd.listTeams, []) : Promise.resolve(undefined),
    enabled: !!api && hasToken,
  });

  const {
    data: fetchedNotesData,
    isFetching: notesIsFetching,
    isLoading: notesIsLoading,
    refetch: refetchNotes,
  } = useQuery({
    queryKey: getWorkspaceQueryKey(scope),
    queryFn: ({ signal }) => {
      if (!api) {
        throw new Error('Electron API is unavailable.');
      }

      if (scope.type === 'team') {
        return runHackmdRequest(api.hackmd, signal, api.hackmd.listTeamNotes, [scope.teamPath]);
      }

      return scope.type === 'history'
        ? runHackmdRequest(api.hackmd, signal, api.hackmd.listHistory, [40])
        : runHackmdRequest(api.hackmd, signal, api.hackmd.listNotes, []);
    },
    enabled: !!api && hasToken && remoteScope,
    // Changes made in HackMD's web app arrive when you come back to the window.
    refetchOnWindowFocus: true,
  });

  // Notes removed from History stay in HackMD's history, so they are hidden here.
  const historyDismissals = useHistoryDismissals(settings?.hackmdAccounts?.activeAccountId);
  const notesData = useMemo(() => (
    scope.type === 'history' && fetchedNotesData?.data
      ? { ...fetchedNotesData, data: withoutDismissedHistory(fetchedNotesData.data, historyDismissals) }
      : fetchedNotesData
  ), [fetchedNotesData, historyDismissals, scope.type]);

  const {
    data: foldersData,
    isFetching: foldersIsFetching,
    isLoading: foldersIsLoading,
    refetch: refetchFolders,
  } = useQuery({
    queryKey: getFoldersQueryKey(scope),
    queryFn: ({ signal }) => {
      if (!api) {
        throw new Error('Electron API is unavailable.');
      }

      if (scope.type === 'team') {
        return runHackmdRequest(api.hackmd, signal, api.hackmd.listTeamFolders, [scope.teamPath]);
      }

      return runHackmdRequest(api.hackmd, signal, api.hackmd.listFolders, []);
    },
    enabled: !!api && hasToken && remoteScope && scope.type !== 'history',
    refetchOnWindowFocus: true,
  });

  const {
    data: folderOrderData,
    isFetching: folderOrderIsFetching,
    isLoading: folderOrderIsLoading,
    refetch: refetchFolderOrder,
  } = useQuery({
    queryKey: getFolderOrderQueryKey(scope),
    queryFn: ({ signal }) => {
      if (!api) {
        throw new Error('Electron API is unavailable.');
      }

      if (scope.type === 'team') {
        return runHackmdRequest(api.hackmd, signal, api.hackmd.getTeamFolderOrder, [scope.teamPath]);
      }

      return runHackmdRequest(api.hackmd, signal, api.hackmd.getFolderOrder, []);
    },
    enabled: !!api && hasToken && remoteScope && scope.type !== 'history',
    refetchOnWindowFocus: true,
  });

  const selectedDocumentNotes = useMemo(() => {
    if (!hasToken || !remoteScope) {
      return [];
    }

    const notes = [...(activeDocumentNotes ?? [])];
    if (selectedNote && !notes.some((note) => getNoteIdentityKey(note) === getNoteIdentityKey(selectedNote))) {
      notes.unshift(selectedNote);
    }

    const seen = new Set<string>();
    return notes.filter((note) => {
      const key = getNoteIdentityKey(note);
      if (seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    }).slice(0, MAX_NOTE_PANES);
  }, [activeDocumentNotes, hasToken, remoteScope, selectedNote]);

  const documentQueryResults = useQueries({
    queries: selectedDocumentNotes.map((note) => ({
      queryKey: ['electron', 'hackmd', 'note', note.teamPath ?? null, note.id],
      queryFn: ({ signal }) => {
        if (!api) {
          throw new Error('Electron API is unavailable.');
        }

        return runHackmdRequest(api.hackmd, signal, api.hackmd.getNote, [note.id, note.teamPath]);
      },
      enabled: !!api && hasToken && !!note,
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

  const selectedDocumentQuery = selectedNote
    ? documentQueriesByKey.get(getNoteIdentityKey(selectedNote))
    : undefined;
  const documentData = selectedDocumentQuery?.data;
  const documentIsFetching = selectedDocumentQuery?.isFetching ?? false;
  const documentIsLoading = selectedDocumentQuery?.isLoading ?? false;
  const documentsByKey = useMemo(() => {
    const entries = selectedDocumentNotes.map((note, index) => [
      getNoteIdentityKey(note),
      documentQueryResults[index]?.data,
    ] as const);
    return new Map(entries);
  }, [documentQueryResults, selectedDocumentNotes]);

  const refetchDocumentByIdentity = useCallback((note: NoteIdentity) => {
    const query = documentQueriesByKey.get(getNoteIdentityKey(note));
    if (query) {
      return query.refetch();
    }

    if (!api) {
      return Promise.reject(new Error('Electron API is unavailable.'));
    }

    return api.hackmd.getNote(note.id, note.teamPath);
  }, [api, documentQueriesByKey]);
  const refetchSelectedDocument = useCallback(() => {
    if (!selectedNote) {
      return Promise.reject(new Error('No note selected.'));
    }

    return refetchDocumentByIdentity(selectedNote);
  }, [refetchDocumentByIdentity, selectedNote]);

  const documentQuery = useMemo(() => ({
    data: documentData,
    isFetching: documentIsFetching,
    isLoading: documentIsLoading,
    refetch: refetchSelectedDocument,
  }), [documentData, documentIsFetching, documentIsLoading, refetchSelectedDocument]);

  // The cache as it is now, which can be ahead of documentsByKey until the next render.
  const queryClient = useQueryClient();
  const readLatestDocument = useCallback((note: NoteIdentity) => (
    queryClient.getQueryData<RepositoryValue<DocumentSummary>>(['electron', 'hackmd', 'note', note.teamPath ?? null, note.id])
  ), [queryClient]);

  const documentQueries = useMemo(() => ({
    byKey: documentQueriesByKey,
    documentsByKey,
    readLatest: readLatestDocument,
    refetchByIdentity: refetchDocumentByIdentity,
  }), [documentQueriesByKey, documentsByKey, readLatestDocument, refetchDocumentByIdentity]);

  const queries = useMemo(() => ({
    settingsQuery: {
      data: settings,
      isFetching: settingsIsFetching,
      isLoading: settingsIsLoading,
      refetch: refetchSettings,
    },
    userQuery: {
      data: hasToken ? userData : undefined,
      isFetching: userIsFetching,
      isLoading: userIsLoading,
      refetch: refetchUser,
    },
    teamsQuery: {
      data: hasToken ? teamsData : undefined,
      isFetching: teamsIsFetching,
      isLoading: teamsIsLoading,
      refetch: refetchTeams,
    },
    notesQuery: {
      data: hasToken ? notesData : undefined,
      isFetching: notesIsFetching,
      isLoading: notesIsLoading,
      refetch: refetchNotes,
    },
    foldersQuery: {
      data: hasToken ? foldersData : undefined,
      isFetching: foldersIsFetching,
      isLoading: foldersIsLoading,
      refetch: refetchFolders,
    },
    folderOrderQuery: {
      data: hasToken ? folderOrderData : undefined,
      isFetching: folderOrderIsFetching,
      isLoading: folderOrderIsLoading,
      refetch: refetchFolderOrder,
    },
    documentQuery,
  }), [
    documentQuery,
    folderOrderData,
    folderOrderIsFetching,
    folderOrderIsLoading,
    foldersData,
    foldersIsFetching,
    foldersIsLoading,
    hasToken,
    notesData,
    notesIsFetching,
    notesIsLoading,
    refetchFolderOrder,
    refetchFolders,
    refetchNotes,
    refetchSettings,
    refetchTeams,
    refetchUser,
    settings,
    settingsIsFetching,
    settingsIsLoading,
    teamsData,
    teamsIsFetching,
    teamsIsLoading,
    userData,
    userIsFetching,
    userIsLoading,
  ]);

  return {
    settings,
    hasToken,
    user: hasToken ? unwrapRepositoryValue(userData) : undefined,
    teams: hasToken ? unwrapRepositoryValue(teamsData) ?? EMPTY_TEAMS : EMPTY_TEAMS,
    currentNotes: hasToken ? unwrapRepositoryValue(notesData) ?? EMPTY_NOTES : EMPTY_NOTES,
    currentFolders: hasToken ? unwrapRepositoryValue(foldersData) ?? EMPTY_FOLDERS : EMPTY_FOLDERS,
    currentFolderOrder: hasToken
      ? unwrapRepositoryValue(folderOrderData) ?? EMPTY_FOLDER_ORDER
      : EMPTY_FOLDER_ORDER,
    document: hasToken ? unwrapRepositoryValue(documentData) : undefined,
    documentsByKey,
    documentQueries,
    queries,
  };
}
