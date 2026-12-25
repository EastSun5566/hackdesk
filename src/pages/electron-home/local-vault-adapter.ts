import { toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import type { NoteText, WorkspaceLists } from '@/core/providers/note-provider';
import { toPluginNoteSummary } from '@/core/providers/plugin-notes';
import { findVaultNote, listVaultFolders, listVaultNotes, type LocalDocumentSummary } from '@/core/providers/vault-lists';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary, RepositoryValue } from '@/lib/electron-api';
import type { LocalImageContext } from '@/lib/local-image';
import { isHiddenLocalPath } from './hidden-files-preference';

export function toShownVaultLists(lists: WorkspaceLists | null, showHidden = true) {
  if (!lists) return { folders: [], notes: [] };
  const isShown = (path: string) => showHidden || !isHiddenLocalPath(path);
  return { folders: listVaultFolders(lists, isShown), notes: listVaultNotes(lists, isShown) };
}

/** A note's text, with where its folder has it now. A note that left the folder keeps where `last` had it. */
export function toVaultDocument(
  note: NoteIdentity,
  { title, content, revision = '' }: NoteText,
  lists: WorkspaceLists,
  last?: LocalDocumentSummary,
): LocalDocumentSummary {
  return {
    ...(findVaultNote(lists, note.id) ?? last ?? { ...toPluginNoteSummary(note, { title }), localVaultId: lists.workspace, localRelativePath: '' }),
    title,
    content,
    localRevision: revision,
  };
}

export async function readVaultDocument(api: HackDeskElectronAPI, note: NoteIdentity, lists: WorkspaceLists) {
  const identity = toNoteIdentity(note);
  return toVaultDocument(identity, await api.providers.call(identity.provider, 'read', identity), lists);
}

export function localDocumentRepositoryValue(
  document: LocalDocumentSummary | undefined,
  lists: WorkspaceLists | null | undefined,
): RepositoryValue<DocumentSummary> | undefined {
  if (!document || !lists) return undefined;
  return { source: 'remote', data: toVaultDocument(document, { ...document, revision: document.localRevision }, lists, document) };
}

export function getLocalImageContext(document: Pick<NoteSummary, 'id' | 'provider'> | undefined): LocalImageContext | null {
  if (document?.provider !== 'vault') return null;
  const local = document as Partial<LocalDocumentSummary>;
  return local.localVaultId && local.localRelativePath
    ? { vaultId: local.localVaultId, noteId: document.id, relativePath: local.localRelativePath }
    : null;
}
