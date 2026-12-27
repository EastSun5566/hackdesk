import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HackDeskElectronAPI } from '@/lib/electron-api';

import type { TreeItems } from './tree-items';
import { useFileDragOut } from './useFileDragOut';

describe('dragging rows out of the window', () => {
  const items = { notes: [{ id: 'one' }], folders: [{ id: 'trip' }] } as unknown as TreeItems;
  const app = {
    prepareFileDrag: vi.fn(async () => ['/vault/Trip', '/vault/One.md']),
    startFileDrag: vi.fn(async () => undefined),
    getPathForFile: (file: File) => file.name,
  };
  const moveItems = vi.fn();
  const addFiles = vi.fn();
  const letGo = vi.fn();
  const render = () => renderHook(({ localVaultId }) => useFileDragOut({ api: { app } as unknown as HackDeskElectronAPI, localVaultId, moveItems, addFiles }), {
    initialProps: { localVaultId: 'vault-1' },
  });
  const setup = () => render().result.current;
  const move = (clientX: number) => act(() => { document.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY: 10 })); });
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const files = (...names: string[]) => ({ notes: names.map((name) => new File([''], name)), folders: [], others: 0 });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    document.addEventListener('pointercancel', letGo);
  });
  afterEach(() => {
    vi.useRealTimers();
    document.removeEventListener('pointercancel', letGo);
  });

  it('gives the drag to the system once the pointer stays outside, and dnd-kit lets go of it first', async () => {
    setup().followDrag(items);
    expect(app.prepareFileDrag).toHaveBeenCalledExactlyOnceWith('vault-1', { notes: ['one'], folders: ['trip'] });
    move(-5);
    await wait(50);
    expect(app.startFileDrag).not.toHaveBeenCalled();
    await wait(100);
    expect(app.startFileDrag).toHaveBeenCalledOnce();
    expect(letGo.mock.invocationCallOrder[0]).toBeLessThan(app.startFileDrag.mock.invocationCallOrder[0]);
  });

  it('leaves the drag to dnd-kit when the pointer is back soon', async () => {
    const stop = setup().followDrag(items);
    move(-5);
    await wait(50);
    move(20);
    await wait(500);
    expect(app.startFileDrag).not.toHaveBeenCalled();
    stop?.();
  });

  it('starts nothing once the button is up', async () => {
    const stop = setup().followDrag(items);
    move(-5);
    await wait(50);
    stop?.();
    await wait(500);
    window.dispatchEvent(new Event('blur'));
    await wait(0);
    expect(app.startFileDrag).not.toHaveBeenCalled();
  });

  it('gives the drag to the system when another app comes to the front', async () => {
    setup().followDrag(items);
    window.dispatchEvent(new Event('blur'));
    await wait(0);
    expect(app.startFileDrag).toHaveBeenCalledOnce();
  });

  it('adds a file from the Local Vault that was open before', async () => {
    const { result, rerender } = render();
    result.current.followDrag(items);
    move(-5);
    await wait(100);
    rerender({ localVaultId: 'vault-2' });
    result.current.dropFiles(files('/vault/One.md', '/vault/Trip'), null, 'drop');
    expect(moveItems).not.toHaveBeenCalled();
    expect(addFiles).toHaveBeenCalledOnce();
  });

  it('adds the same files when they are dragged from another app later', async () => {
    const drag = setup();
    const dropAgain = () => drag.dropFiles(files('/vault/One.md', '/vault/Trip'), 'archive', 'drop');
    const dragOut = async () => {
      drag.followDrag(items);
      move(-5);
      await wait(100);
    };
    await dragOut();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    dropAgain();
    expect(moveItems).not.toHaveBeenCalled();
    expect(addFiles).toHaveBeenCalledOnce();

    await dragOut();
    dropAgain();
    dropAgain();
    expect(moveItems).toHaveBeenCalledOnce();
    expect(addFiles).toHaveBeenCalledTimes(2);
  });

  it('moves what comes back, and adds other files', async () => {
    const drag = setup();
    drag.dropFiles(files('/vault/Trip', '/vault/One.md'), 'archive', 'drop');
    expect(moveItems).not.toHaveBeenCalled();
    addFiles.mockClear();

    drag.followDrag(items);
    move(-5);
    await wait(100);
    drag.dropFiles(files('/vault/One.md', '/vault/Trip'), 'archive', 'drop');
    expect(moveItems).toHaveBeenCalledExactlyOnceWith(items, 'archive');
    expect(addFiles).not.toHaveBeenCalled();
    drag.dropFiles(files('/vault/One.md'), 'archive', 'drop');
    drag.dropFiles(files('/vault/One.md', '/vault/Trip'), 'archive', 'paste');
    expect(addFiles).toHaveBeenCalledTimes(2);
  });
});
