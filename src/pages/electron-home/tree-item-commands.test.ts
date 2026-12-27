import { beforeEach, describe, expect, it, vi } from 'vitest';

import { confirmDialog } from '@/components/ConfirmDialogHost';
import { toast } from '@/components/ui/toast';
import type { FolderPathSummary, NoteSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import type { TreeItems } from './tree-items';
import type { WorkspaceScope } from './types';
import { createTreeItemCommands } from './tree-item-commands';

vi.mock('@/components/ConfirmDialogHost', () => ({ confirmDialog: vi.fn(async () => ({ confirmed: true })) }));
vi.mock('@/components/ui/toast', () => ({ toast: { error: vi.fn() } }));

const folder = (id: string, parentId: string | null = null): FolderPathSummary => ({ id, name: id, parentId, clientId: null, icon: null, color: null });
const note = (id: string, folderPaths: FolderPathSummary[] = []) => ({ id, title: id, provider: 'hackmd', workspace: null, tags: [], folderPaths }) as unknown as NoteSummary;

describe('commands for several notes and folders', () => {
  const work = folder('work');
  const inside = folder('inside', 'work');
  const tree = buildHackmdFolderTree([note('plan', [work]), note('one'), note('two')], [work, inside, folder('trip')]);
  const pick = (notes: string[], folders: string[]): TreeItems => ({
    notes: tree.allNotes.map((entry) => entry.note).filter(({ id }) => notes.includes(id)),
    folders: folders.map((id) => tree.nodesById.get(id)!),
  });
  const actions = {
    overlayControls: { set: vi.fn() } as never, moveNote: vi.fn(), moveFolder: vi.fn(), deleteItems: vi.fn(async () => undefined),
    requestDeleteNote: vi.fn(), requestDeleteFolder: vi.fn(),
  };
  const personal: WorkspaceScope = { type: 'personal', label: 'My Workspace' };
  const getCommands = (scope: WorkspaceScope = personal) => createTreeItemCommands({ tree, scope, ...actions });
  beforeEach(() => vi.clearAllMocks());

  it('move what is not in the folder already', () => {
    getCommands().moveItems(pick(['plan', 'one'], ['trip', 'inside']), 'work');
    expect(actions.moveNote.mock.calls).toEqual([[{ note: expect.objectContaining({ id: 'one' }), targetFolderId: 'work' }]]);
    expect(actions.moveFolder.mock.calls).toEqual([[{ folderId: 'trip', from: null, to: 'work' }]]);
  });

  it.each(['work', 'inside'])('move nothing when one of the folders would go into itself, as %s', (target) => {
    getCommands().moveItems(pick(['one'], ['work']), target);
    expect(actions.moveNote).not.toHaveBeenCalled();
    expect(actions.moveFolder).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledOnce();
  });

  it('ask once before several are deleted', async () => {
    const items = pick(['one', 'two'], ['trip']);
    vi.mocked(confirmDialog).mockResolvedValueOnce({ confirmed: false });
    await getCommands().deleteItemsRequest(items);
    expect(actions.deleteItems).not.toHaveBeenCalled();
    await getCommands().deleteItemsRequest(items);
    expect(actions.deleteItems).toHaveBeenCalledExactlyOnceWith(items);
  });

  it.each<[string, WorkspaceScope, string[], string, string]>([
    ['notes that can come back', personal, [], 'Delete 2 notes?', 'You can undo this right after deleting.'],
    ['folders, which can not', personal, ['trip'], 'Delete 2 notes and 1 folder?', 'You cannot undo this in HackDesk.'],
    ['team notes', { type: 'team', label: 'Team', teamPath: 'team' }, [], 'Delete 2 notes?', 'You cannot undo this in HackDesk.'],
    ['files', { type: 'local', label: 'Vault' }, [], 'Move 2 notes to Trash?', 'system trash'],
  ])('say what happens to %s', async (_, scope, folders, message, detail) => {
    await getCommands(scope).deleteItemsRequest(pick(['one', 'two'], folders));
    expect(confirmDialog).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message, detail: expect.stringContaining(detail), destructive: true }));
  });

  it('delete one item as its own menu does', async () => {
    await getCommands().deleteItemsRequest(pick(['one'], []));
    await getCommands().deleteItemsRequest(pick([], ['trip']));
    expect(actions.requestDeleteNote).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'one' }));
    expect(actions.requestDeleteFolder).toHaveBeenCalledExactlyOnceWith('trip');
    expect(confirmDialog).not.toHaveBeenCalled();
  });
});
