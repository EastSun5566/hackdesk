import { useCallback, useEffect, useLayoutEffect, useMemo } from 'react';

import type { PluginApi, PluginDocument, PluginNote, WorkspaceNote } from '@/core/plugin-api';
import { parseResourceUri } from '@/core/resource-uri';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';
import { getRecentNoteIdentity, type ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { FolderTree } from '@/lib/hackmd-folders';
import { MAX_NOTE_SEARCH_QUERY_LENGTH, NOTE_MATCH_END, NOTE_MATCH_START, type NoteBacklinksInput, type NoteLinkTarget, type NoteSearchScope } from '@/lib/note-index';
import type { WorkspaceLists } from '@/core/providers/note-provider';

import { getNoteResourceUri } from './agent-editor-snapshot';
import { providePluginNotes, tellPluginsNotesChanged } from './plugins';
import { getLocalImageContext } from './local-vault-adapter';
import { getNoteKind } from './note-kind';
import type { NoteIdentity, NoteWorkspaceState, OpenNoteTab } from './note-workspace';
import type { OpenNoteTarget } from './useNoteLinkOpener';
import { noteWorkspaceLabel } from './workspace-root-labels';

/** The resource URI of a listed or loaded note; null for a Local Vault note that doesn't say where it is. */
export const getDocumentUri = (note: NoteSummary | DocumentSummary) => getNoteResourceUri(note, () => getLocalImageContext(note));

/** What other notes' links to `note` are matched against. */
function getBacklinksTarget(note: NoteSummary | DocumentSummary): NoteBacklinksInput['target'] {
  const local = getLocalImageContext(note);
  if (local) return { source: 'local', vaultId: local.vaultId, noteId: note.id };
  const { id, shortId, permalink, userPath, workspace: teamPath } = note;
  return { source: 'hackmd', id, shortId, permalink, userPath, teamPath };
}

const nameWorkspace = (note: Pick<NoteIdentity, 'provider' | 'workspace'>) => noteWorkspaceLabel(note, (team) => `Team: ${team}`);

const toRecent = ({ provider, workspace, id }: NoteIdentity, title: string): ElectronRecentNote => (
  { noteId: id, provider, workspace, title, shortId: id, lastOpenedAtMillis: Date.now() }
);

/** Names the notes on the first use, as most windows have no plugin that asks. */
function listLater(listed: readonly NoteSummary[], tree: FolderTree, workspaceName: string) {
  let made: { byUri: Map<string, NoteSummary>; notes: WorkspaceNote[] } | null = null;
  return () => {
    if (made) return made;
    const byUri = new Map<string, NoteSummary>();
    for (const note of listed) {
      const uri = getDocumentUri(note);
      if (uri) byUri.set(uri, note);
    }
    // What the sidebar puts under Root has no path.
    const folders = new Map(tree.allNotes.map(({ note, folderPath }) => [note, folderPath.at(-1)?.id ?? tree.unfiled.id]));
    made = {
      byUri,
      notes: [...byUri].map(([uri, note]) => ({
        uri,
        title: note.title,
        workspace: workspaceName,
        folder: folders.get(note) ?? null,
        // Opening a note may show that it is a deck.
        get type() { return getNoteKind(note); },
        tags: note.tags,
        updatedAt: note.updatedAtMillis,
        keywords: [note.description, note.shortId, note.workspace, note.userPath].filter((text) => !!text) as string[],
      })),
    };
    return made;
  };
}

/** Gives plugins the notes of the window's workspace and how they link, as `hd.notes` (RFC 0001, API v1). */
export function usePluginNotes({ api, listed, tree, recentNotes, workspaceName, searchScope, vaultLists, workspace, getNoteUri, getTabUri, getTabDocument, readNote, openNoteTarget, selectTab }: {
  api?: HackDeskElectronAPI;
  /** The notes of the workspace on screen. */
  listed: readonly NoteSummary[];
  /** Its folders. In a workspace of several Local Vault folders, those of the open one. */
  tree: FolderTree;
  recentNotes: readonly ElectronRecentNote[];
  /** What that workspace is called. */
  workspaceName: string;
  /** What a search for text covers; null when nothing in the workspace can be searched. */
  searchScope: NoteSearchScope | null;
  /** The Local Vault folders HackDesk has read. */
  vaultLists: readonly Pick<WorkspaceLists, 'workspace' | 'notes'>[];
  workspace: Pick<NoteWorkspaceState, 'tabs' | 'panes' | 'activePaneId'>;
  getNoteUri: (note: NoteIdentity) => string | null;
  getTabUri: (tab: OpenNoteTab) => string | null;
  readNote: (uri: string) => Promise<PluginDocument>;
  getTabDocument: (tab: OpenNoteTab) => DocumentSummary | undefined;
  openNoteTarget: OpenNoteTarget;
  selectTab: (paneId: string, tabId: string) => void;
}) {
  const list = useMemo(() => listLater(listed, tree, workspaceName), [listed, tree, workspaceName]);
  /** A listed note has the same name of its workspace everywhere. */
  const nameNote = useCallback((uri: string, title: string, note: NoteIdentity): PluginNote => (
    { uri, title, workspace: list().byUri.has(uri) ? workspaceName : nameWorkspace(note) }
  ), [list, workspaceName]);
  const recent = useMemo(() => {
    // A Local Vault note that is gone has no URI.
    const byUri = new Map(recentNotes.flatMap((entry) => {
      const uri = getNoteUri(getRecentNoteIdentity(entry));
      return uri ? [[uri, entry] as const] : [];
    }));
    let notes: PluginNote[] | null = null;
    return { byUri, list: () => notes ??= [...byUri].map(([uri, entry]) => nameNote(uri, entry.title, getRecentNoteIdentity(entry))) };
  }, [getNoteUri, nameNote, recentNotes]);

  /** Local Vault notes that are gone, or in a folder that isn't open, have no URI and can't be shown. */
  function toPluginNote(target: NoteLinkTarget): PluginNote[] {
    const note = target.kind === 'local'
      ? { provider: 'vault', workspace: null, id: target.noteId }
      : { provider: 'hackmd', workspace: target.teamPath, id: target.noteId };
    const uri = getNoteUri(note);
    return uri ? [nameNote(uri, target.title, note)] : [];
  }

  async function backlinks(uri: string) {
    const open = Object.values(workspace.tabs).map(getTabDocument).find((document) => document && getDocumentUri(document) === uri);
    const note = open ?? list().byUri.get(uri);
    if (!api?.noteIndex || !note) throw new Error(`No open or listed note is at ${uri}.`);
    // Nothing links to a plugin's note.
    if (note.provider !== 'vault' && note.provider !== 'hackmd') return [];
    const { notes } = await api.noteIndex.backlinks({ target: getBacklinksTarget(note) });
    return notes.flatMap(toPluginNote);
  }

  async function search(query: string) {
    const words = query.trim().slice(0, MAX_NOTE_SEARCH_QUERY_LENGTH);
    if (!api?.noteIndex || !searchScope || !words) return [];
    const { byUri, notes } = list();
    const { matches } = await api.noteIndex.search({ query: words, scope: searchScope });
    const byId = new Map(notes.map((note) => [byUri.get(note.uri)?.id, note]));
    // The index may still have a note that is gone, and has files the sidebar hides.
    return matches.flatMap(({ noteId, snippet }) => {
      const note = byId.get(noteId);
      return note ? [{ ...note, snippet: snippet.replaceAll(NOTE_MATCH_START, '').replaceAll(NOTE_MATCH_END, '') }] : [];
    });
  }

  const show: PluginApi['notes']['show'] = async (uri, { reveal } = {}) => {
    const note = list().byUri.get(uri);
    if (note) {
      openNoteTarget({ ...toRecent(note, note.title), shortId: note.shortId, vaultId: getLocalImageContext(note)?.vaultId }, { reveal });
      return;
    }
    // Its workspace says whether it is still there.
    const opened = reveal && recent.byUri.get(uri);
    if (opened) {
      openNoteTarget(opened, { reveal });
      return;
    }
    // Such as a new note, or one whose file is gone.
    const { activePaneId, panes, tabs } = workspace;
    const shown = panes.flatMap(({ paneId, tabIds }) => tabIds.filter((tabId) => getTabUri(tabs[tabId]) === uri).map((tabId) => ({ paneId, tabId })));
    const tab = shown.find(({ paneId }) => paneId === activePaneId) ?? shown[0];
    if (tab) {
      selectTab(tab.paneId, tab.tabId);
      return;
    }
    // Reading it says whether there is one, and what it is called.
    const { title } = await readNote(uri);
    const ref = parseResourceUri(uri);
    if (ref?.scheme === 'hackmd') openNoteTarget(toRecent({ provider: 'hackmd', workspace: ref.teamPath, id: ref.noteId }, title), { reveal });
    if (ref?.scheme === 'plugin') openNoteTarget(toRecent({ provider: ref.provider, workspace: null, id: ref.noteId }, title), { reveal });
    const file = ref?.scheme === 'vault' && vaultLists.find((lists) => lists.workspace === ref.vaultId)?.notes.find(({ path }) => path === ref.path);
    if (file) openNoteTarget({ ...toRecent({ provider: 'vault', workspace: null, id: file.id }, title), vaultId: ref.vaultId }, { reveal });
  };

  // Every render, so a plugin always reads what the window shows now.
  useLayoutEffect(() => providePluginNotes({ list: () => list().notes, recent: recent.list, backlinks, search, show }));
  useEffect(() => tellPluginsNotesChanged(), [list, recent]);

  return { showNote: (uri: string) => show(uri) };
}
