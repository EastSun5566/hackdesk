import { useCallback } from 'react';
import { useMutation, useMutationState, useQueryClient, type MutationState, type QueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast';
import { isSameNote, toDraftKey, toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import type { SaveResult, SaveTarget } from '@/core/documents/save-notes';
import { workspaceHas } from '@/core/providers/features';
import { getLocalRevision, type LocalDocumentSummary } from '@/core/providers/vault-lists';

import type {
  CreateFolderInput,
  DocumentSummary,
  HackDeskElectronAPI,
  NoteSummary,
  RepositoryValue,
  RestoreTrashResult,
  UpdateFolderInput,
  UpdateNoteInput,
  UploadNoteImageInput,
} from '@/lib/electron-api';
import { readNoteFile } from '@/lib/electron-note-portability';
import type { FolderDropOperation } from '@/lib/hackmd-folder-dnd';
import { REMOTE_NOTE_CHANGED_MESSAGE } from '@/lib/note-errors';
import { TEMPLATES_FOLDER_NAME } from '@/lib/note-templates';
import { cacheSavedVaultNote } from './local-vault-query';
import {
  getNoteQueryKey,
  getWorkspaceQueryKey,
  getScopeStorageKey,
} from './repository';
import { noteVersionsKeys } from './useNoteVersions';
import { noteCommentsKeys } from './useNoteComments';
import { getDone } from './get-done';
import { countTreeItems, describeTreeItems, type TreeItems } from './tree-items';
import { RESTORE_BATCH_SIZE, RESTORE_FAILURE_MESSAGES } from './useTrash';
import type { NoteDocumentDraft } from './note-workspace';
import { draftSyncKey, noteSyncKey, type SyncActivityEvent, type SyncKey } from './note-sync-activity';
import type { SettingsFormInput, WorkspaceScope } from './types';
import { createQuickNoteContent } from './ui';
import { getNewNoteTarget, getNoteOperations, getWorkspaceCapabilities, getWorkspaceOperations, getWorkspacePlace, type NewNoteInput } from './workspace-operations';
import { keepMove, type NoteMove } from './pending-moves';
import { toSavedInWorkspace } from './useUnsavedNotes';

const NOTE_RESTORE_TOAST_MS = 10_000;

export type AddFilesVariables = { notes: File[]; folderPaths: string[]; parentFolderId: string | null };

// Mutation observers receive new options when the workspace changes. Carry the
// initiating callbacks and API closure with each request, including its awaits.
/** Reports each request's progress per note, so tabs show their own save, delete or upload. */
type MutationSync<TVariables> = {
  kind: 'save' | 'delete' | 'upload';
  key: (variables: TVariables) => SyncKey | null;
  report?: (event: SyncActivityEvent) => void;
};

let nextSyncRequestId = 0;

function reportSyncStart<TVariables>(sync: MutationSync<TVariables> | undefined, variables: TVariables) {
  const key = sync?.report ? sync.key(variables) : null;
  if (!sync?.report || !key) return null;
  const requestId = ++nextSyncRequestId;
  if (sync.kind === 'save') sync.report({ type: 'save_started', key, requestId });
  else if (sync.kind === 'delete') sync.report({ type: 'delete_started', key, requestId });
  else sync.report({ type: 'upload_started', key });
  return { key, requestId };
}

function reportSyncEnd<TVariables>(
  sync: MutationSync<TVariables> | undefined,
  started: { key: SyncKey; requestId: number } | null | undefined,
  error: Error | null,
) {
  if (!sync?.report || !started) return;
  const { key, requestId } = started;
  if (sync.kind === 'save') {
    sync.report(error ? { type: 'save_failed', key, requestId, error } : { type: 'save_succeeded', key, requestId });
  } else if (sync.kind === 'delete') {
    sync.report({ type: 'delete_settled', key, requestId });
  } else {
    sync.report({ type: 'upload_settled', key });
  }
}

function useWorkspaceMutation<TData, TVariables>(scope: WorkspaceScope, name: string, operation: {
  mutationFn: (variables: TVariables) => Promise<TData>;
  onSuccess?: (data: TData, variables: TVariables) => void;
  onError?: (error: Error) => void;
  sync?: MutationSync<TVariables>;
  /** Waits for the workspace's other requests with this, so what each one says of the lists is newer. All are pending meanwhile. */
  oneAtATime?: boolean;
}) {
  const queryClient = useQueryClient();
  const scopeKey = getScopeStorageKey(scope);
  type Request = { scopeKey: string | null; variables: TVariables; operation: typeof operation };
  const mutationKey = ['electron', 'workspace-mutation', name, scopeKey];
  const mutation = useMutation({
    mutationKey,
    scope: operation.oneAtATime ? { id: `workspace-mutation ${scopeKey}` } : undefined,
    mutationFn: (request: Request) => request.operation.mutationFn(request.variables),
    onMutate: (request: Request) => ({ sync: reportSyncStart(request.operation.sync, request.variables) }),
    onSuccess: (data, request, context) => {
      reportSyncEnd(request.operation.sync, context?.sync, null);
      request.operation.onSuccess?.(data, request.variables);
    },
    onError: (error: Error, request, context) => {
      reportSyncEnd(request.operation.sync, context?.sync, error);
      request.operation.onError?.(error);
    },
  });
  // Observe the cache so returning to A still shows its pending operation even
  // when the same hook has started another operation in B in the meantime.
  const states = useMutationState({
    filters: { mutationKey: ['electron', 'workspace-mutation', name] },
    select: (entry) => entry.state as MutationState<TData, Error, Request>,
  });
  const current = states.filter((entry) => entry.variables?.scopeKey === scopeKey).at(-1);
  const status = current?.status ?? 'idle';
  const resetObserver = mutation.reset;
  const reset = useCallback(() => {
    resetObserver();
    const cache = queryClient.getMutationCache();
    cache.findAll({ mutationKey: ['electron', 'workspace-mutation', name, scopeKey], exact: true }).forEach((entry) => cache.remove(entry));
  }, [resetObserver, queryClient, name, scopeKey]);
  return {
    ...mutation,
    ...current,
    status,
    data: current?.data,
    error: current?.error ?? null,
    variables: current?.variables?.variables,
    context: current?.context,
    isPaused: current?.isPaused ?? false,
    failureCount: current?.failureCount ?? 0,
    failureReason: current?.failureReason ?? null,
    submittedAt: current?.submittedAt ?? 0,
    isIdle: status === 'idle',
    isPending: status === 'pending',
    isSuccess: status === 'success',
    isError: status === 'error',
    reset,
    mutate: (variables: TVariables) => mutation.mutate({ scopeKey, variables, operation }),
    mutateAsync: (variables: TVariables) => mutation.mutateAsync({ scopeKey, variables, operation }),
  };
}

/** Of several requests that fail alike, one message is enough. */
function showFailure(name: string, error: Error, fallback: string) {
  toast.error(error instanceof Error ? error.message : fallback, { id: name });
}

type UpdateNoteMutationVariables = {
  note: NoteSummary;
  input: Omit<UpdateNoteInput, 'content'>;
  successMessage?: string;
};

/** `newTitle` is for a save that also renames the note. */
export type SaveOptions = { newTitle?: string; successMessage?: string };

/** What a tab has of a saved note, or of the new note `draftId`. */
type SaveNoteVariables = { draft: NoteDocumentDraft } & SaveOptions & (
  { note: DocumentSummary; draftId?: undefined } | { draftId: string; note?: undefined }
);

/** Text without a base of its own started from the note shown. */
function withSavedBase(draft: NoteDocumentDraft, note: DocumentSummary): NoteDocumentDraft {
  const baseRevision = draft.baseRevision ?? getLocalRevision(note);
  return { ...draft, baseTitle: draft.baseTitle ?? note.title, baseContent: draft.baseContent ?? note.content, ...(baseRevision ? { baseRevision } : {}) };
}

/** The note's revision is only for text that started from the note as it is now. */
function getSaveTarget(note: DocumentSummary, { baseTitle = note.title, baseContent = note.content }: NoteDocumentDraft): SaveTarget {
  return { note: toNoteIdentity(note), ...(note.etag && note.title === baseTitle && note.content === baseContent ? { revision: note.etag } : {}) };
}

function upsertNoteInRepositoryValue(
  current: RepositoryValue<NoteSummary[]> | undefined,
  note: NoteSummary,
): RepositoryValue<NoteSummary[]> {
  const data = current?.data ?? [];
  const nextData = [
    note,
    ...data.filter((candidate) => !isSameNote(candidate, note)),
  ];

  return {
    source: current?.source === 'cached' ? 'cached' : 'remote',
    data: nextData,
  };
}

function repositoryDocumentValue(
  current: RepositoryValue<DocumentSummary> | undefined,
  document: DocumentSummary,
): RepositoryValue<DocumentSummary> {
  return {
    source: current?.source === 'cached' ? 'cached' : 'remote',
    data: document,
  };
}

/** Its folder is not in what a save gives, so a note that isn't listed yet waits for the list. */
function cachePluginNote(queryClient: QueryClient, saved: DocumentSummary) {
  const listKey = getWorkspaceQueryKey({ type: 'plugin', label: '', provider: saved.provider });
  const list = queryClient.getQueryData<RepositoryValue<NoteSummary[]>>(listKey);
  if (list?.data?.some((note) => isSameNote(note, saved))) {
    queryClient.setQueryData<RepositoryValue<NoteSummary[]>>(listKey, {
      ...list,
      data: list.data.map((note) => (isSameNote(note, saved) ? { ...note, title: saved.title, updatedAtMillis: Date.now() } : note)),
    });
  } else {
    void queryClient.invalidateQueries({ queryKey: listKey });
  }
  queryClient.setQueryData<RepositoryValue<DocumentSummary>>(getNoteQueryKey(saved), { source: 'remote', data: saved });
}

/**
 * Puts a note that was just saved, here or in another window, where this window reads notes from. `scope` is
 * the open workspace, or null when the note was saved in one that isn't open here.
 */
export function cacheSavedNote(queryClient: QueryClient, scope: WorkspaceScope | null, savedNote: NoteSummary, note: NoteIdentity) {
  if (savedNote.provider === 'vault') {
    cacheSavedVaultNote(queryClient, savedNote as LocalDocumentSummary);
    return;
  }
  if (savedNote.provider !== 'hackmd') {
    cachePluginNote(queryClient, savedNote as DocumentSummary);
    return;
  }
  if (scope?.type === 'personal' || scope?.type === 'team') {
    queryClient.setQueryData<RepositoryValue<NoteSummary[]> | undefined>(
      getWorkspaceQueryKey(scope),
      (current) => upsertNoteInRepositoryValue(current, savedNote),
    );
  }
  queryClient.setQueryData<RepositoryValue<DocumentSummary> | undefined>(
    getNoteQueryKey(note),
    (current) => repositoryDocumentValue(current, savedNote as DocumentSummary),
  );
  // HackMD may save a version with each write. Refresh only version views that are open.
  void queryClient.invalidateQueries({ queryKey: noteVersionsKeys.all(note), refetchType: 'active' });
  // A write can move comment anchors too.
  void queryClient.invalidateQueries({ queryKey: noteCommentsKeys.all(note), refetchType: 'active' });
}

function removeNoteFromRepositoryValue(
  current: RepositoryValue<NoteSummary[]> | undefined,
  note: NoteIdentity,
): RepositoryValue<NoteSummary[]> | undefined {
  if (!current) {
    return current;
  }

  if (!Array.isArray(current.data)) {
    return current;
  }

  return {
    ...current,
    data: current.data.filter((candidate) => !isSameNote(candidate, note)),
  };
}

export function useElectronNoteMutations({
  api,
  scope,
  selectedParentFolderId,
  onSettingsSaved,
  onNoteCreated,
  saveText,
  localVaultId,
  onTextSaved,
  onNoteUpdated,
  onFolderCreated,
  onFolderRenamed,
  onFolderDeleted,
  onNoteDeleted,
  onNoteMoved,
  onSyncActivity,
}: {
  api?: HackDeskElectronAPI;
  scope: WorkspaceScope;
  selectedParentFolderId?: string;
  onSettingsSaved: () => void;
  onNoteCreated: (note: NoteSummary) => void;
  /** Asks the main process to save a note's text. The workspace hears of the save from there, as every window does. */
  saveText?: (draftKey: string, draft: NoteDocumentDraft, target: SaveTarget, newTitle?: string) => Promise<SaveResult>;
  /** The folder this window shows, null while it changes. */
  localVaultId: string | null;
  /** This window's save is done. */
  onTextSaved: (note: NoteSummary) => void;
  onNoteUpdated: (note: NoteSummary) => void;
  onFolderCreated: (folder: { id: string }) => void;
  onFolderRenamed: (folder: { id: string }) => void;
  onFolderDeleted: (folderId: string, parentFolderId: string | null) => void;
  onNoteDeleted: (note: NoteSummary) => void;
  onNoteMoved: (note: NoteSummary) => void;
  /** Receives each note's save, delete and upload progress. */
  onSyncActivity?: (event: SyncActivityEvent) => void;
}) {
  const queryClient = useQueryClient();

  // Resolved when a request starts, from the scope and API of the render that started it.
  const requireApi = () => {
    if (!api) {
      throw new Error('Electron API is unavailable.');
    }
    return api;
  };
  const workspaceOperations = () => getWorkspaceOperations(requireApi(), scope, localVaultId);
  const noteOperations = (note: NoteIdentity) => getNoteOperations(requireApi(), note);
  const { isToldLists } = getWorkspaceCapabilities(scope);

  const clearHackmdQueryCache = useCallback(() => {
    queryClient.removeQueries({ queryKey: ['electron', 'hackmd'] });
  }, [queryClient]);

  const seedWorkspaceNote = useCallback((note: NoteSummary) => {
    // The main process tells of a plugin's new note, and its list says which folder it is in.
    if (note.provider === 'hackmd') {
      queryClient.setQueryData<RepositoryValue<NoteSummary[]> | undefined>(
        getWorkspaceQueryKey(scope),
        (current) => upsertNoteInRepositoryValue(current, note),
      );
    }
    queryClient.setQueryData(
      getNoteQueryKey(note),
      { source: 'remote', data: note },
    );
  }, [queryClient, scope]);

  const updateSettingsMutation = useMutation({
    scope: { id: 'settings' },
    mutationFn: (input: SettingsFormInput) => {
      if (!api) {
        throw new Error('Electron API is unavailable.');
      }

      return api.settings.update(input);
    },
    onSuccess: (nextSettings, input) => {
      queryClient.setQueryData(['electron', 'settings'], nextSettings);
      if (input.hackmdApiToken !== undefined || input.hackmdActiveAccountId !== undefined || input.hackmdRemoveAccountId !== undefined) {
        if (nextSettings.hasHackmdApiToken) {
          void queryClient.invalidateQueries({ queryKey: ['electron', 'hackmd'] });
        } else {
          clearHackmdQueryCache();
        }
      }
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to save settings.'),
  });

  const submitSettings = async (input: SettingsFormInput) => {
    try {
      // Settings saves at once and stays open; only failures surface.
      await updateSettingsMutation.mutateAsync(input);
    } catch {
      // The mutation reports persistence errors and leaves Settings open.
    }
  };

  const importHackmdCliTokenMutation = useMutation({
    mutationFn: async () => {
      if (!api) {
        throw new Error('Electron API is unavailable.');
      }

      return api.settings.importHackmdCliToken();
    },
    onSuccess: (result) => {
      queryClient.setQueryData(['electron', 'settings'], result.settings);
      void queryClient.invalidateQueries({ queryKey: ['electron', 'hackmd'] });
      onSettingsSaved();
      toast.success('Imported hackmd-cli token.');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to import hackmd-cli token.'),
  });

  const disconnectHackmdMutation = useMutation({
    mutationFn: () => {
      if (!api) {
        throw new Error('Electron API is unavailable.');
      }

      return api.settings.update({
        hackmdApiToken: '',
        onboarding: { hackmdTokenSetupDeferred: true },
      });
    },
    onSuccess: (nextSettings) => {
      queryClient.setQueryData(['electron', 'settings'], nextSettings);
      clearHackmdQueryCache();
      onSettingsSaved();
      toast.success('HackMD disconnected.');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to disconnect HackMD.'),
  });

  const createNoteMutation = useWorkspaceMutation(scope, 'create-note', {
    mutationFn: (title: string) => workspaceOperations().createNote({
      title,
      content: createQuickNoteContent(title),
      parentFolderId: selectedParentFolderId,
    }),
    onSuccess: (createdNote) => {
      if (!isToldLists) {
        seedWorkspaceNote(createdNote);
      }
      onNoteCreated(createdNote);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to create note.'),
  });

  const saveNoteMutation = useWorkspaceMutation(scope, 'save-note', {
    sync: { kind: 'save', key: (variables) => (variables.note ? noteSyncKey(variables.note) : draftSyncKey(variables.draftId)), report: onSyncActivity },
    mutationFn: async ({ note, draftId, draft, newTitle }: SaveNoteVariables) => {
      if (!saveText) throw new Error('Electron API is unavailable.');
      const result = await saveText(
        note ? toDraftKey(note) : `draft:${draftId}`,
        note ? withSavedBase(draft, note) : draft,
        note ? getSaveTarget(note, draft) : getNewNoteTarget(scope, selectedParentFolderId, localVaultId),
        newTitle,
      );
      if (result.status === 'saved') return result.saved && toSavedInWorkspace(result.saved).note;
      // Shows the newer version so it can be compared.
      const { latest } = result;
      queryClient.setQueryData<RepositoryValue<DocumentSummary>>(
        getNoteQueryKey(latest),
        { source: 'remote', data: latest },
      );
      throw new Error(REMOTE_NOTE_CHANGED_MESSAGE);
    },
    onSuccess: (savedNote, { draftId, successMessage }) => {
      if (savedNote) onTextSaved(savedNote);
      if (draftId) void queryClient.invalidateQueries({ queryKey: getWorkspaceQueryKey(scope), refetchType: 'inactive' });
      // Routine saves show in the tab and the editor header; only a named change gets a toast.
      if (successMessage) toast.success(successMessage);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to save note.'),
  });

  const duplicateNoteMutation = useWorkspaceMutation(scope, 'duplicate-note', {
    mutationFn: (note: NoteSummary) => workspaceOperations().duplicateNote(note),
    onSuccess: (createdNote) => {
      if (!isToldLists) {
        seedWorkspaceNote(createdNote);
      }
      onNoteCreated(createdNote);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to duplicate note.'),
  });

  /** Copies a note into the Templates folder, creating the folder the first time. */
  const saveAsTemplateMutation = useWorkspaceMutation(scope, 'save-as-template', {
    mutationFn: (input: { title: string; content: string; templatesFolderId: string | null }) => workspaceOperations().saveTemplate(input),
    onSuccess: (createdNote) => {
      if (!isToldLists) {
        seedWorkspaceNote(createdNote);
      }
      toast.success(`Saved “${createdNote.title || 'Untitled'}” to ${TEMPLATES_FOLDER_NAME}.`);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to save the template.'),
  });

  const importMarkdownNoteMutation = useWorkspaceMutation(scope, 'import-note', {
    mutationFn: (input: NewNoteInput) => workspaceOperations().importNote(input),
    onSuccess: (createdNote) => {
      if (!isToldLists) {
        seedWorkspaceNote(createdNote);
      }
      onNoteCreated(createdNote);
      toast.success('Markdown note imported.');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to import markdown note.'),
  });

  /** Adds what was dropped or pasted one by one, so one that can't be added doesn't stop the others. */
  const addFilesMutation = useWorkspaceMutation(scope, 'add-files', {
    mutationFn: async ({ notes, folderPaths, parentFolderId }: AddFilesVariables) => {
      const { provider, workspace } = getWorkspacePlace(scope, localVaultId);
      const added = { notes: [] as DocumentSummary[], folders: [] as { id: string }[], errors: [] as unknown[] };
      for (const path of folderPaths) {
        await requireApi().providers.call(provider, 'importFolder', workspace!, { path, parent: parentFolderId })
          .then((folder) => added.folders.push(folder), (error: unknown) => added.errors.push(error));
      }
      for (const file of notes) {
        await readNoteFile(file, workspaceHas(scope, 'files'))
          .then((note) => workspaceOperations().importNote({ ...note, parentFolderId }))
          .then((note) => added.notes.push(note), (error: unknown) => added.errors.push(error));
      }
      return added;
    },
    onSuccess: ({ notes, folders, errors }) => {
      if (!isToldLists) notes.forEach(seedWorkspaceNote);
      const count = notes.length + folders.length;
      if (count > 1) toast.success(`Added ${count} items.`);
      else if (notes.length) onNoteCreated(notes[0]);
      else if (folders.length) onFolderCreated(folders[0]);
      const [error] = errors;
      const reason = error instanceof Error ? error.message : 'Failed to add the files.';
      if (error) toast.error(errors.length > 1 ? `${errors.length} items could not be added. ${reason}` : reason);
    },
  });

  const createFolderMutation = useWorkspaceMutation(scope, 'create-folder', {
    /** Without `parent` it goes in the selected folder. */
    mutationFn: async ({ parent = selectedParentFolderId || null, ...input }: Omit<CreateFolderInput, 'parentFolderId'> & { parent?: string | null }) => {
      const { provider, workspace } = getWorkspacePlace(scope, localVaultId);
      return requireApi().providers.call(provider, 'createFolder', workspace, { ...input, parent });
    },
    onSuccess: (createdFolder) => {
      onFolderCreated(createdFolder);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to create folder.'),
  });

  /** Changes a note's title, tags or sharing. Its text goes through `saveNoteMutation`. */
  const updateNoteMutation = useWorkspaceMutation(scope, 'update-note', {
    sync: { kind: 'save', key: (variables) => noteSyncKey(variables.note), report: onSyncActivity },
    mutationFn: async ({ note, input }: UpdateNoteMutationVariables) => noteOperations(note).updateNote(note, {
      ...input,
      ...(input.title !== undefined ? { title: input.title.trim() || 'Untitled' } : {}),
    }),
    onSuccess: (updatedNote, variables) => {
      onNoteUpdated(updatedNote);
      cacheSavedNote(queryClient, scope, updatedNote, variables.note);
      if (variables.successMessage) toast.success(variables.successMessage);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to save note.'),
  });

  const uploadNoteImageMutation = useWorkspaceMutation(scope, 'upload-image', {
    sync: { kind: 'upload', key: (variables) => noteSyncKey(variables.note), report: onSyncActivity },
    mutationFn: ({ note, input, signal }: { note: DocumentSummary; input: UploadNoteImageInput; signal?: AbortSignal }) => (
      noteOperations(note).uploadImage(note, input, signal)
    ),
    onSuccess: (_uploadedImage, { note }) => {
      if (note.provider === 'hackmd') {
        void queryClient.invalidateQueries({
          queryKey: getNoteQueryKey(note),
        });
      }
    },
  });

  const deleteNoteMutation = useWorkspaceMutation(scope, 'delete-note', {
    oneAtATime: true,
    sync: { kind: 'delete', key: (note) => noteSyncKey(note), report: onSyncActivity },
    mutationFn: async (note: NoteSummary) => {
      await requireApi().providers.call(note.provider, 'deleteNote', toNoteIdentity(note));
      return note;
    },
    onSuccess: (note) => {
      if (!isToldLists) {
        queryClient.setQueryData<RepositoryValue<NoteSummary[]> | undefined>(
          getWorkspaceQueryKey(scope),
          (current) => removeNoteFromRepositoryValue(current, note),
        );
      }
      onNoteDeleted(note);
    },
    onError: (error) => showFailure('delete-note', error, 'Failed to delete note.'),
  });

  const restoreNotesMutation = useWorkspaceMutation(scope, 'restore-notes', {
    mutationFn: async (notes: NoteSummary[]) => {
      const { provider, workspace } = notes[0];
      const outcomes: RestoreTrashResult = {};
      for (let start = 0; start < notes.length; start += RESTORE_BATCH_SIZE) {
        const ids = notes.slice(start, start + RESTORE_BATCH_SIZE).map(({ id }) => id);
        Object.assign(outcomes, await requireApi().providers.call(provider, 'restoreNotes', workspace, ids));
      }
      return { restored: notes.filter(({ id }) => outcomes[id]?.status === 'success'), failed: Object.values(outcomes).find((outcome) => outcome.status === 'failure') };
    },
    onSuccess: ({ restored, failed }) => {
      if (restored.length > 0) toast.success(`Restored ${restored.length === 1 ? `“${restored[0].title || 'Untitled'}”` : describeTreeItems({ notes: restored, folders: [] })}.`);
      if (failed) toast.error(RESTORE_FAILURE_MESSAGES[failed.reason]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to restore note.'),
  });

  const moveNoteMutation = useWorkspaceMutation(scope, 'move-note', {
    oneAtATime: true,
    mutationFn: async ({ note, targetFolderId, title }: NoteMove) => {
      const { kind, document } = await requireApi().providers.call(note.provider, 'moveNote', toNoteIdentity(note), targetFolderId, ...(title === undefined ? [] : [title]));
      // Moving a file saves no text, so the tab keeps the revision its text is based on.
      return { note: kind === 'vault' ? { ...document, content: null } : document, targetFolderId };
    },
    onSuccess: ({ note, targetFolderId }) => {
      if (!isToldLists) keepMove(queryClient, scope, { name: 'move-note', variables: { note, targetFolderId } });
      onNoteMoved(note);
    },
    onError: (error) => showFailure('move-note', error, 'Failed to move note.'),
  });

  const renameFolderMutation = useWorkspaceMutation(scope, 'rename-folder', {
    mutationFn: async ({ folderId, input }: { folderId: string; input: Omit<UpdateFolderInput, 'parentFolderId'> }) => {
      const name = (input.name ?? '').trim();
      if (!name) {
        throw new Error('Folder name is required.');
      }
      const { provider, workspace } = getWorkspacePlace(scope, localVaultId);
      return requireApi().providers.call(provider, 'updateFolder', workspace, folderId, { ...input, name });
    },
    onSuccess: (updatedFolder) => {
      onFolderRenamed(updatedFolder);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to rename folder.'),
  });

  const deleteFolderMutation = useWorkspaceMutation(scope, 'delete-folder', {
    oneAtATime: true,
    mutationFn: async ({ folderId, parentFolderId }: { folderId: string; parentFolderId: string | null }) => {
      const { provider, workspace } = getWorkspacePlace(scope, localVaultId);
      await requireApi().providers.call(provider, 'deleteFolder', workspace, folderId);
      return { folderId, parentFolderId };
    },
    onSuccess: ({ folderId, parentFolderId }) => {
      onFolderDeleted(folderId, parentFolderId);
    },
    onError: (error) => showFailure('delete-folder', error, 'Failed to delete folder.'),
  });

  /** Says what is gone, with a way to take it back where there is one. */
  const showDeleted = ({ notes, folders }: { notes: NoteSummary[]; folders: unknown[] }) => {
    const count = countTreeItems({ notes, folders });
    if (count === 0) return;
    // HackMD keeps deleted personal notes in its trash. Team notes and folders have no restore endpoint.
    const canRestore = folders.length === 0 && notes.every((note) => noteOperations(note).restoresFromTrash);
    toast.success(`${count > 1 ? describeTreeItems({ notes, folders }) : notes.length ? 'Note' : 'Folder'} deleted.`, canRestore ? {
      duration: NOTE_RESTORE_TOAST_MS,
      action: { label: 'Undo', onClick: () => restoreNotesMutation.mutate(notes) },
    } : undefined);
  };

  /** Deletes notes and folders, and says once what is gone. */
  const deleteItems = async (items: TreeItems) => {
    const [notes, folders] = await Promise.all([
      getDone(items.notes.map((note) => deleteNoteMutation.mutateAsync(note))),
      getDone(items.folders.map(({ id, parentId }) => deleteFolderMutation.mutateAsync({ folderId: id, parentFolderId: parentId }))),
    ]);
    showDeleted({ notes, folders });
  };

  /** Deletes one, and fails when that does. */
  const deleteItem = async (item: { note: NoteSummary } | { folder: { id: string; parentId: string | null } }) => {
    if ('note' in item) showDeleted({ notes: [await deleteNoteMutation.mutateAsync(item.note)], folders: [] });
    else showDeleted({ notes: [], folders: [await deleteFolderMutation.mutateAsync({ folderId: item.folder.id, parentFolderId: item.folder.parentId })] });
  };

  const moveFolderMutation = useWorkspaceMutation(scope, 'move-folder', {
    oneAtATime: true,
    mutationFn: async ({ folderId, ...move }: FolderDropOperation) => {
      const { provider, workspace } = getWorkspacePlace(scope, localVaultId);
      return requireApi().providers.call(provider, 'moveFolder', workspace, folderId, move);
    },
    onSuccess: (_moved, variables) => {
      if (!isToldLists) keepMove(queryClient, scope, { name: 'move-folder', variables });
    },
    onError: (error) => showFailure('move-folder', error, 'Failed to move folder.'),
  });

  return {
    updateSettingsMutation,
    submitSettings,
    disconnectHackmdMutation,
    importHackmdCliTokenMutation,
    createNoteMutation,
    saveNoteMutation,
    duplicateNoteMutation,
    saveAsTemplateMutation,
    importMarkdownNoteMutation,
    addFilesMutation,
    createFolderMutation,
    renameFolderMutation,
    deleteFolderMutation,
    deleteItems,
    deleteItem,
    moveFolderMutation,
    moveNoteMutation,
    updateNoteMutation,
    uploadNoteImageMutation,
    deleteNoteMutation,
  };
}
