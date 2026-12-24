import { listVaultFolders, listVaultNotes, toNoteSummary, type LocalNoteListSummary } from '@/core/providers/vault-lists';
import type { DocumentSummary, NoteSummary, RepositoryValue } from '@/lib/electron-api';
import { LOCAL_VAULT_TEAM_PATH, type LocalDocument, type LocalRevision, type LocalVaultSnapshot } from '@/lib/local-vault';
import type { LocalImageContext } from '@/lib/local-image';
import { isHiddenLocalPath } from './hidden-files-preference';

export { LOCAL_VAULT_TEAM_PATH };

export type LocalDocumentSummary = DocumentSummary & {
  localVaultId: string;
  localRelativePath: string;
  localRevision: LocalRevision;
};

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

export function localDocumentRepositoryValue(
  document: LocalDocument | undefined,
  snapshot: LocalVaultSnapshot | null | undefined,
): RepositoryValue<DocumentSummary> | undefined {
  if (!document || !snapshot) {
    return undefined;
  }

  return {
    source: 'remote',
    data: toDocumentSummary(document, snapshot),
  };
}

export function getLocalParentPathFromRelativePath(relativePath: string | null | undefined) {
  if (!relativePath) {
    return null;
  }

  const slashIndex = relativePath.lastIndexOf('/');
  return slashIndex === -1 ? null : relativePath.slice(0, slashIndex);
}

export function getLocalRevision(value: unknown): LocalRevision | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const revision = (value as Partial<LocalNoteListSummary>).localRevision;
  return revision
    && typeof revision.contentHash === 'string'
    && typeof revision.mtimeMs === 'number'
    ? revision
    : null;
}

export function getLocalImageContext(document: Pick<NoteSummary, 'id' | 'workspace'> | undefined): LocalImageContext | null {
  if (document?.workspace !== LOCAL_VAULT_TEAM_PATH) return null;
  const local = document as Partial<LocalDocumentSummary>;
  return local.localVaultId && local.localRelativePath
    ? { vaultId: local.localVaultId, noteId: document.id, relativePath: local.localRelativePath }
    : null;
}

export function localRevisionsEqual(left: LocalRevision | null | undefined, right: LocalRevision | null | undefined) {
  return Boolean(
    left
    && right
    && left.contentHash === right.contentHash
    && left.mtimeMs === right.mtimeMs,
  );
}
