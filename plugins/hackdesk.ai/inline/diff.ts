import { diffArrays } from 'diff';

export type DiffPart = { type: 'equal' | 'delete' | 'insert'; text: string };

/** Texts with more changed tokens than this have little in common; the change is shown whole. */
const MAX_CHANGED_TOKENS = 3_000;

// Whitespace runs, single CJK characters (no spaces between words), or runs of anything else.
const TOKEN_PATTERN = /\s+|[぀-ヿ㐀-鿿가-힯豈-﫿＀-￯]|[^\s぀-ヿ㐀-鿿가-힯豈-﫿＀-￯]+/g;

export function tokenize(text: string) {
  return text.match(TOKEN_PATTERN) ?? [];
}

function push(parts: DiffPart[], type: DiffPart['type'], text: string) {
  if (!text) return;
  const last = parts.at(-1);
  if (last?.type === type) last.text += text;
  else parts.push({ type, text });
}

/**
 * Folds a space that sits between two changes into them, so "are a excelent" → "is an excellent"
 * reads as one change instead of three, and each change shows its deletion before its insertion.
 */
function coalesce(parts: DiffPart[]) {
  const result: DiffPart[] = [];
  let deleted = '';
  let inserted = '';
  const flush = () => {
    push(result, 'delete', deleted);
    push(result, 'insert', inserted);
    deleted = '';
    inserted = '';
  };
  parts.forEach((part, index) => {
    const between = part.type === 'equal' && !part.text.trim()
      && index > 0 && index < parts.length - 1 && (deleted || inserted);
    if (part.type === 'delete' || between) deleted += part.text;
    if (part.type === 'insert' || between) inserted += part.text;
    if (part.type === 'equal' && !between) {
      flush();
      push(result, 'equal', part.text);
    }
  });
  flush();
  return result;
}

/** Word-level diff of `before` into `after`; joining equal + delete gives `before`, equal + insert gives `after`. */
export function diffWords(before: string, after: string): DiffPart[] {
  const parts: DiffPart[] = [];
  const changes = diffArrays(tokenize(before), tokenize(after), { maxEditLength: MAX_CHANGED_TOKENS });
  if (!changes) {
    push(parts, 'delete', before);
    push(parts, 'insert', after);
    return parts;
  }
  for (const { added, removed, value } of changes) push(parts, added ? 'insert' : removed ? 'delete' : 'equal', value.join(''));
  return coalesce(parts);
}
