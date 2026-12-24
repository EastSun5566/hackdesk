import { describe, expect, it, vi } from 'vitest';

import type { ResourceProvider } from '../plugin-main-api';
import { createPluginProvider, type ResourceProviderMethod } from './plugin-provider';

type Note = { title: string; text: string; revision?: string };
const A = { provider: 'gist', workspace: null, id: 'a' };

/** A plugin with these notes. Each save gives the next revision, unless it has none. */
function setup(own: Partial<ResourceProvider> = {}, notes: Record<string, Note> = { a: { title: 'Plan', text: 'Base', revision: '1' } }) {
  const asked: [ResourceProviderMethod, ...unknown[]][] = [];
  const plugin: ResourceProvider = {
    list: () => ({ notes: Object.entries(notes).map(([id, { title }]) => ({ id, title })) }),
    read: (id) => notes[id] ?? null,
    write: (id, { title, text, revision }) => {
      const now = notes[id].revision;
      if (revision !== now) return null;
      notes[id] = { title, text, ...(now === undefined ? {} : { revision: `${Number(now) + 1}` }) };
      return { revision: notes[id].revision };
    },
    ...own,
  };
  const provider = createPluginProvider('gist', async (method, args) => {
    asked.push([method, ...args]);
    return (plugin[method] as (...given: unknown[]) => unknown)(...args);
  });
  return { provider, notes, asked, methods: () => asked.map(([method]) => method) };
}

