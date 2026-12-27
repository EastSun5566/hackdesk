import { useEffect } from 'react';

import type { NoteSummary } from '@/lib/electron-api';
import type { FolderTree } from '@/lib/hackmd-folders';

import { shouldIgnoreFolderTreeKeydown } from './folder-tree-focus';
import { getTreeTarget, readFilesToAdd, type FilesToAdd } from './useFileDrop';

/**
 * Copies the focused note or folder of the note tree as a file, and adds files that are pasted there. The copy and paste
 * events come from the keyboard and from the Edit menu alike.
 */
export function useFileClipboard({ container, tree, openSectionId, copiesFiles, takesFiles, onCopyNote, onCopyFolder, onPaste }: {
  container: HTMLElement | null;
  tree: FolderTree;
  openSectionId: string | null;
  copiesFiles: boolean;
  takesFiles: boolean;
  onCopyNote: (note: NoteSummary) => void;
  onCopyFolder: (folderId: string) => void;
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
      const target = focused && copiesFiles ? getTreeTarget(focused, tree, openSectionId) : undefined;
      if (target?.note) onCopyNote(target.note);
      else if (target?.folderId) onCopyFolder(target.folderId);
      else return;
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
  }, [container, copiesFiles, onCopyFolder, onCopyNote, onPaste, openSectionId, takesFiles, tree]);
}
