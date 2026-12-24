import { useCallback, useContext, useMemo } from 'react';
import type { Extension } from '@codemirror/state';
import { QueryClientContext } from '@tanstack/react-query';

import { noteLinksHost, type NoteLinkCandidate } from '../../../plugins/hackdesk.editor/attach';
import { getHackDeskAPI, type DocumentSummary, type NoteSummary, type RepositoryValue, type UserSummary } from '@/lib/electron-api';
import { getHackmdNoteUrl } from '@/lib/electron-note-links';
import type { NoteLinkSource, NoteLinkTarget } from '@/lib/note-index';
import { hackmdEmbedRef, relativeVaultLink, type EmbedLine } from '@/lib/note-links';
import { useLatest } from '@/lib/use-latest';
import { getLocalImageContext, LOCAL_VAULT_TEAM_PATH } from '@/pages/electron-home/local-vault-adapter';
import { unwrapRepositoryValue } from '@/pages/electron-home/repository';
import { getNoteLinkSource } from '@/pages/electron-home/useNoteLinkOpener';

import { noteEmbeds, type NoteEmbedCard } from './embed-cards';

/** The other notes in this workspace, written as links from `document`. */
export function getNoteLinkCandidates(document: DocumentSummary | undefined, notes: NoteSummary[]): NoteLinkCandidate[] {
  if (!document) return [];
  if (document.workspace === LOCAL_VAULT_TEAM_PATH) {
    const fromPath = getLocalImageContext(document)?.relativePath;
    if (!fromPath) return [];
    return notes
      .filter(note => note.workspace === LOCAL_VAULT_TEAM_PATH && note.id !== document.id)
      // A vault note's short ID is its path inside the vault.
      .map(note => ({ title: note.title, detail: note.shortId, link: relativeVaultLink(fromPath, note.shortId), embedRef: null }));
  }
  return notes
    .filter(note => note.workspace !== LOCAL_VAULT_TEAM_PATH && note.id !== document.id)
    .map((note) => {
      const embedRef = hackmdEmbedRef({ ...note, teamPath: note.workspace });
      return { title: note.title, detail: embedRef, link: getHackmdNoteUrl(note), embedRef };
    });
}

/** Every tag the workspace's notes use, once each, in order. */
export function getWorkspaceTags(notes: NoteSummary[]) {
  return [...new Set(notes.flatMap(note => note.tags))].sort((left, right) => left.localeCompare(right));
}

const embedKey = (embed: EmbedLine) => (embed.kind === 'embed' ? `embed:${embed.raw}` : `url:${embed.url}`);

/** Cards for the same embed ask once per note, not on every redraw. */
function cachedEmbedCards(resolve: (target: string, kind: 'url' | 'embed') => Promise<NoteLinkTarget | null>) {
  const cards = new Map<string, Promise<NoteEmbedCard | null>>();
  return (embed: EmbedLine) => {
    const key = embedKey(embed);
    let card = cards.get(key);
    if (!card) {
      card = (embed.kind === 'embed' ? resolve(embed.raw, 'embed') : resolve(embed.url, 'url'))
        .then(found => (found ? { title: found.title, snippet: found.snippet } : null));
      cards.set(key, card);
    }
    return card;
  };
}

/**
 * Note links for one open note, attached to its editor: what can be linked from it, what its embed cards show, and how
 * they open. Everything here reads local data; opening is the only step that may call HackMD.
 */
export function useNoteLinks({ document, notes, openLink }: {
  document: DocumentSummary | undefined;
  notes: NoteSummary[];
  openLink: (target: string, kind: 'url' | 'embed') => void;
}): Extension | null {
  const api = getHackDeskAPI();
  // The signed-in user is already cached for the workspace rail; read it when a suggestion needs it.
  const queryClient = useContext(QueryClientContext);
  const from = getNoteLinkSource(document);
  const fromKey = from ? JSON.stringify(from) : null;

  const resolve = useCallback((target: string, kind: 'url' | 'embed') => {
    if (!api?.noteIndex || !fromKey) return Promise.resolve(null);
    return api.noteIndex.resolveLink({ target, kind, from: JSON.parse(fromKey) as NoteLinkSource }).catch(() => null);
  }, [api, fromKey]);

  // A new note (a new resolve) starts a new cache.
  const describe = useMemo(() => cachedEmbedCards(resolve), [resolve]);
  // The editor keeps the extension it opened with, which asks for what is current.
  const latest = useLatest({ document, notes, resolve, describe, openLink });

  return useMemo(() => (api?.noteIndex ? [noteEmbeds({
    describe: embed => latest.current.describe(embed),
    open: embed => (embed.kind === 'embed' ? latest.current.openLink(embed.raw, 'embed') : latest.current.openLink(embed.url, 'url')),
  }), noteLinksHost.of({
    candidates: () => getNoteLinkCandidates(latest.current.document, latest.current.notes),
    titleForUrl: async url => (await latest.current.resolve(url, 'url'))?.title ?? null,
    tags: () => getWorkspaceTags(latest.current.notes),
    userName: () => {
      if (latest.current.document?.workspace === LOCAL_VAULT_TEAM_PATH) return null;
      const user = unwrapRepositoryValue(queryClient?.getQueryData<RepositoryValue<UserSummary>>(['electron', 'hackmd', 'current-user']));
      return user?.name || null;
    },
  })] : null), [api, latest, queryClient]);
}