describe('the notes of a plugin', () => {
  it('are at the scheme of the plugin, by their id', async () => {
    const { provider } = setup();
    const uri = 'gist://note/a%2Fb';
    expect(await provider.find(uri)).toEqual({ ...A, id: 'a/b' });
    expect(await provider.getUri({ ...A, id: 'a/b' })).toBe(uri);
    expect(await provider.find('other://note/a')).toBeNull();
    expect(await provider.find('hackmd://note/a')).toBeNull();
  });

  it('are listed with their folders, for one question to the plugin', async () => {
    const list = vi.fn(async () => ({
      notes: [
        { id: 'a', title: 'Plan', folder: 'in', updatedAt: 5 }, { id: 'b', title: 'Loose' },
        { id: 'c', title: 'Lost', folder: 'gone' }, { id: 'd', title: 'Round', folder: 'x' },
      ],
      folders: [{ id: 'top', name: 'Top' }, { id: 'in', name: 'In', parent: 'top' }, { id: 'x', name: 'X', parent: 'y' }, { id: 'y', name: 'Y', parent: 'x' }],
    }));
    const { provider } = setup({ list });
    const [notes, folders] = await Promise.all([provider.listNotes(null), provider.listFolders(null)]);
    expect(notes.data!.map(({ id, updatedAtMillis, folderPaths }) => [id, updatedAtMillis, folderPaths.map((folder) => folder.id)])).toEqual([
      ['a', 5, ['top', 'in']], ['b', null, []], ['c', null, []], ['d', null, ['y', 'x']],
    ]);
    expect(notes.data![0]).toMatchObject({ ...A, title: 'Plan', content: null });
    expect(folders.data!.map(({ id, parentId }) => [id, parentId])).toEqual([['top', null], ['in', 'top'], ['x', 'y'], ['y', 'x']]);
    expect(list).toHaveBeenCalledOnce();
    await provider.listNotes(null);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('say why they can\'t be listed or read', async () => {
    const { provider } = setup({ list: () => { throw new Error('Offline'); } });
    expect(await provider.listNotes(null)).toEqual({ source: 'error', error: 'Offline' });
    await expect(provider.read({ ...A, id: 'gone' })).rejects.toThrow('There is no note at gist://note/gone.');
  });

  it.each<[string, Partial<ResourceProvider>, string]>([
    ['list', { list: () => ({ notes: [{ id: '', title: 'A' }] }) }, 'The plugin\'s list returned something wrong: notes.0.id: '],
    ['read', { read: () => ({ title: 'A' }) as never }, 'The plugin\'s read returned something wrong: text: '],
    ['write', { write: () => undefined as never }, 'The plugin\'s write returned something wrong: '],
    ['create', { create: () => ({}) as never }, 'The plugin\'s create returned something wrong: id: '],
  ])('say what is wrong with what %s returns', async (_method, own, problem) => {
    const { provider } = setup(own);
    const done = {
      list: async () => { const { source, ...rest } = await provider.listNotes(null); throw new Error(`${(rest as { error?: string }).error}${source}`); },
      read: () => provider.read(A),
      write: () => provider.write(A, { title: 'Plan', content: 'New', base: { content: 'Base', revision: '1' } }),
      create: () => provider.create({ workspace: null, folder: null }, { title: 'A', content: '' }),
    }[_method as 'list'];
    await expect(done()).rejects.toThrow(problem);
  });
});

describe('saving a note of a plugin', () => {
  const save = (desk: ReturnType<typeof setup>, content: string, base: object, title = 'Plan') => (
    desk.provider.write(A, { title, content, base: { title: 'Plan', content: 'Base', ...base } })
  );

  it('asks the plugin once when it is at the revision the text is based on', async () => {
    const desk = setup();
    expect(await desk.provider.read(A)).toEqual({ title: 'Plan', content: 'Base', revision: '1' });
    expect(await save(desk, 'New', { revision: '1' }, 'Renamed')).toMatchObject({
      note: A, uri: 'gist://note/a', title: 'Renamed', saved: { kind: 'plugin', document: { ...A, title: 'Renamed', content: 'New', etag: '2' } },
    });
    expect(desk.asked).toEqual([['read', 'a'], ['write', 'a', { title: 'Renamed', text: 'New', revision: '1' }]]);
  });

  it('gives the note as it is now when someone changed it', async () => {
    const desk = setup();
    desk.notes.a = { title: 'Plan', text: 'Theirs', revision: '2' };
    expect(await save(desk, 'Mine', { revision: '1' })).toMatchObject({ changed: { ...A, content: 'Theirs', etag: '2' } });
    expect(desk.notes.a.text).toBe('Theirs');
  });

  it('is done when an earlier save arrived although its answer never came', async () => {
    const desk = setup();
    desk.notes.a = { title: 'Plan', text: 'Mine', revision: '2' };
    expect(await save(desk, 'Mine', { revision: '1' })).toMatchObject({ note: A, saved: { document: { content: 'Mine', etag: '2' } } });
    expect(desk.methods()).toEqual(['write', 'read']);
  });

  it('saves when the revision changed but the text did not', async () => {
    const desk = setup();
    desk.notes.a.revision = '7';
    expect(await save(desk, 'Mine', { revision: '1' })).toMatchObject({ saved: { document: { content: 'Mine', etag: '8' } } });
  });

  it('keeps a title given elsewhere, unless the save has a new one too', async () => {
    const desk = setup();
    desk.notes.a = { title: 'Renamed', text: 'Base', revision: '2' };
    expect(await save(desk, 'Mine', { revision: '1' })).toMatchObject({ title: 'Renamed', saved: { document: { title: 'Renamed', content: 'Mine', etag: '3' } } });
    expect(desk.notes.a).toEqual({ title: 'Renamed', text: 'Mine', revision: '3' });
    await desk.provider.write(A, { title: 'My name', content: 'Mine', base: { title: 'Plan', content: 'Mine', revision: '2' } });
    expect(desk.notes.a.title).toBe('My name');

    // A plugin without revisions.
    const plain = setup({}, { a: { title: 'Renamed', text: 'Base' } });
    await save(plain, 'Mine', {});
    expect(plain.notes.a).toEqual({ title: 'Renamed', text: 'Mine' });
  });

  it('never puts back an older text when a rename and a save meet', async () => {
    for (const revision of ['1', undefined]) {
      const desk = setup({}, { a: { title: 'Plan', text: 'Base', revision } });
      const base = await desk.provider.read(A);
      await save(desk, 'Saved meanwhile', { revision });
      expect(await desk.provider.write(A, { title: 'Renamed', content: base.content, base })).toMatchObject({ changed: { content: 'Saved meanwhile' } });
      expect(desk.notes.a).toMatchObject({ title: 'Plan', text: 'Saved meanwhile' });
    }
  });

  it('never saves over a change made as it tried again', async () => {
    const desk = setup({ write: () => null });
    expect(await save(desk, 'Mine', { revision: '1' })).toMatchObject({ changed: { content: 'Base' } });
    expect(desk.methods()).toEqual(['write', 'read', 'write']);
  });

  it('compares the text for a plugin without revisions', async () => {
    const desk = setup({}, { a: { title: 'Plan', text: 'Base' } });
    expect(await save(desk, 'Mine', {})).toMatchObject({ saved: { document: { content: 'Mine', etag: null } } });
    expect(desk.asked.at(-1)).toEqual(['write', 'a', { title: 'Plan', text: 'Mine' }]);
    desk.notes.a.text = 'Theirs';
    expect(await save(desk, 'Mine too', { content: 'Mine' })).toMatchObject({ changed: { content: 'Theirs' } });
    expect(desk.notes.a.text).toBe('Theirs');
  });
});

describe('changing the notes and folders of a plugin', () => {
  it('asks for what the plugin can do, in its words', async () => {
    const own = {
      create: vi.fn(() => ({ id: 'new', revision: '1' })), delete: vi.fn(), moveNote: vi.fn(),
      createFolder: vi.fn(() => ({ id: 'f' })), updateFolder: vi.fn<() => { id: string } | void>(), moveFolder: vi.fn(), deleteFolder: vi.fn(),
    };
    const { provider } = setup({ ...own, list: () => ({ notes: [{ id: 'a', title: 'Plan', folder: 'f', updatedAt: 9 }], folders: [{ id: 'f', name: 'F' }] }) });
    expect(await provider.create({ workspace: null, folder: 'f' }, { title: 'New', content: 'Text' })).toMatchObject({ uri: 'gist://note/new', saved: { document: { etag: '1' } } });
    expect(own.create).toHaveBeenCalledExactlyOnceWith({ title: 'New', text: 'Text', folder: 'f' });
    expect(await provider.moveNote(A, 'f')).toMatchObject({ document: { content: 'Base', updatedAtMillis: 9, folderPaths: [{ id: 'f' }] } });
    expect(own.moveNote).toHaveBeenCalledExactlyOnceWith('a', 'f');
    await provider.deleteNote(A);
    expect(own.delete).toHaveBeenCalledExactlyOnceWith('a');
    expect(await provider.createFolder(null, { name: 'F', parent: null, color: 'red' })).toEqual({ id: 'f' });
    expect(own.createFolder).toHaveBeenCalledExactlyOnceWith({ name: 'F', parent: null });
    expect(await provider.updateFolder(null, 'f', { name: 'G' })).toEqual({ id: 'f' });
    own.updateFolder.mockReturnValue({ id: 'g' });
    expect(await provider.updateFolder(null, 'f', { name: 'G' })).toEqual({ id: 'g' });
    expect(own.updateFolder).toHaveBeenLastCalledWith('f', { name: 'G' });
    await provider.moveFolder(null, 'f', { from: null, to: null, siblings: ['f'] });
    expect(own.moveFolder).not.toHaveBeenCalled();
    await provider.moveFolder(null, 'f', { from: null, to: 'g' });
    expect(own.moveFolder).toHaveBeenCalledExactlyOnceWith('f', 'g');
    await provider.deleteFolder(null, 'f');
    expect(own.deleteFolder).toHaveBeenCalledExactlyOnceWith('f');
  });

  it('asks again for a list that is from before a change', async () => {
    const waiting: ((answer: { notes: { id: string; title: string }[] }) => void)[] = [];
    const { provider } = setup({ list: () => new Promise((resolve) => { waiting.push(resolve); }), delete: () => undefined });
    const before = provider.listNotes(null);
    await provider.deleteNote(A);
    const after = provider.listNotes(null);
    expect(waiting).toHaveLength(2);
    waiting[0]({ notes: [{ id: 'a', title: 'Plan' }] });
    await before;
    // The first answer doesn't end the second question.
    const same = provider.listFolders(null);
    expect(waiting).toHaveLength(2);
    waiting[1]({ notes: [] });
    expect((await after).data).toEqual([]);
    await same;
  });
});
