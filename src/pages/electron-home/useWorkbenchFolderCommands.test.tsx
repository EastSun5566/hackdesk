import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FolderSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree, UNFILED_FOLDER_ID } from '@/lib/hackmd-folders';

import type { WorkbenchFolderCommandsOptions } from './useWorkbenchFolderCommands';
import { useWorkbenchFolderCommands } from './useWorkbenchFolderCommands';

vi.mock('@/components/ui/toast', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
  },
}));

function folder(overrides: Partial<FolderSummary> = {}): FolderSummary {
  return {
    id: 'folder-a',
    name: 'Folder A',
    icon: null,
    color: null,
    parentId: null,
    clientId: null,
    description: null,
    createdAtMillis: null,
    updatedAtMillis: null,
    ...overrides,
  };
}

function createOptions(overrides: Partial<WorkbenchFolderCommandsOptions> = {}): WorkbenchFolderCommandsOptions {
  const folders = [folder()];

  return {
    currentFolders: folders,
    folderTree: buildHackmdFolderTree([], folders),
    hasLocalVault: false,
    hasToken: true,
    moveFolder: vi.fn(),
    onChooseLocalVault: vi.fn(),
    openDraftNote: vi.fn(),
    scope: { type: 'personal', label: 'My Workspace' },
    setSelectedFolderId: vi.fn(),
    overlayControls: { set: vi.fn(), close: vi.fn(), openSettings: vi.fn() },
    ...overrides,
  };
}

