import { useEffect } from 'react';

import { shouldIgnoreFolderTreeKeydown } from './folder-tree-focus';

/** What an undo or redo key asks for, on every platform the ones the editor has. */
export function getUndoKind({ key, ctrlKey, metaKey, altKey, shiftKey }: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>) {
  if (altKey || !(ctrlKey || metaKey)) return null;
  if (key.toLowerCase() === 'z') return shiftKey ? 'redo' : 'undo';
  return key.toLowerCase() === 'y' && ctrlKey && !shiftKey ? 'redo' : null;
}

/**
 * Takes the undo and redo keys while the note tree has the focus, but not while text is typed there. A row that moves
 * out of sight leaves the focus on no element, and the keys then still are for the tree.
 */
export function useUndoKeys(container: HTMLElement | null, onStep: (kind: 'undo' | 'redo') => void) {
  useEffect(() => {
    if (!container) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      const kind = getUndoKind(event);
      const focused = document.activeElement;
      if (!kind || event.defaultPrevented || (focused !== document.body && !(container.contains(focused) && !shouldIgnoreFolderTreeKeydown(focused)))) return;
      event.preventDefault();
      onStep(kind);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [container, onStep]);
}
