import { toDocumentKey, toDraftKey, type NoteIdentity } from './document-key';
import type { KeptNote } from './unsaved-notes';

/**
 * Earlier versions stored a note by its `teamPath` and id, and a Local Vault note had a made-up team. This is
 * the only place that knows it: whatever reads stored tabs, recent notes or unsaved text turns the names into
 * today's here first. Today's names pass through as they are.
 */

const VAULT_TEAM_PATH = '__hackdesk_local_vault__';

const readPlace = (teamPath: string | null): Omit<NoteIdentity, 'id'> => (
  teamPath === VAULT_TEAM_PATH ? { provider: 'vault', workspace: null } : { provider: 'hackmd', workspace: teamPath }
);

/** A stored tab or recent note. One with neither name comes back as it is, for its reader to refuse. */
export function readStoredNote(stored: unknown): unknown {
  if (!stored || typeof stored !== 'object' || 'provider' in stored) return stored;
  const { teamPath, ...rest } = stored as { teamPath?: unknown };
  return teamPath === null || typeof teamPath === 'string' ? { ...rest, ...readPlace(teamPath) } : stored;
}

/** The tabs of a workspace, as they were stored. */
export function readStoredLayout(stored: string | null): unknown {
  const layout: unknown = JSON.parse(stored ?? 'null');
  const tabs = (layout as { tabs?: unknown } | null)?.tabs;
  if (!tabs || typeof tabs !== 'object') return layout;
  return { ...layout as object, tabs: Object.fromEntries(Object.entries(tabs).map(([tabId, tab]) => [tabId, readStoredNote(tab)])) };
}

/** Gives every kept note, and the ids of those that got today's key. */
export function renameKeptNotes(notes: KeptNote[]): { notes: KeptNote[]; renamed: string[] } {
  const renamed: string[] = [];
  return {
    renamed,
    notes: notes.map((note) => {
      const key = readStoredKey(note.key);
      if (key === note.key) return note;
      renamed.push(note.id);
      return { ...note, key };
    }),
  };
}

function readStoredKey(key: string): string {
  try {
    const [scopeKey, draftKey] = JSON.parse(key) as [string, string];
    // Today's has JSON after `note:`, and no team or id of an earlier one began with a bracket.
    const [, teamPath, id] = /^note:([^:[]*):(.*)$/s.exec(draftKey) ?? [];
    if (id === undefined) return key;
    return toDocumentKey(scopeKey, toDraftKey({ ...readPlace(teamPath === 'personal' ? null : teamPath), id }));
  } catch {
    // A key of any other form is no window's.
    return key;
  }
}
