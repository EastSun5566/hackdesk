import { fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FolderTree } from '@/lib/hackmd-folders';

import type { TreeItems } from './tree-items';
import { useFileClipboard } from './useFileClipboard';

const note = { id: 'plan', provider: 'vault', workspace: null };
const folder = { id: 'work' };
const tree = { nodesById: new Map([['work', folder]]), allNotes: [{ note, folderPath: [{ id: 'work' }] }] } as unknown as FolderTree;

describe('copying and pasting files on the note tree', () => {
  const actions = { onCopy: vi.fn(), onPaste: vi.fn() };
  const getSelectedItems = vi.fn((_focused: Element): TreeItems | null => null);
  const fromEditor = vi.fn();
  const get = (id: string) => document.getElementById(id)!;
  const render = (options: { copiesFiles?: boolean; takesFiles?: boolean; openSectionId?: string } = {}) => renderHook(() => useFileClipboard({
    container: get('sidebar'), tree, openSectionId: null, copiesFiles: true, takesFiles: true, getSelectedItems, ...actions, ...options,
  }));
  const file = new File(['# Plan'], 'Plan.md');
  const item = { kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: false }) };
  const files = { types: ['Files'], items: [item] };

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="sidebar">
        <div data-folder-tree-row-id="folder:work"><button id="folder"></button></div>
        <div data-folder-tree-row-id="note:plan"><button id="note"></button><input id="name"></div>
        <ul><li data-workspace-folder-id="other"><div data-folder-tree-row-id="folder:work"><button id="elsewhere"></button></div></li></ul>
      </div>
      <div id="editor" tabindex="0"></div>`;
    vi.clearAllMocks();
    // What was selected last, the editor's text, is what the events go to.
    for (const type of ['copy', 'paste']) get('editor').addEventListener(type, fromEditor);
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('go by the focused row, and keep the event from the editor', () => {
    render();
    get('note').focus();
    fireEvent.copy(get('editor'));
    fireEvent.paste(get('editor'), { clipboardData: files });
    get('folder').focus();
    fireEvent.copy(get('editor'));
    expect(actions.onCopy.mock.calls).toEqual([[{ notes: [note], folders: [] }], [{ notes: [], folders: [folder] }]]);
    expect(actions.onPaste).toHaveBeenCalledExactlyOnceWith({ notes: [file], folders: [], others: 0 }, 'work', 'paste');
    expect(fromEditor).not.toHaveBeenCalled();
  });

  it('copy everything that is selected in the tree', () => {
    const selected = { notes: [note], folders: [folder] } as unknown as TreeItems;
    getSelectedItems.mockReturnValueOnce(selected);
    render();
    get('note').focus();
    fireEvent.copy(get('editor'));
    expect(actions.onCopy).toHaveBeenCalledExactlyOnceWith(selected);
    expect(getSelectedItems).toHaveBeenCalledExactlyOnceWith(get('note'));
  });

  it.each(['editor', 'name'])('leave text alone while the focus is in the %s', (id) => {
    render();
    get(id).focus();
    fireEvent.copy(get('editor'));
    fireEvent.paste(get('editor'), { clipboardData: files });
    expect(fromEditor).toHaveBeenCalledTimes(2);
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });

  it('do nothing where notes are no files, or in a folder that is not open', () => {
    const { unmount } = render({ copiesFiles: false, takesFiles: false });
    get('note').focus();
    expect(fireEvent.copy(get('note'))).toBe(true);
    fireEvent.paste(get('note'), { clipboardData: files });
    unmount();
    render({ openSectionId: 'open' });
    get('elsewhere').focus();
    fireEvent.copy(get('elsewhere'));
    fireEvent.paste(get('elsewhere'), { clipboardData: files });
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });
});
