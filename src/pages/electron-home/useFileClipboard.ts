import { useEffect } from 'react';

import type { FolderTree } from '@/lib/hackmd-folders';

import { shouldIgnoreFolderTreeKeydown } from './folder-tree-focus';
import type { TreeItems } from './tree-items';
import { getTreeTarget, readFilesToAdd, type FilesToAdd } from './useFileDrop';

/**
 * Copies what is selected in the note tree as files, or else the focused note or folder, and adds files that are pasted
 * there. The copy and paste events come from the keyboard and from the Edit menu alike.
 */
export function useFileClipboard({ container, tree, openSectionId, copiesFiles, takesFiles, getSelectedItems, onCopy, onPaste }: {
  container: HTMLElement | null;
  tree: FolderTree;
  openSectionId: string | null;
  copiesFiles: boolean;
  takesFiles: boolean;
  /** What is selected in the tree that the focused element is in. */
  getSelectedItems: (focused: Element) => TreeItems | null;
  onCopy: (items: TreeItems) => void;
  onPaste: (files: FilesToAdd, folderId: string | null, from: 'paste') => void;
}) {
  useEffect(() => {
    if (!container) return undefined;
    // The events go to the selected text, which can still be the editor's while a row has the focus. So this goes by the
    // focus, and takes the event before the editor does.
    const getFocused = () => {
      const focused = document.activeElement;
      return focused && container.contains(focused) && !shouldIgnoreFolderTreeKeydown(focused) ? focused : null;
    };
    const take = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const handleCopy = (event: ClipboardEvent) => {
      const focused = getFocused();
      if (!focused || !copiesFiles) return;
      const target = getTreeTarget(focused, tree, openSectionId);
      const folder = target?.folderId ? tree.nodesById.get(target.folderId) : undefined;
      const items = getSelectedItems(focused)
        ?? (target?.note ? { notes: [target.note], folders: [] } : folder && { notes: [], folders: [folder] });
      if (!items) return;
      onCopy(items);
      take(event);
    };
    const handlePaste = (event: ClipboardEvent) => {
      const focused = getFocused();
      if (!focused) return;
      take(event);
      const target = getTreeTarget(focused, tree, openSectionId);
      if (target && takesFiles && event.clipboardData?.types.includes('Files')) onPaste(readFilesToAdd(event.clipboardData), target.folderId, 'paste');
    };
    window.addEventListener('copy', handleCopy, true);
    window.addEventListener('paste', handlePaste, true);
    return () => {
      window.removeEventListener('copy', handleCopy, true);
      window.removeEventListener('paste', handlePaste, true);
    };
  }, [container, copiesFiles, getSelectedItems, onCopy, onPaste, openSectionId, takesFiles, tree]);
}
