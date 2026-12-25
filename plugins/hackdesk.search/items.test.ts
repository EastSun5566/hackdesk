import { describe, expect, it } from 'vitest';

import type { PluginNote, WorkspaceFolder, WorkspaceNote } from '@hackdesk/plugin';

import { createQuickOpen } from './items';

const folders: WorkspaceFolder[] = [
  { id: 'root', title: 'Root', parent: null },
  { id: 'projects', title: 'Projects', parent: null },
  { id: 'archive', title: 'Archive', parent: 'projects' },
];

function note(id: string, title: string, more: Partial<WorkspaceNote> = {}): WorkspaceNote {
  return { uri: `box://${id}`, title, workspace: 'Box', folder: 'root', type: 'note', tags: [], updatedAt: null, keywords: [], ...more };
}

function setup({ notes = [], recent = [], open = null, folder = null }: { notes?: WorkspaceNote[]; recent?: PluginNote[]; open?: string | null; folder?: string | null }) {
  const shown = { notes, recent };
  const search = createQuickOpen({
    documents: { active: () => (open ? { uri: open, title: '', text: '' } : null) },
    folders: { list: () => folders, active: () => folder },
    notes: { list: () => shown.notes, recent: () => shown.recent },
  } as unknown as Parameters<typeof createQuickOpen>[0]);
  const titles = (query: string, group = 'Notes') => search(query).filter((item) => item.group === group).map(({ title }) => title);
  return { shown, search, titles };
}

describe('Quick Open', () => {
  it('shows the notes opened last until something is typed', () => {
    const recent = Array.from({ length: 10 }, (_, index) => ({ uri: `box://${index}`, title: index ? `Note ${index}` : '', workspace: 'Box' }));
    const { search } = setup({ notes: [note('0', 'Listed')], recent, open: 'box://1' });
    const items = search(' ');
    expect(items).toHaveLength(8);
    expect(items[0]).toMatchObject({ group: 'Recent notes', title: 'Untitled', detail: 'Box', note: 'box://0', current: undefined });
    expect(items[1]).toMatchObject({ title: 'Note 1', note: 'box://1', current: 'Current note' });
  });

  it('ranks notes by title, then those opened last, then those that changed last', () => {
    const contains = note('contains-recent', 'Planning Alpha Ideas', { updatedAt: 10 });
    const { titles } = setup({
      recent: [contains],
      notes: [
        note('metadata', 'Other', { tags: ['alpha'], updatedAt: 100 }),
        contains,
        note('b', 'B Alpha'),
        note('a', 'A Alpha'),
        note('contains-newer', 'Team Alpha Notes', { updatedAt: 30 }),
        note('prefix', 'Alpha Plan', { updatedAt: 20 }),
        note('exact', 'Alpha', { updatedAt: 1 }),
      ],
    });
    expect(titles('alpha')).toEqual(['Alpha', 'Alpha Plan', 'Planning Alpha Ideas', 'Team Alpha Notes', 'A Alpha', 'B Alpha', 'Other']);
  });

  it('finds a note by its folder, tags and keywords, too, and with typos', () => {
    const { titles } = setup({
      notes: [
        note('a', 'Roadmap', { folder: 'archive', tags: ['product'], keywords: ['Where we go', 'x7k'] }),
        note('b', ''),
      ],
    });
    for (const query of ['roadmp', 'product', 'where we', 'x7k', 'projects / archive']) expect(titles(query)).toEqual(['Roadmap']);
    expect(titles('untitled')).toEqual(['Untitled']);
    // Being in no folder is nothing to search for.
    expect(titles('root')).toEqual([]);
  });

  it('leaves out notes of a Local Vault folder that isn\'t the open one', () => {
    const { titles } = setup({ notes: [note('a', 'Plan'), note('b', 'Plan B', { folder: null })] });
    expect(titles('plan')).toEqual(['Plan']);
  });

  it('shows eight notes at most, and then the folders', () => {
    const notes = Array.from({ length: 10 }, (_, index) => note(String(index), `Archive ${index}`, { folder: 'archive' }));
    const { search, titles } = setup({ notes, folder: 'archive' });
    expect(titles('archive')).toHaveLength(8);
    expect(search('archive').at(-1)).toEqual(expect.objectContaining({
      folder: 'archive', group: 'Folders', title: 'Archive', detail: 'Projects / Archive · 10 notes', current: 'Current folder',
    }));
    expect(search('projects').at(-1)).toMatchObject({ folder: 'archive' });
    expect(titles('archve', 'Folders')).toEqual(['Archive']);
    expect(search('root')).toEqual([expect.objectContaining({ folder: 'root', detail: 'Root', current: undefined })]);
  });

  it('searches what the workspace holds now', () => {
    const { shown, titles } = setup({ notes: [note('a', 'Plan')] });
    expect(titles('plan')).toEqual(['Plan']);
    shown.notes = [...shown.notes, note('b', 'Plan B')];
    expect(titles('plan')).toEqual(['Plan', 'Plan B']);
    shown.recent = [shown.notes[1]];
    expect(titles('pla')).toEqual(['Plan B', 'Plan']);
  });
});
