import { useCallback } from 'react';

import { toast } from '@/components/ui/toast';
import type { DocumentSummary } from '@/lib/electron-api';
import type { ElectronRecentNote } from '@/lib/electron-recent-notes';
import type { NoteLinkSource, NoteLinkTarget } from '@/lib/note-index';
import { parseHackmdUrl } from '@/lib/note-links';
import { getHackDeskAPI } from '@/lib/electron-api';
import { getHackmdNoteUrl } from '@/lib/electron-note-links';

import { getLocalImageContext } from './local-vault-adapter';

export type OpenNoteTarget = (target: ElectronRecentNote, options?: OpenNoteTargetOptions) => void;

/**
 * Shows a note in an open tab instead of a new one, as a book's tab turns chapters. `true` turns
 * the active tab; `{ tabId }` turns the tab named when the request started, since resolving a
 * link can take a round trip and the reader may switch tabs meanwhile.
 */
export type InPlaceTarget = boolean | { tabId: string };

export type OpenNoteTargetOptions = {
  inPlace?: InPlaceTarget;
  /** Also shows it in the sidebar, which then goes to the note's workspace. */
  reveal?: boolean;
};

/** What a link in `document` is resolved against; null for a draft, and for a plugin's note, which no other note is found from. */
export function getNoteLinkSource(document: DocumentSummary | undefined): NoteLinkSource | null {
  if (!document?.id) return null;
  if (document.provider === 'vault') {
    const local = getLocalImageContext(document);
    return local ? { source: 'local', vaultId: local.vaultId, noteId: document.id } : null;
  }
  return document.provider === 'hackmd' ? { source: 'hackmd', teamPath: document.workspace, noteId: document.id } : null;
}

export function toRecentNote(target: NoteLinkTarget): ElectronRecentNote {
  return target.kind === 'local'
    ? { vaultId: target.vaultId, noteId: target.noteId, provider: 'vault', workspace: null, title: target.title, shortId: target.noteId, lastOpenedAtMillis: Date.now() }
    : { noteId: target.noteId, provider: 'hackmd', workspace: target.teamPath, title: target.title, shortId: target.shortId, lastOpenedAtMillis: Date.now() };
}

const hasScheme = (value: string) => /^[a-z][a-z0-9+.-]*:/i.test(value);

type OpenNoteLinkInput = {
  target: string;
  kind?: 'url' | 'embed';
  /** The note the link is in, which relative links are read against. */
  document: DocumentSummary | undefined;
  openNoteTarget?: OpenNoteTarget;
  openExternal: (url: string) => void;
};

/**
 * Opens a link the way HackMD would: a note HackDesk can find opens in a tab, and anything else
 * in the browser. Local data is tried first; only a HackMD link nothing local knows costs one API
 * call. Resolves with the note opened in a tab, or null.
 */
export async function openNoteLink({ target, kind = 'url', document, openNoteTarget, openExternal }: OpenNoteLinkInput): Promise<ElectronRecentNote | null> {
  const api = getHackDeskAPI();
  const hackmd = kind === 'embed' || parseHackmdUrl(target) !== null;
  const relative = kind === 'url' && !hackmd && !hasScheme(target) && !target.startsWith('#');
  if (relative && document?.provider === 'hackmd') {
    // In a HackMD note, a relative link means what it means on hackmd.io.
    openExternal(new URL(target, getHackmdNoteUrl(document)).toString());
    return null;
  }
  if (!openNoteTarget || (!hackmd && !relative)) {
    if (kind === 'url') openExternal(target);
    return null;
  }

  const from = getNoteLinkSource(document);
  const local = from && api?.noteIndex
    ? await api.noteIndex.resolveLink({ target, kind, from }).catch(() => null)
    : null;
  if (local) {
    const note = toRecentNote(local);
    openNoteTarget(note);
    return note;
  }

  if (hackmd && api) {
    try {
      const { note: { id: noteId, ...place }, ...found } = await api.providers.call('hackmd', 'resolveLink', target);
      const note = { ...place, ...found, noteId, lastOpenedAtMillis: Date.now() };
      openNoteTarget(note);
      return note;
    } catch {
      // Not a note this account can open; a web link still opens in the browser below.
    }
  }
  if (kind === 'url' && hackmd) openExternal(target);
  else toast.error(kind === 'embed' ? `Could not find the embedded note “${target}”.` : `No note at “${target}”.`);
  return null;
}

/** `openNoteLink` for links in `document`. */
export function useNoteLinkOpener({ document, openNoteTarget, openExternal }: Omit<OpenNoteLinkInput, 'target' | 'kind'>) {
  return useCallback(
    (target: string, kind: 'url' | 'embed' = 'url') => openNoteLink({ target, kind, document, openNoteTarget, openExternal }),
    [document, openExternal, openNoteTarget],
  );
}
