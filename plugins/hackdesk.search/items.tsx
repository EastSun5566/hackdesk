import { BookOpen, FileText, Folder, History, Presentation } from 'lucide-react';

import { createFuzzySearch, type PickItem, type PluginApi, type PluginNote, type WorkspaceFolder, type WorkspaceNote } from '@hackdesk/plugin';

/** A note or a folder, and its URI or id. */
export type QuickOpenItem = PickItem & { note?: string; folder?: string };

type FolderRow = {
  id: string;
  title: string;
  /** The folder and the ones it is in: "Projects / Archive". */
  path: string;
  parent?: FolderRow;
  /** With the notes in its subfolders. */
  noteCount: number;
};

/** How many notes, and how many folders, the list shows. */
const RESULT_LIMIT = 8;

const NOTE_ICONS = { note: FileText, slide: Presentation, book: BookOpen };

/** Makes something again only when what it is made from changes. */
function remember<From extends unknown[], Made>(make: (...from: From) => Made) {
  let last: { from: From; made: Made } | null = null;
  return (...from: From) => {
    if (!last || from.some((value, index) => value !== last?.from[index])) last = { from, made: make(...from) };
    return last.made;
  };
}

function listFolders(folders: readonly WorkspaceFolder[], notes: readonly WorkspaceNote[]) {
  const rows = new Map<string, FolderRow>();
  // A folder comes after the one it is in.
  for (const { id, title, parent: parentId } of folders) {
    const parent = parentId ? rows.get(parentId) : undefined;
    rows.set(id, { id, title, path: parent ? `${parent.path} / ${title}` : title, parent, noteCount: 0 });
  }
  for (const note of notes) {
    for (let row = note.folder ? rows.get(note.folder) : undefined; row; row = row.parent) row.noteCount += 1;
  }
  return rows;
}

const searchFolders = (rows: Map<string, FolderRow>) => createFuzzySearch([...rows.values()], {
  primary: ({ title, path }) => [title, path],
});

/** Of the notes that match as well, those opened last come first, then those that changed last. */
function searchNotes(notes: readonly WorkspaceNote[], recent: readonly PluginNote[], folders: Map<string, FolderRow>) {
  const openedRank = new Map(recent.map(({ uri }, index) => [uri, index]));
  const rank = ({ uri }: WorkspaceNote) => openedRank.get(uri) ?? recent.length;
  const [root] = folders.keys();
  // Notes of a Local Vault folder that isn't the open one have no folder here.
  const listed = notes.filter(({ folder }) => folder !== null).sort((left, right) => (
    rank(left) - rank(right)
    || (right.updatedAt ?? 0) - (left.updatedAt ?? 0)
    || left.title.localeCompare(right.title, undefined, { sensitivity: 'base' })
  ));
  return createFuzzySearch(listed, {
    primary: ({ title }) => title || 'Untitled',
    secondary: ({ folder, tags, keywords }) => [
      folder && folder !== root ? folders.get(folder)?.path : null,
      tags.join(' '),
      ...keywords,
    ],
  });
}

/** What Quick Open shows for a query: the notes opened last when it is empty. */
export function createQuickOpen(hd: Pick<PluginApi, 'documents' | 'folders' | 'notes'>) {
  const getFolders = remember(listFolders);
  const getFolderSearch = remember(searchFolders);
  const getNoteSearch = remember(searchNotes);

  return (query: string): QuickOpenItem[] => {
    const shownNote = hd.documents.active()?.uri;
    const recent = hd.notes.recent();
    if (!query.trim()) {
      return recent.slice(0, RESULT_LIMIT).map(({ uri, title, workspace }) => ({
        id: `recent:${uri}`,
        note: uri,
        group: 'Recent notes',
        icon: <History className="h-4 w-4" />,
        title: title || 'Untitled',
        detail: workspace,
        current: uri === shownNote ? 'Current note' : undefined,
      }));
    }

    const notes = hd.notes.list();
    const folders = getFolders(hd.folders.list(), notes);
    const shownFolder = hd.folders.active();
    return [
      ...getNoteSearch(notes, recent, folders)(query).slice(0, RESULT_LIMIT).map(({ uri, title, type, workspace, folder, tags }) => {
        const Icon = NOTE_ICONS[type];
        return {
          id: `note:${uri}`,
          note: uri,
          group: 'Notes',
          icon: <Icon className="h-4 w-4" />,
          title: title || 'Untitled',
          detail: [workspace, folder && folders.get(folder)?.path, tags.slice(0, 2).join(', ')].filter(Boolean).join(' · '),
          highlightDetail: true,
          current: uri === shownNote ? 'Current note' : undefined,
        };
      }),
      ...getFolderSearch(folders)(query).slice(0, RESULT_LIMIT).map(({ id, title, path, noteCount }) => ({
        id: `folder:${id}`,
        folder: id,
        group: 'Folders',
        icon: <Folder className="h-4 w-4" />,
        title,
        detail: noteCount ? `${path} · ${noteCount} ${noteCount === 1 ? 'note' : 'notes'}` : path,
        current: id === shownFolder ? 'Current folder' : undefined,
      })),
    ];
  };
}
