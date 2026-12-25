import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import type { PluginDocument } from '@/core/plugin-api';
import { parseResourceUri, type ResourceRef } from '@/core/resource-uri';
import type { HackDeskElectronAPI } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';
import { getNoNoteMessage } from '@/lib/note-errors';

import { getNoteResourceUri, getTabResourceUri, type LocalNoteLocation } from './agent-editor-snapshot';
import { providePluginDocuments, tellPluginsDocumentChanged } from './plugins';
import { isDraftNoteTab, type NoteIdentity, type OpenNoteTab } from './note-workspace';
import { readNote } from './read-note';
import type { useWorkbenchDocuments } from './useWorkbenchDocuments';

/**
 * Gives plugins the window's notes as `hd.documents` (RFC 0001, API v1). Returns how they name a note
 * or a tab, or null when nothing says where it is, and how they read one.
 */
export function usePluginDocuments({ api, activeTab, tabs, findLocalNote, localSnapshots, workbenchDocuments }: {
  api?: HackDeskElectronAPI;
  activeTab: OpenNoteTab | null;
  tabs: Record<string, OpenNoteTab>;
  findLocalNote: (noteId: string) => LocalNoteLocation | null;
  /** The Local Vault folders on screen. */
  localSnapshots: readonly Pick<LocalVaultSnapshot, 'vaultId' | 'notes'>[];
  workbenchDocuments: Pick<ReturnType<typeof useWorkbenchDocuments>, 'getTabContent' | 'getTabDocument' | 'getTabTitle' | 'isTabDirty'>;
}) {
  const { getTabContent, getTabDocument, getTabTitle, isTabDirty } = workbenchDocuments;

  // Where each open Local Vault note was last seen. A note whose file is deleted keeps its URI while it
  // is open, so its text can still be read.
  const lastLocations = useRef(new Map<string, LocalNoteLocation>());
  const locateNote = useCallback(
    (noteId: string) => findLocalNote(noteId) ?? lastLocations.current.get(noteId) ?? null,
    [findLocalNote],
  );
  const getNoteUri = useCallback((note: NoteIdentity) => getNoteResourceUri(note, locateNote), [locateNote]);
  useLayoutEffect(() => {
    const locations = new Map<string, LocalNoteLocation>();
    for (const tab of Object.values(tabs)) {
      const location = 'noteId' in tab ? locateNote(tab.noteId) : null;
      if ('noteId' in tab && location) locations.set(tab.noteId, location);
    }
    lastLocations.current = locations;
  }, [locateNote, tabs]);

  /** What a tab shows, or null while its note hasn't loaded. */
  function readTab(tab: OpenNoteTab): PluginDocument | null {
    const uri = getTabResourceUri(tab, locateNote);
    if (!uri || !(isDraftNoteTab(tab) || getTabDocument(tab) || isTabDirty(tab))) return null;
    return { uri, title: getTabTitle(tab), text: getTabContent(tab) };
  }

  function findNote(ref: ResourceRef): NoteIdentity | null {
    if (ref.scheme === 'hackmd') return { provider: 'hackmd', workspace: ref.teamPath, id: ref.noteId };
    if (ref.scheme === 'plugin') return { provider: ref.provider, workspace: null, id: ref.noteId };
    const file = ref.scheme === 'vault' && localSnapshots.find((snapshot) => snapshot.vaultId === ref.vaultId)?.notes
      .find((candidate) => candidate.relativePath === ref.path);
    return file ? { provider: 'vault', workspace: null, id: file.id } : null;
  }

  async function open(uri: string): Promise<PluginDocument> {
    // A tab in the background may show an old copy, so its note is read again unless it has unsaved text.
    const tab = Object.values(tabs).find((candidate) => (
      getTabResourceUri(candidate, locateNote) === uri
      && (candidate.tabId === activeTab?.tabId || isDraftNoteTab(candidate) || isTabDirty(candidate))
    ));
    const shown = tab && readTab(tab);
    if (shown) return shown;

    const ref = parseResourceUri(uri);
    const note = ref && findNote(ref);
    if (!api || !note) throw new Error(getNoNoteMessage(uri));
    const result = await readNote(api, note);
    if (result.source === 'error') throw new Error(result.error);
    return { uri, title: result.data.title, text: result.data.content };
  }

  /** The same object while nothing in it changes, so a component can use it as `useSyncExternalStore` needs. */
  const lastActive = useRef<PluginDocument | null>(null);
  function active() {
    const last = lastActive.current;
    const now = activeTab && readTab(activeTab);
    if (now?.uri !== last?.uri || now?.title !== last?.title || now?.text !== last?.text) lastActive.current = now;
    return lastActive.current;
  }

  // Every render, so a plugin always reads what the window shows now.
  useLayoutEffect(() => providePluginDocuments({ active, open }));

  const told = useRef<PluginDocument | null>(null);
  useEffect(() => {
    const now = active();
    if (now === told.current) return;
    told.current = now;
    tellPluginsDocumentChanged();
  });

  return { getNoteUri, getTabUri: (tab: OpenNoteTab) => getTabResourceUri(tab, locateNote), readNote: open };
}
