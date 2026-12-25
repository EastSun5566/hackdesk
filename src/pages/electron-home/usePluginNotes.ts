import { useEffect, useLayoutEffect, useMemo } from 'react';

import type { PluginDocument, PluginNote } from '@/core/plugin-api';
import { parseResourceUri } from '@/core/resource-uri';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { NoteBacklinksInput, NoteLinkTarget } from '@/lib/note-index';
import type { LocalVaultSnapshot } from '@/lib/local-vault';

import { getNoteResourceUri } from './agent-editor-snapshot';
import { providePluginNotes, tellPluginsNotesChanged } from './plugins';
import { getLocalImageContext } from './local-vault-adapter';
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
function listLater(listed: readonly NoteSummary[]) {
  let made: { byUri: Map<string, NoteSummary>; notes: PluginNote[] } | null = null;
  return () => {
    if (made) return made;
    const byUri = new Map<string, NoteSummary>();
    for (const note of listed) {
      const uri = getDocumentUri(note);
      if (uri) byUri.set(uri, note);
    }
    made = {
      byUri,
      notes: [...byUri].map(([uri, note]) => ({ uri, title: note.title, workspace: nameWorkspace(note) })),
    };
    return made;
  };
}

/** Gives plugins the notes of the window's workspace and how they link, as `hd.notes` (RFC 0001, API v1). */
export function usePluginNotes({ api, listed, localSnapshots, workspace, getNoteUri, getTabUri, getTabDocument, readNote, openNoteTarget, selectTab }: {
  api?: HackDeskElectronAPI;
  /** The notes of the workspace on screen. */
  listed: readonly NoteSummary[];
  /** The Local Vault folders HackDesk has read. */
  localSnapshots: readonly Pick<LocalVaultSnapshot, 'vaultId' | 'notes'>[];
  workspace: Pick<NoteWorkspaceState, 'tabs' | 'panes' | 'activePaneId'>;
  getNoteUri: (note: NoteIdentity) => string | null;
  getTabUri: (tab: OpenNoteTab) => string | null;
  readNote: (uri: string) => Promise<PluginDocument>;
  getTabDocument: (tab: OpenNoteTab) => DocumentSummary | undefined;
  openNoteTarget: OpenNoteTarget;
  selectTab: (paneId: string, tabId: string) => void;
}) {
  const list = useMemo(() => listLater(listed), [listed]);

  /** Local Vault notes that are gone, or in a folder that isn't open, have no URI and can't be shown. */
  function toPluginNote(target: NoteLinkTarget): PluginNote[] {
    const note = target.kind === 'local'
      ? { provider: 'vault', workspace: null, id: target.noteId }
      : { provider: 'hackmd', workspace: target.teamPath, id: target.noteId };
    const uri = getNoteUri(note);
    return uri ? [{ uri, title: target.title, workspace: nameWorkspace(note) }] : [];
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

  async function show(uri: string) {
    const note = list().byUri.get(uri);
    if (note) {
      openNoteTarget({ ...toRecent(note, note.title), shortId: note.shortId, vaultId: getLocalImageContext(note)?.vaultId });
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
    if (ref?.scheme === 'hackmd') openNoteTarget(toRecent({ provider: 'hackmd', workspace: ref.teamPath, id: ref.noteId }, title));
    if (ref?.scheme === 'plugin') openNoteTarget(toRecent({ provider: ref.provider, workspace: null, id: ref.noteId }, title));
    const file = ref?.scheme === 'vault' && localSnapshots.find(({ vaultId }) => vaultId === ref.vaultId)?.notes.find(({ relativePath }) => relativePath === ref.path);
    if (file) openNoteTarget({ ...toRecent({ provider: 'vault', workspace: null, id: file.id }, title), vaultId: ref.vaultId });
  }

  // Every render, so a plugin always reads what the window shows now.
  useLayoutEffect(() => providePluginNotes({ list: () => list().notes, backlinks, show }));
  useEffect(() => tellPluginsNotesChanged(), [list]);
}
