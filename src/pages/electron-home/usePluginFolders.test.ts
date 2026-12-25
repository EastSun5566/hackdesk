import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import type { PluginApi } from '@/core/plugin-api';
import type { FolderPathSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree, UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';

import { usePluginFolders } from './usePluginFolders';

const provided = vi.hoisted(() => ({ folders: null as Omit<PluginApi['folders'], 'onDidChange'> | null, tell: vi.fn() }));
vi.mock('./plugins', () => ({
  providePluginFolders: (source: typeof provided.folders) => {
    provided.folders = source;
    return () => { provided.folders = null; };
  },
  tellPluginsFoldersChanged: provided.tell,
}));

const folder = (id: string, parentId: string | null = null) => ({ id, name: `${id} name`, parentId }) as FolderPathSummary;
const tree = buildHackmdFolderTree([], [folder('b'), folder('a'), folder('b-1', 'b')]);
const revealFolder = vi.fn();

function setup() {
  return renderHook((props: { tree: typeof tree; selectedFolderId: string | null }) => usePluginFolders({ ...props, revealFolder }), {
    initialProps: { tree, selectedFolderId: 'b-1' },
  });
}

beforeEach(() => vi.clearAllMocks());

it('lists Root and then the folders as the sidebar orders them, each before the ones in it', () => {
  setup();
  expect(provided.folders!.list()).toEqual([
    { id: UNFILED_FOLDER_ID, title: 'Root', parent: null },
    { id: 'b', title: 'b name', parent: null },
    { id: 'b-1', title: 'b-1 name', parent: 'b' },
    { id: 'a', title: 'a name', parent: null },
  ]);
});

it('gives the selected folder while it is listed, and tells plugins only of changes', () => {
  const { rerender } = setup();
  const before = provided.folders!.list();
  expect(provided.folders!.active()).toBe('b-1');
  provided.tell.mockClear();
  rerender({ tree, selectedFolderId: 'b-1' });
  expect(provided.folders!.list()).toBe(before);
  expect(provided.tell).not.toHaveBeenCalled();

  rerender({ tree, selectedFolderId: UNFILED_FOLDER_ID });
  expect(provided.folders!.active()).toBe(UNFILED_FOLDER_ID);
  expect(provided.tell).toHaveBeenCalledOnce();
  rerender({ tree, selectedFolderId: 'deleted' });
  expect(provided.folders!.active()).toBeNull();
  rerender({ tree: buildHackmdFolderTree([], []), selectedFolderId: 'deleted' });
  expect(provided.folders!.list()).toHaveLength(1);
  expect(provided.tell).toHaveBeenCalledTimes(3);
});

it('shows a folder inside the ones it is in, and fails for one that is not there', async () => {
  setup();
  await provided.folders!.show('b-1');
  expect(revealFolder).toHaveBeenLastCalledWith(['b', 'b-1']);
  await provided.folders!.show(UNFILED_FOLDER_ID);
  expect(revealFolder).toHaveBeenLastCalledWith([UNFILED_FOLDER_ID]);
  await expect(provided.folders!.show('gone')).rejects.toThrow('There is no folder gone.');
  expect(revealFolder).toHaveBeenCalledTimes(2);
});
