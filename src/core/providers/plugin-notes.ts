import type { DocumentSummary, FolderSummary, NoteSummary } from '@/lib/electron-api';

import type { NoteIdentity } from '../documents/document-key';

/** A plugin's note as the UI lists it. What the plugin doesn't say is as for a file of the user's own. */
export function toPluginNoteSummary({ provider, workspace, id }: NoteIdentity, { title, updatedAt = null, folderPaths = [] }: {
  title: string;
  updatedAt?: number | null;
  folderPaths?: FolderSummary[];
}): NoteSummary {
  return {
    provider, workspace, id, title, folderPaths,
    description: '', tags: [], content: null, shortId: id, permalink: null, publishLink: '', userPath: null, lastChangeUser: null,
    createdAtMillis: null, updatedAtMillis: updatedAt, publishedAtMillis: null, tagsUpdatedAtMillis: null, titleUpdatedAtMillis: null,
    publishType: 'view', readPermission: 'owner', writePermission: 'owner',
  };
}

/** Its text says nothing of its folder or when it changed, which only the list has. */
export const toPluginDocument = (note: NoteIdentity, { title, content, revision }: { title: string; content: string; revision?: string }): DocumentSummary => (
  { ...toPluginNoteSummary(note, { title }), content, etag: revision ?? null }
);
