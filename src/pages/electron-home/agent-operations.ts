import type { AgentConfirm } from '@/lib/agent-bridge';
import type {
  ConfirmDialogOptions, DocumentSummary, NotePermissionRole, NoteSummary, UpdateNoteInput,
} from '@/lib/electron-api';
import type { FolderTree, FolderTreeNode, FolderTreeNote } from '@/lib/hackmd-folders';

import { describeFolderDeletion, describeNoteDeletion } from './deletion-text';
import type { DraftOpenNoteTab, OpenNoteTab } from './note-workspace';
import { isDraftNoteTab } from './note-workspace';
import { READ_PERMISSION_LABELS, WRITE_PERMISSION_LABELS } from './permission-labels';
import { CLEAR_OFFLINE_COPIES } from './useWorkbenchActions';
import { noteWorkspaceLabel } from './workspace-root-labels';

/** A command as an agent runs it: with what people type or choose in a dialog given, and no dialog shown. */
export type AgentOperation = {
  /** What the user has to agree to first. */
  ask?: AgentConfirm | null;
  /** The arguments with what they stand for now, for when it runs again after the user agreed. */
  args?: Record<string, unknown>;
  /** Does it, and gives what to say. */
  run: () => Promise<string>;
};

export type AgentOperationContext = {
  activeTab: OpenNoteTab | null;
  selectedDocument: DocumentSummary | undefined;
  /** The text on screen, unsaved changes included. */
  shown: { title: string; content: string };
  folderTree: FolderTree;
  /** The folder selected in the sidebar. */
  selectedFolder: FolderTreeNode | null;
  selectedParentFolderId: string | undefined;
  /** What keeps the workspace on screen, as `vault` or `hackmd`. */
  workspaceProvider: string;
  templates: FolderTreeNote[];
  /** Null when there is no workspace to save a new note in yet. */
  saveDraft: ((tab: DraftOpenNoteTab, draft: { title: string; content: string }) => Promise<unknown>) | null;
  /** With `newTitle`, which `draft` has too, it is renamed. */
  saveNote: (note: DocumentSummary, draft: { title: string; content: string }, newTitle?: string) => Promise<unknown>;
  duplicateNote: (note: DocumentSummary) => Promise<unknown>;
  saveAsTemplate: (draft: { title: string; content: string }) => Promise<unknown>;
  openTemplate: (template: FolderTreeNote) => Promise<void>;
  moveNote: (note: NoteSummary, targetFolderId: string | null) => Promise<unknown>;
  deleteNote: (note: DocumentSummary) => Promise<unknown>;
  updateNote: (note: DocumentSummary, input: UpdateNoteInput) => Promise<unknown>;
  /** Null puts it at the top. */
  createFolder: (name: string, parent: string | null) => Promise<unknown>;
  renameFolder: (folderId: string, name: string) => Promise<unknown>;
  deleteFolder: (folder: FolderTreeNode) => Promise<unknown>;
  getNoteUri: (note: NoteSummary) => string | null;
  planClose: (which: 'tab' | 'others' | 'right', tab: OpenNoteTab) => { question: ConfirmDialogOptions | null; close: () => void };
  clearOfflineCopies: () => Promise<unknown>;
};

/** The note is on its way, so trying again in a moment helps. */
export class NotLoadedError extends Error {
  constructor() { super('The note has not loaded yet. Try again in a moment.'); }
}

const toPath = (folder: FolderTreeNode) => folder.folderPath.map(({ name }) => name).join('/');

/** The folder with an id or a path such as `Plans/2026`, or null for `/`, the top. */
function findFolder(tree: FolderTree, given: string): FolderTreeNode | null {
  const byId = tree.nodesById.get(given);
  if (byId) return byId;
  const path = given.replace(/^\/+|\/+$/g, '');
  if (!path) return null;
  const folders = [...tree.nodesById.values()];
  const found = folders.filter((folder) => toPath(folder) === path);
  if (found.length === 1) return found[0];
  if (found.length > 1) throw new Error(`${found.length} folders are called ${given}. Give the id of one: ${found.map(({ id }) => id).join(', ')}.`);
  const paths = folders.map(toPath).sort();
  throw new Error(`There is no folder ${given} here. ${paths.length > 0 ? `There are: ${paths.slice(0, 50).join(', ')}${paths.length > 50 ? ', and more' : ''}.` : 'This workspace has none.'}`);
}

function toConfirm({ message, detail = '', confirmLabel, destructive }: ConfirmDialogOptions): AgentConfirm {
  return { title: message, detail, confirmLabel: confirmLabel ?? 'OK', destructive };
}

const titleOf = ({ title }: { title: string }) => title || 'Untitled';

