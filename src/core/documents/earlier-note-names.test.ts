import { describe, expect, it } from 'vitest';

import { toDocumentKey, toDraftKey } from './document-key';
import { readStoredLayout, readStoredNote, renameKeptNotes } from './earlier-note-names';

const VAULT = '__hackdesk_local_vault__';
const tab = { tabId: 't', noteId: 'n', title: 'Note' };

describe('a stored tab or recent note', () => {
  it.each([
    ['a Local Vault', VAULT, { provider: 'vault', workspace: null }],
    ['My Workspace', null, { provider: 'hackmd', workspace: null }],
    ['a team', 'atlas', { provider: 'hackmd', workspace: 'atlas' }],
  ])('of %s gets its provider', (_, teamPath, place) => {
    expect(readStoredNote({ ...tab, teamPath })).toEqual({ ...tab, ...place });
  });

  it('stays as it is with a provider, or without any name', () => {
    for (const stored of [{ ...tab, provider: 'gist', workspace: 'mine' }, { kind: 'draft', draftId: 'd' }, { ...tab, teamPath: 1 }, 'x', null]) expect(readStoredNote(stored)).toBe(stored);
  });
});

it('reads the tabs of a layout, and leaves the rest alone', () => {
  const rest = { version: 3, scopeKey: 'home', panes: [{ tabIds: ['t'] }], drafts: { t: { title: 'Note', content: 'Text' } } };
  expect(readStoredLayout(JSON.stringify({ ...rest, tabs: { t: { ...tab, teamPath: VAULT } } }))).toEqual({ ...rest, tabs: { t: { ...tab, provider: 'vault', workspace: null } } });
  for (const stored of ['null', '1', '{"tabs":null}', '{"version":3}']) expect(readStoredLayout(stored)).toEqual(JSON.parse(stored));
  expect(readStoredLayout(null)).toBeNull();
});

describe('the key of unsaved text', () => {
  const kept = (key: string) => ({ id: 'a', key, text: 'Text', details: { title: 'Note' } });
  const today = (workspace: string | null, id: string, provider = 'hackmd') => toDocumentKey('home', toDraftKey({ provider, workspace, id }));

  it.each([
    [`note:${VAULT}:n`, today(null, 'n', 'vault')],
    ['note:personal:n', today(null, 'n')],
    ['note:atlas:n', today('atlas', 'n')],
    ['note:atlas:a:b', today('atlas', 'a:b')],
  ])('%s names its provider, and the text stays', (draftKey, key) => {
    expect(renameKeptNotes([kept(toDocumentKey('home', draftKey))])).toEqual({ notes: [kept(key)], renamed: ['a'] });
  });

  it.each([toDocumentKey('home', 'draft:d'), today('atlas', 'a:b'), today(null, 'n', 'vault'), 'damaged', '[1]'])('%s stays as it is', (key) => {
    expect(renameKeptNotes([kept(key)])).toEqual({ notes: [kept(key)], renamed: [] });
  });
});
