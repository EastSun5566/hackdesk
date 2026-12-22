import { useLayoutEffect } from 'react';

import type { LinkingNote } from '@/core/plugin-api';
import { formatResourceUri } from '@/core/resource-uri';
import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';
import type { NoteBacklinksInput, NoteLinkTarget } from '@/lib/note-index';

import { providePluginNotes } from './built-in-plugins';
import { getLocalImageContext, LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import type { OpenNoteTab } from './note-workspace';
import { toRecentNote, type OpenNoteTarget } from './useNoteLinkOpener';

/** The resource URI of a loaded note; null for a Local Vault note that doesn't say where it is. */
export function getDocumentUri(document: DocumentSummary) {
  if (document.teamPath !== LOCAL_VAULT_TEAM_PATH) {
    return formatResourceUri({ scheme: 'hackmd', noteId: document.id, teamPath: document.teamPath });
  }
  const local = getLocalImageContext(document);
  return local && formatResourceUri({ scheme: 'vault', vaultId: local.vaultId, path: local.relativePath });
}

/** What other notes' links to `document` are matched against. */
function getBacklinksTarget(document: DocumentSummary): NoteBacklinksInput['target'] {
  const local = getLocalImageContext(document);
  if (local) return { source: 'local', vaultId: local.vaultId, noteId: document.id };
  const { id, shortId, permalink, userPath, teamPath } = document;
  return { source: 'hackmd', id, shortId, permalink, userPath, teamPath };
}

function toLinkingNote(note: NoteLinkTarget, openNoteTarget: OpenNoteTarget): LinkingNote {
  const place = note.kind === 'local' ? note.vaultId : note.teamPath;
  return {
    id: JSON.stringify([note.kind, place, note.noteId]),
    title: note.title,
    workspace: note.kind === 'local' ? 'Local Vault' : note.teamPath ? `Team: ${note.teamPath}` : 'My Workspace',
    open: () => openNoteTarget(toRecentNote(note)),
  };
}

/** Gives plugins what HackDesk knows about how the window's notes link, as `hd.proposed.notes`. */
export function usePluginNotes({ api, tabs, getTabDocument, openNoteTarget }: {
  api?: HackDeskElectronAPI;
  tabs: Record<string, OpenNoteTab>;
  getTabDocument: (tab: OpenNoteTab) => DocumentSummary | undefined;
  openNoteTarget: OpenNoteTarget;
}) {
  // Every render, so a plugin always reads what the window shows now.
  useLayoutEffect(() => providePluginNotes({
    backlinks: async (uri) => {
      const document = Object.values(tabs).map(getTabDocument).find((candidate) => candidate && getDocumentUri(candidate) === uri);
      if (!api?.noteIndex || !document) throw new Error(`No open note is at ${uri}.`);
      const { notes } = await api.noteIndex.backlinks({ target: getBacklinksTarget(document) });
      return notes.map((note) => toLinkingNote(note, openNoteTarget));
    },
  }));
}
