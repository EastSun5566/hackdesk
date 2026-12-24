import type { FolderOrder, FolderPathSummary } from '@/lib/electron-api';
import { compareFolderNames, ROOT_FOLDER_ORDER_KEY } from '@/lib/hackmd-folders';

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

/** The key of the folders among which each folder shows. One whose parent isn't in the list is at the top. */
function getLevels(folders: FolderPathSummary[]) {
  const ids = new Set(folders.map(({ id }) => id));
  return ({ id, parentId }: FolderPathSummary) => (parentId && parentId !== id && ids.has(parentId) ? parentId : ROOT_FOLDER_ORDER_KEY);
}

/** Sorts folders as `order` has them. The ones it doesn't have come last, as they are. */
export function orderFolders<Folder extends FolderPathSummary>(folders: Folder[], order: FolderOrder): Folder[] {
  const levelOf = getLevels(folders);
  const placeOf = (folder: Folder) => {
    const place = order[levelOf(folder)]?.indexOf(folder.id) ?? -1;
    return place < 0 ? Number.MAX_SAFE_INTEGER : place;
  };
  const places = new Map(folders.map((folder) => [folder, placeOf(folder)]));
  return [...folders].sort((left, right) => places.get(left)! - places.get(right)!);
}

/** Moves a folder in a list that is in order. The list can have the move already. */
export function moveListedFolder<Folder extends FolderPathSummary>(folders: Folder[], id: string, move: FolderMove): Folder[] {
  const folder = folders.find((candidate) => candidate.id === id);
  if (!folder || (!move.siblings && folder.parentId === move.to)) return folders;
  const moved = { ...folder, parentId: move.to };
  const list = [...folders.filter((candidate) => candidate !== folder), moved];
  const level = move.to ?? ROOT_FOLDER_ORDER_KEY;
  const levelOf = getLevels(list);
  const others = list.filter((candidate) => candidate !== moved && levelOf(candidate) === level);
  // With no place given, the order won't have it there, so it is among the last ones, which go by name.
  let at = others.length;
  while (at > 0 && compareFolderNames(moved, others[at - 1]) < 0) at -= 1;
  const ids = others.map((candidate) => candidate.id);
  const siblings = move.siblings ?? [...ids.slice(0, at), id, ...ids.slice(at)];
  return orderFolders(list, placeFolder({ [level]: ids }, id, { ...move, siblings }));
}
