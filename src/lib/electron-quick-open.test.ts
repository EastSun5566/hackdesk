import { describe, expect, it } from 'vitest';

import type { FolderSummary, NoteSummary } from './electron-api';
import {
  getQuickOpenFolderResults,
  getQuickOpenNoteResults,
  getQuickOpenRecentNoteResults,
} from './electron-quick-open';
import { buildHackmdFolderTree, UNFILED_FOLDER_ID } from './hackmd-folders';

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id' | 'title'>): NoteSummary {
  return {
    id: input.id,
    title: input.title,
    description: input.description ?? '',
    tags: input.tags ?? [],
    updatedAtMillis: input.updatedAtMillis ?? null,
    createdAtMillis: input.createdAtMillis ?? null,
    publishedAtMillis: input.publishedAtMillis ?? null,
    tagsUpdatedAtMillis: input.tagsUpdatedAtMillis ?? null,
    titleUpdatedAtMillis: input.titleUpdatedAtMillis ?? null,
    content: input.content ?? null,
    publishLink: input.publishLink ?? '',
    shortId: input.shortId ?? input.id,
    permalink: input.permalink ?? null,
    provider: input.provider ?? 'hackmd',
    workspace: input.workspace ?? null,
    userPath: input.userPath ?? null,
    publishType: input.publishType ?? 'edit',
    readPermission: input.readPermission ?? 'owner',
    writePermission: input.writePermission ?? 'owner',
    lastChangeUser: input.lastChangeUser ?? null,
    folderPaths: input.folderPaths ?? [],
  };
}

const folder: FolderSummary = {
  id: 'folder-1',
  name: 'Projects',
  description: null,
  icon: null,
  color: null,
  parentId: null,
  clientId: null,
  createdAtMillis: 1,
  updatedAtMillis: 1,
};

const childFolder: FolderSummary = {
  ...folder,
  id: 'folder-2',
  name: 'Archive',
  parentId: 'folder-1',
};

describe('electron quick open', () => {
  it('matches notes using finder query fields', () => {
    const tree = buildHackmdFolderTree([
      note({ id: 'older', title: 'Older', tags: ['product'], updatedAtMillis: 1, folderPaths: [folder] }),
      note({ id: 'newer', title: 'Newer', description: 'Roadmap', updatedAtMillis: 2 }),
    ], [folder]);

    expect(getQuickOpenNoteResults(tree, '').map((entry) => entry.note.id)).toEqual(['newer', 'older']);
    expect(getQuickOpenNoteResults(tree, 'product').map((entry) => entry.note.id)).toEqual(['older']);
    expect(getQuickOpenNoteResults(tree, 'roadmap').map((entry) => entry.note.id)).toEqual(['newer']);
    expect(getQuickOpenNoteResults(tree, 'projects').map((entry) => entry.note.id)).toEqual(['older']);
  });

  it('tolerates typos across notes and folders', () => {
    const tree = buildHackmdFolderTree([
      note({ id: 'roadmap', title: 'Roadmap' }),
    ], [childFolder]);

    expect(getQuickOpenNoteResults(tree, 'roadmp').map((entry) => entry.note.id)).toEqual(['roadmap']);
    expect(getQuickOpenFolderResults(tree, 'archve').map((entry) => entry.id)).toEqual(['folder-2']);
  });

  it('ranks note quick-open results by title match, recent tier, metadata, and updated time', () => {
    const tree = buildHackmdFolderTree([
      note({ id: 'metadata', title: 'Other', tags: ['alpha'], updatedAtMillis: 100 }),
      note({ id: 'contains-recent', title: 'Planning Alpha Ideas', updatedAtMillis: 10 }),
      note({ id: 'contains-newer', title: 'Team Alpha Notes', updatedAtMillis: 30 }),
      note({ id: 'prefix', title: 'Alpha Plan', updatedAtMillis: 20 }),
      note({ id: 'exact', title: 'Alpha', updatedAtMillis: 1 }),
    ]);
    const recentNotes = [
      { noteId: 'contains-recent', provider: 'hackmd', workspace: null, title: 'Planning Alpha Ideas', shortId: 'contains-recent', lastOpenedAtMillis: 500 },
    ];

    expect(getQuickOpenNoteResults(tree, 'alpha', 10, recentNotes).map((entry) => entry.note.id)).toEqual([
      'exact',
      'prefix',
      'contains-recent',
      'contains-newer',
      'metadata',
    ]);
  });

  it('flattens folders with labels, ancestor ids, and root mapping', () => {
    const tree = buildHackmdFolderTree([], [folder, childFolder]);
    const results = getQuickOpenFolderResults(tree, '');

    expect(results[0]).toMatchObject({
      id: UNFILED_FOLDER_ID,
      name: 'Root',
      label: 'Root',
      ancestorIds: [],
    });
    expect(results.find((result) => result.id === 'folder-2')).toMatchObject({
      name: 'Archive',
      label: 'Projects / Archive',
      ancestorIds: ['folder-1'],
    });
    expect(getQuickOpenFolderResults(tree, 'archive').map((result) => result.id)).toEqual(['folder-2']);
  });

  it('ranks folders by exact, prefix, and path matches', () => {
    const alphaRoot = { ...folder, id: 'folder-alpha', name: 'Alpha', parentId: null };
    const alphaParent = { ...folder, id: 'folder-parent', name: 'Alpha Projects', parentId: null };
    const alphaChild = { ...folder, id: 'folder-child', name: 'Planning', parentId: 'folder-parent' };
    const tree = buildHackmdFolderTree([], [alphaParent, alphaChild, alphaRoot]);

    expect(getQuickOpenFolderResults(tree, 'alpha', 10).map((result) => result.id)).toEqual([
      'folder-alpha',
      'folder-parent',
      'folder-child',
    ]);
  });

  it('shows recent notes only when quick-open query is empty', () => {
    const recentNotes = [
      { noteId: 'one', provider: 'hackmd', workspace: null, title: 'One', shortId: 'one', lastOpenedAtMillis: 2 },
      { noteId: 'two', provider: 'hackmd', workspace: 'team', title: 'Two', shortId: 'two', lastOpenedAtMillis: 1 },
    ];

    expect(getQuickOpenRecentNoteResults(recentNotes, '').map((entry) => entry.noteId)).toEqual(['one', 'two']);
    expect(getQuickOpenRecentNoteResults(recentNotes, 'one')).toEqual([]);
  });
});
