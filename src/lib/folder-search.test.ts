import { describe, expect, it } from 'vitest';

import type { FolderSummary, NoteSummary } from './electron-api';
import { createFolderSearch } from './folder-search';
import { buildHackmdFolderTree, UNFILED_FOLDER_ID } from './hackmd-folders';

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
const childFolder: FolderSummary = { ...folder, id: 'folder-2', name: 'Archive', parentId: 'folder-1' };
const noteIn = (id: string, ...folderPaths: FolderSummary[]) => ({ id, title: id, folderPaths }) as unknown as NoteSummary;

describe('folder search', () => {
  it('lists Root and then every folder, with where it is and its notes', () => {
    const notes = [noteIn('a'), noteIn('b', folder), noteIn('c', folder, childFolder)];
    expect(createFolderSearch(buildHackmdFolderTree(notes, [folder, childFolder]))('')).toEqual([
      { id: UNFILED_FOLDER_ID, name: 'Root', label: 'Root', noteCount: 1 },
      { id: 'folder-1', name: 'Projects', label: 'Projects', noteCount: 2 },
      { id: 'folder-2', name: 'Archive', label: 'Projects / Archive', noteCount: 1 },
    ]);
  });

  it('ranks folders by exact, prefix, and path matches, and tolerates typos', () => {
    const alphaRoot = { ...folder, id: 'folder-alpha', name: 'Alpha', parentId: null };
    const alphaParent = { ...folder, id: 'folder-parent', name: 'Alpha Projects', parentId: null };
    const alphaChild = { ...folder, id: 'folder-child', name: 'Planning', parentId: 'folder-parent' };
    const search = createFolderSearch(buildHackmdFolderTree([], [alphaParent, alphaChild, alphaRoot]));
    const ids = (query: string) => search(query).map(({ id }) => id);

    expect(ids('alpha')).toEqual(['folder-alpha', 'folder-parent', 'folder-child']);
    expect(ids('planing')).toEqual(['folder-child']);
  });
});
