import { describe, expect, it } from 'vitest';

import { toDocumentKey } from './document-key';
import { moveHistoryNotes } from './unsaved-history-notes';

const kept = (id: string, key: string) => ({ id, key, text: `Text of ${id}`, details: { title: id, baseTitle: 'Saved', baseContent: 'Saved' } });

describe('unsaved text of the History workspace', () => {
  it('goes to My Workspace of the same account, and leaves other text alone', () => {
    const others = [kept('a', toDocumentKey('personal@one', 'note:personal:n2')), kept('b', toDocumentKey('team:history@one', 'note:history:n1')), kept('c', 'damaged')];
    const { notes, moved } = moveHistoryNotes([...others, kept('d', toDocumentKey('history@one', 'note:team:n1')), kept('e', toDocumentKey('history@two', 'draft:d1'))]);
    expect(notes).toEqual([...others, kept('d', toDocumentKey('personal@one', 'note:team:n1')), kept('e', toDocumentKey('personal@two', 'draft:d1'))]);
    expect(moved).toEqual(['d', 'e']);
  });

  it('becomes a new draft where My Workspace has unsaved text of the same note', () => {
    const home = kept('a', toDocumentKey('personal@one', 'note:personal:n1'));
    const { notes } = moveHistoryNotes([kept('b', toDocumentKey('history@one', 'note:personal:n1')), home]);
    expect(notes).toEqual([{ id: 'b', key: toDocumentKey('personal@one', 'draft:b'), text: 'Text of b', details: { title: 'b' } }, home]);
  });
});
