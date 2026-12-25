import { parseDocumentKey, toDocumentKey } from './document-key';
import type { KeptNote } from './unsaved-notes';

/**
 * History was a workspace with unsaved text of its own before it became a panel in the sidebar. That text goes to
 * My Workspace of the same account. Where that has unsaved text of the same note already, it becomes a new draft,
 * so neither is lost.
 * Gives every note, and the ids of those that moved.
 */
export function moveHistoryNotes(notes: KeptNote[]): { notes: KeptNote[]; moved: string[] } {
  const keys = new Set(notes.map(({ key }) => key));
  const moved: string[] = [];
  return {
    moved,
    notes: notes.map((note) => {
      const [scopeKey, draftKey] = readKey(note.key);
      if (!scopeKey.startsWith('history@')) return note;
      moved.push(note.id);
      const homeKey = scopeKey.replace('history', 'personal');
      const key = toDocumentKey(homeKey, draftKey);
      return keys.has(key)
        ? { ...note, key: toDocumentKey(homeKey, `draft:${note.id}`), details: { title: note.details.title } }
        : { ...note, key };
    }),
  };
}

/** A key of any other form is none of History's. */
function readKey(key: string): [scopeKey: string, draftKey: string] {
  try {
    const parts: unknown = parseDocumentKey(key);
    if (Array.isArray(parts) && typeof parts[0] === 'string' && typeof parts[1] === 'string') return [parts[0], parts[1]];
  } catch { /* Not one of the windows' keys. */ }
  return ['', ''];
}