describe('useWorkbenchFolderCommands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens settings instead of create dialogs when HackMD token is missing', () => {
    const options = createOptions({ hasToken: false });
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleCreateNote();
      result.current.handleCreateFolder();
    });

    expect(options.overlayControls.openSettings).toHaveBeenCalledTimes(2);
    expect(options.overlayControls.openSettings).toHaveBeenCalled();
    expect(options.overlayControls.set).not.toHaveBeenCalledWith('createNote', expect.anything());
    expect(options.overlayControls.set).not.toHaveBeenCalledWith('createFolder', expect.anything());
  });

  it('opens the template picker only where a note can be created', () => {
    const openTemplatePicker = vi.fn();
    const allowed = renderHook(() => useWorkbenchFolderCommands(createOptions({ openTemplatePicker })));
    act(() => allowed.result.current.handleCreateNoteFromTemplate());
    expect(openTemplatePicker).toHaveBeenCalledOnce();

    const options = createOptions({ openTemplatePicker, hasToken: false });
    const blocked = renderHook(() => useWorkbenchFolderCommands(options));
    act(() => blocked.result.current.handleCreateNoteFromTemplate());
    expect(openTemplatePicker).toHaveBeenCalledOnce();
    expect(options.overlayControls.openSettings).toHaveBeenCalled();
  });

  it('selects the target folder before opening create-inside-folder', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleCreateFolderInside('folder-a');
    });

    expect(options.setSelectedFolderId).toHaveBeenCalledWith('folder-a');
    expect(options.overlayControls.set).toHaveBeenCalledWith('createFolder', {
      open: true,
      name: '',
      description: '',
      icon: '',
      color: '',
    });

    act(() => {
      result.current.handleCreateFolderInside(null);
    });

    expect(options.setSelectedFolderId).toHaveBeenCalledWith(UNFILED_FOLDER_ID);
  });

  it('selects the target folder before opening create-note-inside-folder', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleCreateNoteInside('folder-a');
    });

    expect(options.setSelectedFolderId).toHaveBeenCalledWith('folder-a');
    expect(options.overlayControls.set).toHaveBeenCalledWith('createNote', { open: true, title: '' });
    expect(options.openDraftNote).not.toHaveBeenCalled();

    act(() => {
      result.current.handleCreateNoteInside(null);
    });

    expect(options.setSelectedFolderId).toHaveBeenCalledWith(UNFILED_FOLDER_ID);
  });

  it('keeps create-note-inside behind token and workspace gating', () => {
    const missingTokenOptions = createOptions({ hasToken: false });
    const missingToken = renderHook(() => useWorkbenchFolderCommands(missingTokenOptions));

    act(() => {
      missingToken.result.current.handleCreateNoteInside('folder-a');
    });

    expect(missingTokenOptions.overlayControls.openSettings).toHaveBeenCalled();
    expect(missingTokenOptions.overlayControls.set).not.toHaveBeenCalledWith('createNote', expect.anything());
  });

  it('opens the local vault picker before creating local notes or folders when no vault is configured', () => {
    const options = createOptions({ hasLocalVault: false, hasToken: false, scope: { type: 'local', label: 'Notes' } });
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleCreateNote();
      result.current.handleCreateFolder();
    });

    expect(options.onChooseLocalVault).toHaveBeenCalledTimes(2);
    expect(options.overlayControls.set).not.toHaveBeenCalledWith('createNote', expect.anything());
    expect(options.overlayControls.set).not.toHaveBeenCalledWith('createFolder', expect.anything());
    expect(options.overlayControls.openSettings).not.toHaveBeenCalled();
  });

  it('allows local create commands after a vault is configured', () => {
    const options = createOptions({ hasLocalVault: true, hasToken: false, scope: { type: 'local', label: 'Notes' } });
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleCreateNote();
      result.current.handleCreateFolder();
    });

    expect(options.openDraftNote).toHaveBeenCalledOnce();
    expect(options.overlayControls.set).not.toHaveBeenCalledWith('createNote', expect.anything());
    expect(options.overlayControls.set).toHaveBeenCalledWith('createFolder', {
      open: true,
      name: '',
      description: '',
      icon: '',
      color: '',
    });
    expect(options.onChooseLocalVault).not.toHaveBeenCalled();
  });

  it('seeds folder rename metadata from tree and folder summaries', () => {
    const folders = [
      folder({
        name: 'Project',
        icon: '1f525',
        color: '#ff5500',
        description: 'Launch notes',
      }),
    ];
    const options = createOptions({
      currentFolders: folders,
      folderTree: buildHackmdFolderTree([], folders),
    });
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleRenameFolder('folder-a');
    });

    expect(options.overlayControls.set).toHaveBeenCalledWith('renameFolder', {
      open: true,
      folderId: 'folder-a',
      name: 'Project',
      description: 'Launch notes',
      icon: '1f525',
      color: '#ff5500',
    });
  });

  it('opens the delete folder dialog before deleting a HackMD folder', () => {
    const options = createOptions();
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleDeleteFolderRequest('folder-a');
    });

    expect(options.overlayControls.set).toHaveBeenCalledWith('deleteFolder', expect.objectContaining({
      id: 'folder-a',
      name: 'Folder A',
    }));
  });

  it('opens the delete folder dialog for a local folder', () => {
    const options = createOptions({ scope: { type: 'local', label: 'Notes' } });
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));

    act(() => {
      result.current.handleDeleteFolderRequest('folder-a');
    });

    expect(options.overlayControls.set).toHaveBeenCalledWith('deleteFolder', expect.objectContaining({
      id: 'folder-a',
      name: 'Folder A',
    }));
  });

  it.each([
    ['personal', { from: null, to: null }, true],
    // Its folders go by name, so a new order would change nothing.
    ['local', { from: null, to: null }, false],
    ['local', { from: null, to: 'folder-2' }, true],
  ] as const)('a drop in %s with %o moves the folder: %s', (type, place, moves) => {
    const options = createOptions({ scope: { type, label: 'Notes' } });
    const { result } = renderHook(() => useWorkbenchFolderCommands(options));
    const operation = { folderId: 'folder-1', ...place, siblings: ['folder-1'] };
    result.current.handleFolderDrop(operation);
    expect(vi.mocked(options.moveFolder).mock.calls).toEqual(moves ? [[operation]] : []);
  });
});
