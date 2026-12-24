import type { FolderOrder } from '@/lib/electron-api';
import { ROOT_FOLDER_ORDER_KEY } from '@/lib/hackmd-folders';

import type { FolderMove } from './note-provider';

/**
 * Puts a moved folder next to the folders it was put next to, and leaves every other folder where `order` has it.
 * The order can be newer than the move, so it says nothing of folders it doesn't know: they come after the others.
 */
export function placeFolder(order: FolderOrder, folder: string, { to, siblings }: FolderMove): FolderOrder {
  if (!siblings) return order;
  const next = Object.fromEntries(Object.entries(order).map(([parent, folders]) => [parent, folders.filter((id) => id !== folder)]));
  const placed = new Set(Object.values(next).flat());
  const level = [...(next[to ?? ROOT_FOLDER_ORDER_KEY] ?? []), ...siblings.filter((id) => id !== folder && !placed.has(id))];
  const at = siblings.indexOf(folder);
  // A neighbour can have been moved away meanwhile.
  const before = siblings.slice(0, at).reverse().find((id) => level.includes(id));
  const after = siblings.slice(at + 1).find((id) => level.includes(id));
  if (before !== undefined) level.splice(level.indexOf(before) + 1, 0, folder);
  else level.splice(after === undefined ? level.length : level.indexOf(after), 0, folder);
  return { ...next, [to ?? ROOT_FOLDER_ORDER_KEY]: level };
}
