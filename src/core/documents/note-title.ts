export const UNTITLED = 'Untitled';

/** What a new note is called: its title, or else its first line. */
export function deriveNoteTitle(title: string, text: string) {
  const own = title.trim();
  if (own && own !== UNTITLED) return own;
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return firstLine?.replace(/^#{1,6}\s+/, '').trim() || own || UNTITLED;
}
