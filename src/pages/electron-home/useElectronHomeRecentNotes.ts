import { useCallback, useEffect, useMemo, useState } from 'react';

import type { NoteIdentity } from '@/core/documents/document-key';
import type { PluginProvider } from '@/core/providers/features';
import type { LocalNoteListSummary } from '@/core/providers/vault-lists';
import type { NoteSummary } from '@/lib/electron-api';
import { restoreToHistory } from '@/lib/history-dismissals';
import {
  readRecentNotes,
  removeRecentNote,
  upsertRecentNote,
  writeRecentNotes,
  type ElectronRecentNote,
} from '@/lib/electron-recent-notes';

const NO_PROVIDERS: readonly PluginProvider[] = [];

export function useElectronHomeRecentNotes(
  storage: Storage = window.localStorage,
  vaultId: string | null = null,
  hackmdAccountId: string | null = null,
  pluginProviders: readonly PluginProvider[] = NO_PROVIDERS,
) {
  const [recentNotes, setRecentNotes] = useState<ElectronRecentNote[]>(() => readRecentNotes(storage));
  const accountId = hackmdAccountId ?? undefined;

  useEffect(() => { setRecentNotes(readRecentNotes(storage)); }, [storage, vaultId, accountId]);

  const updateRecentNotes = useCallback((updater: (current: ElectronRecentNote[]) => ElectronRecentNote[]) => {
    setRecentNotes((current) => {
      const next = updater(current);
      if (next !== current) writeRecentNotes(storage, next);
      return next;
    });
  }, [storage]);

  const trackRecentNote = useCallback((note: NoteSummary) => {
    const noteVaultId = (note as Partial<LocalNoteListSummary>).localVaultId;
    if (note.provider === 'vault' && (!vaultId || (noteVaultId && noteVaultId !== vaultId))) return;
    // Opening a note removed from History is a new visit: it shows there again.
    if (note.provider === 'hackmd') restoreToHistory(accountId, note.id);
    updateRecentNotes((current) => upsertRecentNote(current, {
      ...note,
      localVaultId: note.provider === 'vault' ? vaultId ?? undefined : undefined,
      accountId,
    }));
  }, [updateRecentNotes, vaultId, accountId]);

  const removeRecentNoteEntry = useCallback((note: NoteIdentity) => {
    updateRecentNotes((current) => removeRecentNote(current, note, vaultId ?? undefined, accountId));
  }, [updateRecentNotes, vaultId, accountId]);

  const syncLocalRecentNotes = useCallback((notes: NoteSummary[]) => {
    if (!vaultId) return;
    const byId = new Map(notes.filter((note) => note.provider === 'vault'
      && (note as Partial<LocalNoteListSummary>).localVaultId === vaultId).map((note) => [note.id, note]));
    updateRecentNotes((current) => {
      let changed = false;
      const next = current.map((recent) => {
        const note = recent.provider === 'vault' && recent.vaultId === vaultId ? byId.get(recent.noteId) : undefined;
        if (!note || (note.title === recent.title && note.shortId === recent.shortId)) return recent;
        changed = true;
        return { ...recent, title: note.title, shortId: note.shortId };
      });
      return changed ? next : current;
    });
  }, [updateRecentNotes, vaultId]);

  // Local notes show for their folder, HackMD notes for the account that opened them, and a plugin's while it is on.
  const shownNotes = useMemo(() => recentNotes.filter(({ provider, ...note }) => (
    provider === 'vault' ? !!vaultId && note.vaultId === vaultId
      : provider === 'hackmd' ? note.accountId === accountId
        : pluginProviders.some(({ scheme }) => scheme === provider)
  )).slice(0, 12), [recentNotes, vaultId, accountId, pluginProviders]);

  return {
    recentNotes: shownNotes,
    removeRecentNoteEntry,
    trackRecentNote,
    syncLocalRecentNotes,
  };
}
