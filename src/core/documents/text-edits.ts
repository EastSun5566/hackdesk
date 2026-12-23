import type { TextEdit } from '../plugin-api';

/** Checks edits that a plugin returned for a text of `length` characters. It may return one, several or nothing. */
export function readTextEdits(edits: unknown, length: number): TextEdit[] {
  if (edits === undefined || edits === null) return [];
  return (Array.isArray(edits) ? edits : [edits]).map((edit: unknown) => {
    const { from, to = from, insert } = Object(edit) as Partial<TextEdit>;
    if (!Number.isInteger(from) || !Number.isInteger(to) || (insert !== undefined && typeof insert !== 'string')) {
      throw new TypeError("An edit looks like { from: 0, to: 5, insert: 'text' }.");
    }
    if (from! < 0 || to! < from! || to! > length) {
      throw new RangeError(`An edit from ${from} to ${to} is outside the note, which has ${length} characters.`);
    }
    return { from: from!, to: to!, ...(insert === undefined ? {} : { insert }) };
  });
}
