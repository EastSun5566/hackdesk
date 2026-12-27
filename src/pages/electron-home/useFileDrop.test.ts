import { act, renderHook } from '@testing-library/react';
import type { DragEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FolderTree } from '@/lib/hackmd-folders';

import { useFileDrop } from './useFileDrop';

const tree = { nodesById: new Map([['work', {}]]), allNotes: [] } as unknown as FolderTree;

function dragOver(target: Element, type = '') {
  const items = [{ kind: 'file', type }];
  return { target, currentTarget: document.body, relatedTarget: null, preventDefault: vi.fn(), dataTransfer: { items, dropEffect: 'none' } };
}

describe('files held over the note tree', () => {
  const onOpenFolder = vi.fn();
  const render = (openSectionId: string | null = null) => renderHook(() => useFileDrop({
    enabled: true, tree, openSectionId, collapsedFolderIds: new Set(['work']), onOpenFolder, onDrop: vi.fn(),
  }));
  const hold = (hook: ReturnType<typeof render>, event: ReturnType<typeof dragOver>) => {
    act(() => { hook.result.current.dropHandlers?.onDragOver(event as unknown as DragEvent); });
  };
  const row = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector('[data-folder-tree-row-id]')!;
  };

  beforeEach(() => { vi.useFakeTimers(); onOpenFolder.mockReset(); });
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  it('open the closed folder they stay over, but not one they only pass', () => {
    const work = row('<div data-folder-tree-row-id="folder:work"></div>');
    const hook = render();
    hold(hook, dragOver(work));
    expect(hook.result.current.dropFolder).toBe('work');
    act(() => { vi.advanceTimersByTime(400); });
    hold(hook, dragOver(document.body));
    expect(hook.result.current.dropFolder).toBeNull();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onOpenFolder).not.toHaveBeenCalled();

    hold(hook, dragOver(work));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onOpenFolder).toHaveBeenCalledExactlyOnceWith('work');
  });

  it('are refused when none can be a note', () => {
    const hook = render();
    const event = dragOver(row('<div data-folder-tree-row-id="folder:work"></div>'), 'image/png');
    hold(hook, event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(hook.result.current.dropFolder).toBeUndefined();
  });

  it('are taken only by the open folder of a workspace', () => {
    const hook = render('open');
    const other = dragOver(row('<ul><li data-workspace-folder-id="other"><div data-folder-tree-row-id="folder:work"></div></li></ul>'));
    hold(hook, other);
    expect(other.preventDefault).not.toHaveBeenCalled();
    const open = dragOver(row('<ul><li data-workspace-folder-id="open"><div data-folder-tree-row-id="folder:work"></div></li></ul>'));
    hold(hook, open);
    expect(open.preventDefault).toHaveBeenCalled();
    expect(hook.result.current.dropFolder).toBe('work');
  });
});
