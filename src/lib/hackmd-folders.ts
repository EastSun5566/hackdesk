import type { FolderPathSummary, NoteSummary } from './electron-api';

export const UNFILED_FOLDER_ID = '__hackdesk_unfiled__';
export const ROOT_FOLDER_ORDER_KEY = 'root';

export type FolderTreeNote = {
  note: NoteSummary;
  folderLabel: string;
  folderPath: FolderPathSummary[];
};

export type FolderTreeNode = {
  id: string;
  name: string;
  parentId: string | null;
  icon: string | null;
  color: string | null;
  folderPath: FolderPathSummary[];
  children: FolderTreeNode[];
  notes: FolderTreeNote[];
};

export type FolderTree = {
  roots: FolderTreeNode[];
  nodesById: Map<string, FolderTreeNode>;
  unfiled: FolderTreeNode;
  allNotes: FolderTreeNote[];
};

function normalizeFolder(folder: FolderPathSummary): FolderPathSummary {
  return {
    ...folder,
    parentId: folder.parentId && folder.parentId !== folder.id ? folder.parentId : null,
  };
}

function createFolderNode(folder: FolderPathSummary): FolderTreeNode {
  return {
    id: folder.id,
    name: folder.name || 'Folder',
    parentId: folder.parentId,
    icon: folder.icon,
    color: folder.color,
    folderPath: [],
    children: [],
    notes: [],
  };
}

export function compareFolderNames(left: { name: string }, right: { name: string }) {
  return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
}

function compareFolderTreeNotes(left: FolderTreeNote, right: FolderTreeNote) {
  return (right.note.updatedAtMillis ?? 0) - (left.note.updatedAtMillis ?? 0)
    || left.note.title.localeCompare(right.note.title, undefined, { sensitivity: 'base' });
}

function getFolderLabel(folderPath: FolderPathSummary[]) {
  return folderPath.flatMap((folder) => (folder.name ? [folder.name] : [])).join(' / ');
}

function assignFolderPaths(node: FolderTreeNode, ancestors: FolderPathSummary[] = []) {
  const currentFolder: FolderPathSummary = {
    id: node.id,
    name: node.name,
    icon: node.icon,
    color: node.color,
    parentId: node.parentId,
    clientId: null,
  };
  const nextPath = node.id === UNFILED_FOLDER_ID ? [] : [...ancestors, currentFolder];

  node.folderPath = nextPath;
  node.notes.sort(compareFolderTreeNotes);
  node.children.forEach((child) => assignFolderPaths(child, nextPath));
}

/** `folders` are in the order to show them in. Ones that only notes know come after them, by name. */
export function buildHackmdFolderTree(notes: NoteSummary[], folders: FolderPathSummary[] = []): FolderTree {
  const nodesById = new Map<string, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];
  const allNotes: FolderTreeNote[] = [];
  const unfiled = createFolderNode({
    id: UNFILED_FOLDER_ID,
    name: 'Root',
    icon: null,
    color: null,
    parentId: null,
    clientId: null,
  });

  for (const rawFolder of [...folders, ...notes.flatMap((note) => note.folderPaths)]) {
    const folder = normalizeFolder(rawFolder);
    if (folder.id && !nodesById.has(folder.id)) nodesById.set(folder.id, createFolderNode(folder));
  }
  const listed = new Set(folders.map((folder) => folder.id));
  const nodes = [...nodesById.values()];
  const inOrder = [...nodes.filter((node) => listed.has(node.id)), ...nodes.filter((node) => !listed.has(node.id)).sort(compareFolderNames)];

  for (const node of inOrder) {
    const parent = node.parentId ? nodesById.get(node.parentId) : null;

    if (parent && parent.id !== node.id) {
      parent.children.push(node);
    } else {
      node.parentId = null;
      roots.push(node);
    }
  }

  roots.forEach((root) => assignFolderPaths(root));
  assignFolderPaths(unfiled);

  for (const note of notes) {
    if (note.folderPaths.length === 0) {
      const treeNote = { note, folderLabel: '', folderPath: [] };
      unfiled.notes.push(treeNote);
      allNotes.push(treeNote);
      continue;
    }

    let targetNode: FolderTreeNode | null = null;
    for (let index = note.folderPaths.length - 1; index >= 0; index -= 1) {
      const node = nodesById.get(note.folderPaths[index].id);
      if (node) {
        targetNode = node;
        break;
      }
    }

    if (!targetNode) {
      const treeNote = { note, folderLabel: '', folderPath: [] };
      unfiled.notes.push(treeNote);
      allNotes.push(treeNote);
      continue;
    }

    const treeNote = {
      note,
      folderLabel: getFolderLabel(targetNode.folderPath) || targetNode.name,
      folderPath: targetNode.folderPath,
    };
    targetNode.notes.push(treeNote);
    allNotes.push(treeNote);
  }

  for (const node of nodesById.values()) {
    node.notes.sort(compareFolderTreeNotes);
  }

  unfiled.notes.sort(compareFolderTreeNotes);
  allNotes.sort(compareFolderTreeNotes);

  return {
    roots,
    nodesById,
    unfiled,
    allNotes,
  };
}