/** The commands that need more than running them as a person would. Undefined for any other. */
export function getAgentOperation(id: string, args: Record<string, unknown>, context: AgentOperationContext): AgentOperation | undefined {
  const { activeTab, selectedDocument, folderTree } = context;
  const getNote = () => {
    if (!selectedDocument) throw new NotLoadedError();
    return selectedDocument;
  };
  const getTab = () => {
    if (!activeTab) throw new Error('Open a note tab first.');
    return activeTab;
  };
  /** The folder a command is about: the one given, or else the one selected in the sidebar. */
  const getFolder = () => {
    const folder = args.folder === undefined ? context.selectedFolder : findFolder(folderTree, String(args.folder));
    if (!folder || !folderTree.nodesById.has(folder.id)) throw new Error('Say which folder with --folder <path>.');
    return folder;
  };
  const getText = (name: 'name' | 'title') => {
    const text = String(args[name]).trim();
    if (!text) throw new Error(`--${name} is empty.`);
    return text;
  };

  switch (id) {
    case 'save-note': {
      const tab = getTab();
      if (!isDraftNoteTab(tab)) return { run: async () => { await context.saveNote(getNote(), context.shown); return 'Saved.'; } };
      const { saveDraft } = context;
      if (!saveDraft) throw new Error('The user has not chosen where to keep notes yet, so they have to save it.');
      return { run: async () => { await saveDraft(tab, context.shown); return 'Saved.'; } };
    }
    case 'rename-note': {
      const note = getNote();
      const title = getText('title');
      return { run: async () => { await context.saveNote(note, { ...context.shown, title }, title); return `Renamed it to ${title}, and saved it.`; } };
    }
    case 'duplicate-note': {
      const note = getNote();
      return { run: async () => { await context.duplicateNote(note); return 'Duplicated the note.'; } };
    }
    case 'save-as-template': {
      getNote();
      return { run: async () => { await context.saveAsTemplate(context.shown); return 'Saved a copy as a template.'; } };
    }
    case 'new-note-from-template': {
      const template = context.templates.find(({ note }) => context.getNoteUri(note) === args.template);
      if (!template) {
        const uris = context.templates.map(({ note }) => `${context.getNoteUri(note)} ${titleOf(note)}`);
        throw new Error(`${String(args.template)} is no template of this workspace. ${uris.length > 0 ? `Its templates are:\n${uris.join('\n')}` : 'It has none.'}`);
      }
      return { run: async () => { await context.openTemplate(template); return `Started a note from ${titleOf(template.note)}. It is not saved.`; } };
    }
    case 'move-note-to-folder': {
      const { id: noteId, provider } = getNote();
      const entry = folderTree.allNotes.find(({ note }) => note.id === noteId && note.provider === provider);
      if (!entry) throw new Error('The note is not in the workspace on screen, so its folders are not known.');
      const folder = findFolder(folderTree, String(args.folder));
      return { run: async () => { await context.moveNote(entry.note, folder?.id ?? null); return folder ? `Moved it to ${toPath(folder)}.` : 'Moved it out of its folder.'; } };
    }
    case 'delete-note': {
      const note = getNote();
      const { title, action, detail } = describeNoteDeletion(note);
      return {
        ask: { title, detail, about: [['Note', titleOf(note)], ['In', noteWorkspaceLabel(note)]], confirmLabel: action, destructive: true },
        run: async () => { await context.deleteNote(note); return 'Deleted the note.'; },
      };
    }
    case 'share-note': {
      const note = getNote();
      const { read = note.readPermission, write = note.writePermission } = args as { read?: NotePermissionRole; write?: NotePermissionRole };
      if (args.read === undefined && args.write === undefined) throw new Error('Say who can read or edit it, with --read or --write.');
      if (read === note.readPermission && write === note.writePermission) return { run: async () => 'The note is already shared that way.' };
      const describe = (labels: Record<NotePermissionRole, string>, from: NotePermissionRole, to: NotePermissionRole) => (
        from === to ? labels[to] : `${labels[from]} → ${labels[to]}`
      );
      return {
        ask: {
          title: 'Change Sharing',
          detail: 'Changes who can open this note on HackMD.',
          about: [
            ['Note', titleOf(note)],
            ['Read', describe(READ_PERMISSION_LABELS, note.readPermission, read)],
            ['Write', describe(WRITE_PERMISSION_LABELS, note.writePermission, write)],
          ],
          confirmLabel: 'Change Sharing',
        },
        run: async () => { await context.updateNote(note, { readPermission: read, writePermission: write }); return 'Changed who can read and edit it.'; },
      };
    }
    case 'new-folder': {
      const name = getText('name');
      const parent = args.folder === undefined ? context.selectedParentFolderId : findFolder(folderTree, String(args.folder))?.id;
      return { run: async () => { await context.createFolder(name, parent ?? null); return `Made the folder ${name}.`; } };
    }
    case 'rename-folder': {
      const folder = getFolder();
      const name = getText('name');
      return { run: async () => { await context.renameFolder(folder.id, name); return `Renamed ${toPath(folder)} to ${name}.`; } };
    }
    case 'delete-folder': {
      const folder = getFolder();
      const { title, action, detail } = describeFolderDeletion(folder.name, context.workspaceProvider);
      return {
        ask: { title, detail, about: [['Folder', toPath(folder)]], confirmLabel: action, destructive: true },
        args: { folder: folder.id },
        run: async () => { await context.deleteFolder(folder); return `Deleted the folder ${toPath(folder)}.`; },
      };
    }
    case 'close-tab':
    case 'close-other-tabs':
    case 'close-tabs-to-right': {
      const which = ({ 'close-tab': 'tab', 'close-other-tabs': 'others', 'close-tabs-to-right': 'right' } as const)[id];
      const { question, close } = context.planClose(which, getTab());
      return {
        ask: question && toConfirm(question),
        run: async () => { close(); return which === 'tab' ? 'Closed the tab.' : 'Closed the tabs.'; },
      };
    }
    case 'clear-offline-copies':
      return { ask: toConfirm(CLEAR_OFFLINE_COPIES), run: async () => { await context.clearOfflineCopies(); return 'Cleared the offline copies.'; } };
    default:
      return undefined;
  }
}
