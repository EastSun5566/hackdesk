import { vi } from 'vitest';

import type { DocumentSummary, FolderPathSummary, NoteSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import type { AgentOperationContext } from './agent-operations';
import type { OpenNoteTab } from './note-workspace';

const folder = (id: string, name: string, parentId: string | null = null): FolderPathSummary => ({ id, name, parentId, icon: null, color: null, clientId: null });
const FOLDERS = [folder('f1', 'Plans'), folder('f2', '2026', 'f1'), folder('f3', 'Templates')];

const note = (id: string, title: string, folderPaths: FolderPathSummary[] = []) => ({
  id, provider: 'hackmd', workspace: null, title, content: 'Text', readPermission: 'owner', writePermission: 'owner', updatedAtMillis: null, folderPaths,
}) as unknown as DocumentSummary;

/** A window with Plan open, a note in no folder, and a template. */
export function createOperationContext(): AgentOperationContext {
  const plan = note('n1', 'Plan');
  const folderTree = buildHackmdFolderTree([plan, note('t1', 'Weekly', [FOLDERS[2]])], FOLDERS);
  const work = () => vi.fn(async () => undefined);
  return {
    activeTab: { tabId: 'tab', noteId: 'n1', provider: 'hackmd', workspace: null, title: 'Plan' } as OpenNoteTab,
    selectedDocument: plan,
    shown: { title: 'Plan', content: 'Typed' },
    folderTree,
    selectedFolder: null,
    selectedParentFolderId: undefined,
    workspaceProvider: 'hackmd',
    templates: folderTree.allNotes.filter(({ note: { id } }) => id === 't1'),
    saveDraft: work(),
    saveNote: work(),
    duplicateNote: work(),
    saveAsTemplate: work(),
    openTemplate: work(),
    moveNote: work(),
    deleteNote: work(),
    updateNote: work(),
    createFolder: work(),
    renameFolder: work(),
    deleteFolder: work(),
    getNoteUri: ({ id }: NoteSummary) => `hackmd://note/${id}`,
    planClose: vi.fn(() => ({ question: null, close: vi.fn() })),
    clearOfflineCopies: work(),
  };
}
