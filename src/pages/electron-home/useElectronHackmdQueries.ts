import { MAX_NOTE_PANES } from '@/lib/electron-actions';
import { useCallback, useEffect, useMemo } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import type { DocumentSummary, HackDeskElectronAPI, HackmdRequestOptions, RepositoryValue } from '@/lib/electron-api';
import type { PluginProvider } from '@/core/providers/features';
import { runHackmdRequest } from '@/lib/hackmd-requests';

import { pickDocumentQueryStates } from './document-query-states';
import { watchNoteChanges } from './note-changes';
import { getNoteIdentityKey, type NoteIdentity } from './note-workspace';
import { useListsWithMoves } from './pending-moves';
import { readNote, withLastRead } from './read-note';
import {
  EMPTY_FOLDERS,
  EMPTY_NOTES,
  EMPTY_TEAMS,
  getFoldersQueryKey,
  getNoteQueryKey,
  getWorkspaceQueryKey,
  isTokenConfigured,
  unwrapRepositoryValue,
} from './repository';
import type { WorkspaceScope } from './types';
import type { useElectronSettings } from './useElectronSettings';
import { getWorkspacePlace } from './workspace-operations';

type ListRequest<T> = (scheme: string, workspace: string | null, options?: HackmdRequestOptions) => Promise<T>;

const NO_PROVIDERS: readonly PluginProvider[] = [];

/** The lists and notes that HackMD and plugins keep. */
export function useElectronHackmdQueries({
  api,
  pluginProviders = NO_PROVIDERS,
  isLoadingPluginProviders = false,
  settingsQuery,
  scope,
  selectedNote,
  activeDocumentNotes,
}: {
  api?: HackDeskElectronAPI;
  pluginProviders?: readonly PluginProvider[];
  isLoadingPluginProviders?: boolean;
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
  const canList = scope.type === 'plugin' ? pluginProviders.some(({ scheme }) => scheme === scope.provider) : scope.type !== 'local' && hasToken;
  // An open note of a plugin that is turned off stays, with its unsaved text.
  const canReadFrom = useCallback((provider: string) => (
    provider === 'hackmd' ? hasToken : !isLoadingPluginProviders
  ), [hasToken, isLoadingPluginProviders]);
  const queryClient = useQueryClient();
  useEffect(() => (api ? watchNoteChanges(queryClient, api) : undefined), [queryClient, api]);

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

  const list = async <T,>(request: ListRequest<RepositoryValue<T>> | undefined, { queryKey, signal }: { queryKey: readonly unknown[]; signal: AbortSignal }) => {
    if (!api || !request) throw new Error('Electron API is unavailable.');
    const { provider, workspace } = getWorkspacePlace(scope, null);
    return withLastRead(await runHackmdRequest(api.hackmd, signal, request, [provider, workspace]), queryClient.getQueryData<RepositoryValue<T>>(queryKey));
  };
  const {
    data: fetchedNotes,
    isFetching: notesIsFetching,
    isLoading: notesIsLoading,
    refetch: refetchNotes,
  } = useQuery({
    queryKey: getWorkspaceQueryKey(scope),
    queryFn: (context) => list(api?.providers.listNotes, context),
    enabled: !!api && canList,
    // Changes made elsewhere, such as in HackMD's web app, arrive when you come back to the window.
    refetchOnWindowFocus: true,
  });

  const {
    data: fetchedFolders,
    isFetching: foldersIsFetching,
    isLoading: foldersIsLoading,
    refetch: refetchFolders,
  } = useQuery({
    queryKey: getFoldersQueryKey(scope),
    queryFn: (context) => list(api?.providers.listFolders, context),
    enabled: !!api && canList,
    refetchOnWindowFocus: true,
  });

  const { notes: notesData, folders: foldersData } = useListsWithMoves(scope, { notes: fetchedNotes, folders: fetchedFolders });

  const selectedDocumentNotes = useMemo(() => {
    if (scope.type === 'local') return [];

    const notes = [...(activeDocumentNotes ?? [])];
    if (selectedNote && !notes.some((note) => getNoteIdentityKey(note) === getNoteIdentityKey(selectedNote))) {
      notes.unshift(selectedNote);
    }

    const seen = new Set<string>();
    return notes.filter(({ provider }) => canReadFrom(provider)).filter((note) => {
      const key = getNoteIdentityKey(note);
      if (seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    }).slice(0, MAX_NOTE_PANES);
  }, [activeDocumentNotes, canReadFrom, scope.type, selectedNote]);

  const storedDocumentResults = useQueries({
    queries: selectedDocumentNotes.map((note) => ({
      queryKey: getNoteQueryKey(note),
      queryFn: async ({ queryKey, signal }) => {
        if (!api) {
          throw new Error('Electron API is unavailable.');
        }

        return withLastRead(await readNote(api, note, signal), queryClient.getQueryData<RepositoryValue<DocumentSummary>>(queryKey));
      },
      enabled: !!api,
    })),
    combine: pickDocumentQueryStates,
  });

  // A plugin's note says nothing of its folder or when it changed, which its list does.
  const documentQueryResults = useMemo(() => {
    if (scope.type !== 'plugin') return storedDocumentResults;
    const listed = new Map(unwrapRepositoryValue(notesData)?.map((note) => [getNoteIdentityKey(note), note]));
    return storedDocumentResults.map((result) => {
      const document = result.data?.data;
      const note = document && listed.get(getNoteIdentityKey(document));
      return note ? { ...result, data: { ...result.data!, data: { ...document, folderPaths: note.folderPaths, updatedAtMillis: note.updatedAtMillis } } as RepositoryValue<DocumentSummary> } : result;
    });
  }, [notesData, scope.type, storedDocumentResults]);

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

    return readNote(api, note);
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
  const readLatestDocument = useCallback((note: NoteIdentity) => (
    queryClient.getQueryData<RepositoryValue<DocumentSummary>>(getNoteQueryKey(note))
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
      data: canList ? notesData : undefined,
      isFetching: notesIsFetching,
      isLoading: notesIsLoading,
      refetch: refetchNotes,
    },
    foldersQuery: {
      data: canList ? foldersData : undefined,
      isFetching: foldersIsFetching,
      isLoading: foldersIsLoading,
      refetch: refetchFolders,
    },
    documentQuery,
  }), [
    canList,
    documentQuery,
    foldersData,
    foldersIsFetching,
    foldersIsLoading,
    hasToken,
    notesData,
    notesIsFetching,
    notesIsLoading,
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
    currentNotes: canList ? unwrapRepositoryValue(notesData) ?? EMPTY_NOTES : EMPTY_NOTES,
    currentFolders: canList ? unwrapRepositoryValue(foldersData) ?? EMPTY_FOLDERS : EMPTY_FOLDERS,
    document: unwrapRepositoryValue(documentData),
    documentsByKey,
    documentQueries,
    queries,
  };
}
