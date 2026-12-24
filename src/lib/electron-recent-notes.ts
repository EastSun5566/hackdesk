import { getNoteIdentityKey, isSameNote, type NoteIdentity } from '@/core/documents/document-key';
import { readStoredNote } from '@/core/documents/earlier-note-names';

import type { NoteSummary } from './electron-api';
import { trySetStorageItem } from './storage';

export type ElectronRecentNote = {
  vaultId?: string;
  /** The HackMD account that opened the note; other notes have none. */
  accountId?: string;
  noteId: string;
  provider: string;
  workspace: string | null;
  title: string;
  shortId: string;
  lastOpenedAtMillis: number;
};

export const ELECTRON_RECENT_NOTES_STORAGE_KEY = 'hackdesk_electron_recent_notes';
export const ELECTRON_RECENT_NOTES_LIMIT = 12;

export const getRecentNoteIdentity = ({ provider, workspace, noteId }: ElectronRecentNote): NoteIdentity => ({ provider, workspace, id: noteId });

/** The same note opened in another folder, or by another account, is another entry. */
const getOwner = ({ provider, vaultId, accountId }: Pick<ElectronRecentNote, 'provider' | 'vaultId' | 'accountId'>) => (
  provider === 'vault' ? vaultId ?? 'unknown' : provider === 'hackmd' ? accountId ?? '' : ''
);
const getRecentNoteKey = (note: ElectronRecentNote) => `${getOwner(note)}:${getNoteIdentityKey(getRecentNoteIdentity(note))}`;

const normalizeName = (name: unknown) => (typeof name === 'string' && name.trim() ? name.trim() : null);

function normalizeTitle(title: unknown) {
  return typeof title === 'string' && title.trim() ? title.trim() : 'Untitled';
}

function normalizeShortId(shortId: unknown, noteId: string) {
  return typeof shortId === 'string' && shortId.trim() ? shortId.trim() : noteId;
}

export function normalizeRecentNotes(value: unknown): ElectronRecentNote[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const seen = new Set<string>();
  const notes: ElectronRecentNote[] = [];

  for (const item of value) {
    const candidate = readStoredNote(item) as Partial<ElectronRecentNote> | null | undefined;
    if (!candidate || typeof candidate.noteId !== 'string' || !candidate.noteId.trim() || typeof candidate.provider !== 'string') {
      continue;
    }

    const { provider } = candidate;
    const noteId = candidate.noteId.trim();
    const vaultId = provider === 'vault' ? normalizeName(candidate.vaultId) : null;
    const accountId = provider === 'hackmd' ? normalizeName(candidate.accountId) : null;
    const note: ElectronRecentNote = {
      noteId,
      ...(vaultId ? { vaultId } : {}),
      ...(accountId ? { accountId } : {}),
      provider,
      workspace: normalizeName(candidate.workspace),
      title: normalizeTitle(candidate.title),
      shortId: normalizeShortId(candidate.shortId, noteId),
      lastOpenedAtMillis: typeof candidate.lastOpenedAtMillis === 'number' && Number.isFinite(candidate.lastOpenedAtMillis)
        ? candidate.lastOpenedAtMillis
        : 0,
    };
    const key = getRecentNoteKey(note);
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    notes.push(note);
  }

  const counts = new Map<string, number>();
  return notes
    .sort((left, right) => right.lastOpenedAtMillis - left.lastOpenedAtMillis)
    .filter((note) => {
      const bucket = `${note.provider}:${getOwner(note)}`;
      const count = counts.get(bucket) ?? 0;
      counts.set(bucket, count + 1);
      return count < ELECTRON_RECENT_NOTES_LIMIT;
    });
}

export function readRecentNotes(storage: Storage) {
  try {
    return normalizeRecentNotes(JSON.parse(storage.getItem(ELECTRON_RECENT_NOTES_STORAGE_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function writeRecentNotes(storage: Storage, notes: ElectronRecentNote[]) {
  return trySetStorageItem(storage, ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify(normalizeRecentNotes(notes)));
}

export function upsertRecentNote(notes: ElectronRecentNote[], note: Pick<NoteSummary, keyof NoteIdentity | 'title' | 'shortId'> & { localVaultId?: string; accountId?: string }, now = Date.now()) {
  const { provider, workspace, localVaultId, accountId } = note;
  const isLocal = provider === 'vault';
  const isHackmd = provider === 'hackmd';
  const recent: ElectronRecentNote = {
    noteId: note.id,
    ...(isLocal && localVaultId ? { vaultId: localVaultId } : {}),
    ...(isHackmd && accountId ? { accountId } : {}),
    provider,
    workspace,
    title: normalizeTitle(note.title),
    shortId: normalizeShortId(note.shortId, note.id),
    lastOpenedAtMillis: now,
  };
  const key = getRecentNoteKey(recent);
  return normalizeRecentNotes([recent, ...notes.filter((candidate) => getRecentNoteKey(candidate) !== key)]);
}

/** Removes a note of the open folder or account. */
export function removeRecentNote(notes: ElectronRecentNote[], note: NoteIdentity, vaultId?: string, accountId?: string) {
  const owner = getOwner({ provider: note.provider, vaultId, accountId });
  return notes.filter((recent) => !recentNoteMatches(note, recent) || getOwner(recent) !== owner);
}

export const recentNoteMatches = (note: NoteIdentity, recent: ElectronRecentNote) => isSameNote(note, getRecentNoteIdentity(recent));
