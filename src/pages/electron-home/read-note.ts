import { toNoteIdentity, type NoteIdentity } from '@/core/documents/document-key';
import { toPluginDocument } from '@/core/providers/plugin-notes';
import type { DocumentSummary, HackDeskElectronAPI, RepositoryValue } from '@/lib/electron-api';
import { runHackmdRequest } from '@/lib/hackmd-requests';
import { stripIpcErrorPrefix } from '@/lib/note-errors';

/** Reads a note. One of the Local Vault comes without what its folder's list says of it. */
export async function readNote(api: HackDeskElectronAPI, note: NoteIdentity, signal?: AbortSignal): Promise<RepositoryValue<DocumentSummary>> {
  if (note.provider === 'hackmd') return runHackmdRequest(api.hackmd, signal, api.hackmd.getNote, [note.id, note.workspace]);
  const identity = toNoteIdentity(note);
  try {
    return { source: 'remote', data: toPluginDocument(identity, await api.providers.call(note.provider, 'read', identity)) };
  } catch (error) {
    return { source: 'error', error: stripIpcErrorPrefix(error instanceof Error ? error.message : String(error)) };
  }
}

/** What a failed read still has to show: the last one that worked. HackMD's answers come with their own. */
export function withLastRead<T>(value: RepositoryValue<T>, last: RepositoryValue<T> | undefined): RepositoryValue<T> {
  return value.source === 'error' && value.data === undefined && last?.data !== undefined ? { ...value, data: last.data } : value;
}
