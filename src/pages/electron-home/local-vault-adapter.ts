import { toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import type { NoteText } from '@/core/providers/note-provider';
import { toPluginNoteSummary } from '@/core/providers/plugin-notes';
import { listVaultFolders, listVaultNotes, toNoteSummary, type LocalNoteListSummary } from '@/core/providers/vault-lists';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary, RepositoryValue } from '@/lib/electron-api';
import type { LocalDocument, LocalVaultSnapshot } from '@/lib/local-vault';
import type { LocalImageContext } from '@/lib/local-image';
import { isHiddenLocalPath } from './hidden-files-preference';

export type LocalDocumentSummary = DocumentSummary & Pick<LocalNoteListSummary, 'localVaultId' | 'localRelativePath' | 'localRevision'>;

export function toDocumentSummary(document: LocalDocument, snapshot: LocalVaultSnapshot): LocalDocumentSummary {
  return {
    ...toNoteSummary(document, snapshot),
    content: document.content,
    localRelativePath: document.relativePath,
    localRevision: document.revision,
  };
}

export function adaptLocalVaultSnapshot(snapshot: LocalVaultSnapshot | null, showHidden = true) {
  if (!snapshot) return { folders: [], notes: [] };
  const isShown = ({ relativePath }: { relativePath: string }) => showHidden || !isHiddenLocalPath(relativePath);
  return { folders: listVaultFolders(snapshot, isShown), notes: listVaultNotes(snapshot, isShown) };
}

/** A note's text, with where its folder has it now. A note that left the folder keeps where `last` had it. */
export function toVaultDocument(
  note: NoteIdentity,
  { title, content, revision = '' }: NoteText,
  snapshot: LocalVaultSnapshot,
  last?: LocalDocumentSummary,
): LocalDocumentSummary {
  const file = snapshot.notes.find(({ id }) => id === note.id);
  return {
    ...(file ? toNoteSummary(file, snapshot) : last ?? { ...toPluginNoteSummary(note, { title }), localVaultId: snapshot.vaultId, localRelativePath: '' }),
    title,
    content,
    localRevision: revision,
  };
}

export async function readVaultDocument(api: HackDeskElectronAPI, note: NoteIdentity, snapshot: LocalVaultSnapshot) {
  const identity = toNoteIdentity(note);
  return toVaultDocument(identity, await api.providers.call(identity.provider, 'read', identity), snapshot);
}

export function localDocumentRepositoryValue(
  document: LocalDocumentSummary | undefined,
  snapshot: LocalVaultSnapshot | null | undefined,
): RepositoryValue<DocumentSummary> | undefined {
  if (!document || !snapshot) return undefined;
  return { source: 'remote', data: toVaultDocument(document, { ...document, revision: document.localRevision }, snapshot, document) };
}

export function getLocalImageContext(document: Pick<NoteSummary, 'id' | 'provider'> | undefined): LocalImageContext | null {
  if (document?.provider !== 'vault') return null;
  const local = document as Partial<LocalDocumentSummary>;
  return local.localVaultId && local.localRelativePath
    ? { vaultId: local.localVaultId, noteId: document.id, relativePath: local.localRelativePath }
    : null;
}
