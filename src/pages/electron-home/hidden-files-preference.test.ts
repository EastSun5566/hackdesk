import { describe, expect, it } from 'vitest';
import { isHiddenLocalPath } from './hidden-files-preference';
import { toShownVaultLists } from './local-vault-adapter';
import type { WorkspaceLists } from '@/core/providers/note-provider';

describe('hidden local paths', () => {
  it('hides dotfiles and descendants of dotfolders, but not ordinary names', () => {
    expect(isHiddenLocalPath('notes/.draft.md')).toBe(true);
    expect(isHiddenLocalPath('.private/note.md')).toBe(true);
    expect(isHiddenLocalPath('notes/v1.2.md')).toBe(false);
    const times = { createdAtMillis: null, updatedAtMillis: null };
    const lists: WorkspaceLists = {
      workspace: 'vault', skippedFiles: [],
      folders: ['visible', '.hidden'].map((name) => ({ id: `local-folder:${name}`, name, parent: null, ...times })),
      notes: ['visible/a.md', '.hidden/b.md'].map((path) => ({ id: path, title: path, path, folder: null, revision: '', ...times })),
    };
    const shown = (showHidden: boolean) => Object.values(toShownVaultLists(lists, showHidden)).map((entries) => entries.map(({ id }) => id).sort());
    expect(shown(false).sort()).toEqual([['local-folder:visible'], ['visible/a.md']]);
    expect(shown(true).sort()).toEqual([['.hidden/b.md', 'visible/a.md'], ['local-folder:.hidden', 'local-folder:visible']]);
  });
});
