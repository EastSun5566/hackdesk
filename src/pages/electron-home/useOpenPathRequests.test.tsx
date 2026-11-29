import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { LocalVaultSnapshot } from '@/lib/local-vault';

import { useOpenPathRequests, type OpenPathRequestsOptions } from './useOpenPathRequests';

vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

function snapshot(notes: { id: string; relativePath: string }[]): LocalVaultSnapshot {
  return {
    vaultId: 'folder-new',
    rootPath: '/notes',
    folders: [],
    notes: notes.map(note => ({ ...note, title: note.id, parentPath: null, createdAtMillis: null, updatedAtMillis: null, revision: { mtimeMs: 0, size: 0, contentHash: '' } })),
  } as LocalVaultSnapshot;
}

function setup(overrides: Partial<OpenPathRequestsOptions> = {}) {
  const options: OpenPathRequestsOptions = {
    ready: true,
    shownVaultId: null,
    loading: false,
    findNoteTitle: () => undefined,
    switchLocalVault: vi.fn(async () => undefined),
    addLocalVaultFolder: vi.fn(async () => null),
    openNote: vi.fn(),
    ...overrides,
  };
  const hook = renderHook((props: OpenPathRequestsOptions) => useOpenPathRequests(props), { initialProps: options });
  return { options, hook, rerender: (next: Partial<OpenPathRequestsOptions>) => hook.rerender({ ...options, ...next }) };
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
});

describe('useOpenPathRequests', () => {
  it('switches to a configured vault the window does not show', async () => {
    const { options, hook } = setup();
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1' }));
    await waitFor(() => expect(options.switchLocalVault).toHaveBeenCalledWith('entry-1'));
    expect(options.openNote).not.toHaveBeenCalled();
  });

  it('leaves a vault the window already shows as it is', async () => {
    const { options, hook } = setup({ shownVaultId: 'folder-1' });
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1', folderId: 'folder-1' }));
    await new Promise(done => setTimeout(done, 10));
    expect(options.switchLocalVault).not.toHaveBeenCalled();
  });

  it('switches when the folder shown is another, or its id is not known yet', async () => {
    const { options, hook } = setup({ shownVaultId: 'folder-1' });
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-2', folderId: 'folder-2' }));
    await waitFor(() => expect(options.switchLocalVault).toHaveBeenCalledWith('entry-2'));
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1' }));
    await waitFor(() => expect(options.switchLocalVault).toHaveBeenCalledWith('entry-1'));
  });

  it('waits until the window has settled on its workspace', async () => {
    const { options, hook, rerender } = setup({ ready: false });
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1' }));
    await new Promise(done => setTimeout(done, 10));
    expect(options.switchLocalVault).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(options.switchLocalVault).toHaveBeenCalledWith('entry-1'));
  });

  it('opens the asked-for note once its folder shows it', async () => {
    const { options, hook, rerender } = setup();
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1', note: { vaultId: 'folder-1', noteId: 'n1' } }));
    await waitFor(() => expect(options.switchLocalVault).toHaveBeenCalled());
    // Another folder still shows, then the asked-for one while it loads, then its notes.
    rerender({ shownVaultId: 'folder-0', findNoteTitle: () => 'Elsewhere' });
    rerender({ shownVaultId: 'folder-1', loading: true });
    expect(options.openNote).not.toHaveBeenCalled();
    rerender({ shownVaultId: 'folder-1', findNoteTitle: id => (id === 'n1' ? 'Weekly' : undefined) });
    await waitFor(() => expect(options.openNote).toHaveBeenCalledWith({ vaultId: 'folder-1', noteId: 'n1', title: 'Weekly' }));
    expect(options.openNote).toHaveBeenCalledTimes(1);
  });

  it('says so when the folder has loaded without the note', async () => {
    const { options, hook } = setup({ shownVaultId: 'folder-1' });
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1', folderId: 'folder-1', note: { vaultId: 'folder-1', noteId: 'gone' } }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('HackDesk could not find that note in the folder.'));
    expect(options.openNote).not.toHaveBeenCalled();
  });

  it('adds a new folder only through the confirmation, then opens the asked-for note', async () => {
    const added = snapshot([{ id: 'n-loose', relativePath: 'Loose.md' }]);
    const { options, hook, rerender } = setup({ addLocalVaultFolder: vi.fn(async () => added) });
    act(() => hook.result.current({ kind: 'new-folder', path: '/notes', notePath: 'Loose.md' }));
    await waitFor(() => expect(options.addLocalVaultFolder).toHaveBeenCalledWith('/notes'));
    rerender({ shownVaultId: 'folder-new', findNoteTitle: () => 'Loose' });
    await waitFor(() => expect(options.openNote).toHaveBeenCalledWith({ vaultId: 'folder-new', noteId: 'n-loose', title: 'Loose' }));
  });

  it('does nothing more when the user declines the folder', async () => {
    const { options, hook } = setup();
    act(() => hook.result.current({ kind: 'new-folder', path: '/home', notePath: 'Note.md' }));
    await waitFor(() => expect(options.addLocalVaultFolder).toHaveBeenCalled());
    await new Promise(done => setTimeout(done, 10));
    expect(options.openNote).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('reports a folder that fails to open', async () => {
    const { hook } = setup({ switchLocalVault: vi.fn(async () => { throw new Error('That local folder is no longer configured.'); }) });
    act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That local folder is no longer configured.'));
  });

  it('opens requests that arrive together one after another, like a Finder selection', async () => {
    let finishFirst!: () => void;
    const switchLocalVault = vi.fn((vaultId: string) => (vaultId === 'entry-1' ? new Promise<void>(done => { finishFirst = done; }) : Promise.resolve()));
    const { options, hook, rerender } = setup({ switchLocalVault });
    act(() => {
      hook.result.current({ kind: 'vault', vaultId: 'entry-1', folderId: 'folder-1', note: { vaultId: 'folder-1', noteId: 'n1' } });
      hook.result.current({ kind: 'vault', vaultId: 'entry-1', folderId: 'folder-1', note: { vaultId: 'folder-1', noteId: 'n2' } });
    });
    await waitFor(() => expect(switchLocalVault).toHaveBeenCalledTimes(1));
    await act(async () => finishFirst());
    rerender({ shownVaultId: 'folder-1', findNoteTitle: id => ({ n1: 'One', n2: 'Two' })[id] });
    await waitFor(() => expect(options.openNote).toHaveBeenCalledTimes(2));
    expect(vi.mocked(options.openNote).mock.calls.map(([note]) => note.title)).toEqual(['One', 'Two']);
    expect(switchLocalVault).toHaveBeenCalledTimes(1);
  });

  it('lets a later request go ahead of a note whose folder the user left', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { options, hook, rerender } = setup();
      act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-1', note: { vaultId: 'folder-1', noteId: 'n1' } }));
      await waitFor(() => expect(options.switchLocalVault).toHaveBeenCalledWith('entry-1'));
      rerender({ shownVaultId: 'folder-0' });
      act(() => hook.result.current({ kind: 'vault', vaultId: 'entry-2' }));
      await new Promise(done => setTimeout(done, 10));
      expect(options.switchLocalVault).not.toHaveBeenCalledWith('entry-2');
      // Nothing else happens in the window: the wait itself lets the next request go.
      await act(async () => { vi.advanceTimersByTime(11_000); });
      await waitFor(() => expect(options.switchLocalVault).toHaveBeenCalledWith('entry-2'));
      expect(options.openNote).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
