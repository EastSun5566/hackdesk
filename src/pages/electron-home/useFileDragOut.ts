import { useRef } from 'react';

import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { getTreeItemIds, type TreeItems } from './tree-items';
import type { FilesToAdd } from './useFileDrop';

/** How long a drag stays outside the window before the system takes it, to go past the edge and back without that. */
const LEAVE_MS = 100;

/**
 * Hands what is dragged in the note tree to the system once the pointer has left the window, to drop it as files in
 * Finder, File Explorer or another app. In the window dnd-kit goes on to move the rows: only one of the two can follow
 * the pointer at a time.
 */
export function useFileDragOut({ api, localVaultId, moveItems, addFiles }: {
  api: HackDeskElectronAPI | undefined;
  localVaultId: string | null;
  moveItems: (items: TreeItems, folderId: string | null) => void;
  addFiles: (files: FilesToAdd, folderId: string | null, from: 'drop' | 'paste') => void;
}) {
  const draggedOutRef = useRef<{ vaultId: string; items: TreeItems; paths: string[] } | null>(null);

  return {
    /** Follows a drag that began in the tree. Returns what stops that. */
    followDrag(items: TreeItems) {
      if (!api || !localVaultId) return null;
      const files = api.app.prepareFileDrag(localVaultId, getTreeItemIds(items)).catch(() => []);
      const listeners = new AbortController();
      const { signal } = listeners;
      let timer: number | undefined;
      const stop = () => {
        window.clearTimeout(timer);
        listeners.abort();
      };
      const handOver = async () => {
        const paths = await files;
        if (signal.aborted || paths.length === 0) return;
        stop();
        draggedOutRef.current = { vaultId: localVaultId, items, paths };
        // The next press is another drag. macOS doesn't say when this one ends.
        document.addEventListener('pointerdown', () => { draggedOutRef.current = null; }, { capture: true, once: true });
        // dnd-kit lets go of the drag, as when the system takes the pointer away.
        document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
        await api.app.startFileDrag();
      };
      document.addEventListener('pointermove', ({ clientX, clientY }) => {
        if (clientX < 0 || clientY < 0 || clientX >= window.innerWidth || clientY >= window.innerHeight) {
          timer ??= window.setTimeout(() => void handOver(), LEAVE_MS);
          return;
        }
        window.clearTimeout(timer);
        timer = undefined;
      }, { signal, passive: true });
      // Another app came to the front, so it can be over this window.
      window.addEventListener('blur', () => void handOver(), { signal });
      return stop;
    },
    /** Moves files dropped on the tree that were dragged out of it, and adds others. */
    dropFiles(files: FilesToAdd, folderId: string | null, from: 'drop' | 'paste') {
      // This can also be a later drag from Finder: the paths tell, and another Local Vault may be open by then.
      const out = from === 'drop' && draggedOutRef.current?.vaultId === localVaultId ? draggedOutRef.current : null;
      if (from === 'drop') draggedOutRef.current = null;
      const dropped = out && api ? [...files.folders, ...files.notes].map((file) => api.app.getPathForFile(file)) : [];
      if (out && dropped.length === out.paths.length && dropped.every((path) => out.paths.includes(path))) moveItems(out.items, folderId);
      else addFiles(files, folderId, from);
    },
  };
}
