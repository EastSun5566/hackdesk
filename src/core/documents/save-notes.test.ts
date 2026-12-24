import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary } from '@/lib/electron-api';
import type { LocalVaultDocumentMutationResult } from '@/lib/local-vault';

import { createHackmdProvider, type HackmdNotes } from '../providers/hackmd-provider';
import type { NoteProvider } from '../providers/note-provider';
import { createPluginProvider } from '../providers/plugin-provider';
import { createVaultProvider, type VaultNotes } from '../providers/vault-provider';
import { createNoteSaver, type SaveEvents, type SaveRequest } from './save-notes';
import { createUnsavedNotes, type SavedText, type UnsavedNoteDetails } from './unsaved-notes';

const noteKey = (note: string) => JSON.stringify(['personal', note]);
const KEY = noteKey('note:["hackmd",null,"1"]');
const HACKMD: SaveRequest = { key: KEY, target: { note: { provider: 'hackmd', workspace: null, id: '1' } } };
const DRAFT = noteKey('draft:d1');
const BASE = { title: 'Note', baseTitle: 'Note', baseContent: 'Base' };
const revision = { contentHash: 'hash', mtimeMs: 1 };

const inHackmd = (content: string, more: Partial<DocumentSummary> = {}) => ({ id: '1', provider: 'hackmd', workspace: null, title: 'Note', content, ...more }) as DocumentSummary;
const inVault = (content: string, more: object = {}) => ({
  document: { id: 'local-1', title: 'Note', content, relativePath: 'Note.md', revision: { contentHash: 'next', mtimeMs: 2 }, ...more }, snapshot: { vaultId: 'v' },
}) as unknown as LocalVaultDocumentMutationResult;

/** The notes with unsaved text, and the places they are saved to. HackMD has one note, with `latest`. */
function setup(unsaved: { key: string; text: string; details?: UnsavedNoteDetails }[], latest = 'Base', events?: SaveEvents) {
  const notes = createUnsavedNotes(() => undefined);
  notes.restore(unsaved.map((note, index) => ({ id: `${index}`, details: BASE, ...note })));
  const places = {
    hackmd: {
      read: vi.fn<HackmdNotes['read']>(async () => ({ source: 'remote', data: inHackmd(latest) })),
      readIfChanged: vi.fn<HackmdNotes['readIfChanged']>(async () => null),
      write: vi.fn<HackmdNotes['write']>(async (_note, { title, content }) => {
        latest = content;
        return inHackmd(content, { title });
      }),
      create: vi.fn<HackmdNotes['create']>(async (teamPath, { title, content }) => inHackmd(content, { id: 'made', workspace: teamPath, title })),
    },
    vault: {
      locate: vi.fn<VaultNotes['locate']>(async (noteId) => (noteId === 'local-1' ? { vaultId: 'v', relativePath: 'Plans/A b.md' } : null)),
      write: vi.fn<VaultNotes['write']>(async ({ content }) => inVault(content)),
      create: vi.fn<VaultNotes['create']>(async ({ title, content }) => inVault(content, { id: 'made', title })),
    },
  };
  const saved = vi.fn((_id: string | null, _saved: SavedText) => undefined);
  const saver = createNoteSaver({
    notes: { find: notes.find, look: notes.look, saved: (id, text) => { notes.saved(id, text); saved(id, text); } },
    providers: new Map([
      ['hackmd', createHackmdProvider(places.hackmd as Partial<HackmdNotes> as HackmdNotes)],
      ['vault', createVaultProvider(places.vault as Partial<VaultNotes> as VaultNotes)],
    ]),
    events,
  });
  let version = 0;
  return {
    notes, places, saved, saver,
    append(text: string, id = '0') {
      const length = notes.read(id)!.text.length;
      notes.receive('one', { type: 'edit', id, replicaId: 'r', version: version++, changes: [length, [0, text]], origin: 'editor' });
    },
    written: () => places.hackmd.write.mock.calls.map(([, { content }]) => content),
  };
}

describe('saving a note', () => {
  it('writes its text and tells what was written', async () => {
    const { places, notes, saved, saver } = setup([{ key: KEY, text: 'Edited' }]);
    const result = await saver.save(HACKMD);
    expect(places.hackmd.write).toHaveBeenCalledExactlyOnceWith({ provider: 'hackmd', workspace: null, id: '1' }, { title: 'Note', content: 'Edited' });
    expect(result).toEqual({ status: 'saved', saved: {
      key: KEY, nextKey: KEY, title: 'Note', text: 'Edited',
      details: { title: 'Note', baseTitle: 'Note', baseContent: 'Edited' },
      note: { kind: 'hackmd', document: inHackmd('Edited') },
    } });
    expect(saved).toHaveBeenCalledExactlyOnceWith('0', (result as { saved: SavedText }).saved);
    expect(notes.find(KEY)).toBeNull();
  });

  it('saves one note at a time, each time with the text it has by then', async () => {
    const { places, append, written, saver, notes } = setup([{ key: KEY, text: 'One' }]);
    const first = Promise.withResolvers<void>();
    places.hackmd.write.mockImplementationOnce(async (_note, { content }) => { await first.promise; return inHackmd(content); });
    places.hackmd.read.mockResolvedValueOnce({ source: 'remote', data: inHackmd('Base') }).mockResolvedValue({ source: 'remote', data: inHackmd('One') });
    const saves = [saver.save(HACKMD)];
    await vi.waitFor(() => expect(written()).toEqual(['One']));
    append(' two');
    saves.push(saver.save(HACKMD));
    append(' three');
    await new Promise((resolve) => { setTimeout(resolve); });
    expect(places.hackmd.read).toHaveBeenCalledOnce();
    first.resolve();
    expect((await Promise.all(saves)).map(({ status }) => status)).toEqual(['saved', 'saved']);
    expect(written()).toEqual(['One', 'One two three']);
    expect(notes.find(KEY)).toBeNull();
  });

  it('has nothing to write when an earlier save wrote it all', async () => {
    const { written, saver } = setup([{ key: KEY, text: 'Edited' }]);
    const [, second] = await Promise.all([saver.save(HACKMD), saver.save(HACKMD)]);
    expect(second).toEqual({ status: 'saved', saved: null });
    expect(written()).toEqual(['Edited']);
  });

  it('goes on after a save that failed', async () => {
    const { places, written, saver } = setup([{ key: KEY, text: 'Edited' }]);
    places.hackmd.write.mockRejectedValueOnce(new Error('Offline'));
    const [first, second] = await Promise.allSettled([saver.save(HACKMD), saver.save(HACKMD)]);
    expect([first.status, second.status]).toEqual(['rejected', 'fulfilled']);
    expect(written()).toEqual(['Edited', 'Edited']);
  });

  it('does not keep another note waiting', async () => {
    const other = noteKey('note:["hackmd",null,"2"]');
    const { places, saver } = setup([{ key: KEY, text: 'One' }, { key: other, text: 'Two' }]);
    const never = new Promise<never>(() => undefined);
    places.hackmd.write.mockImplementationOnce(() => never);
    void saver.save(HACKMD);
    await vi.waitFor(() => expect(places.hackmd.write).toHaveBeenCalledOnce());
    await expect(saver.save({ key: other, target: { note: { provider: 'hackmd', workspace: null, id: '2' } } })).resolves.toMatchObject({ status: 'saved' });
  });

  it('saves the text of a window that does not share it', async () => {
    const { written, saver, saved } = setup([{ key: KEY, text: 'Shared' }]);
    await saver.save({ ...HACKMD, own: { text: 'Its own', details: BASE } });
    expect(written()).toEqual(['Its own']);
    expect(saved).toHaveBeenCalledExactlyOnceWith(null, expect.objectContaining({ text: 'Its own' }));
  });

  it('waits for the saves that run', async () => {
    const { saver, places } = setup([{ key: KEY, text: 'Edited' }]);
    expect(saver.finish()).toBeNull();
    places.hackmd.write.mockRejectedValueOnce(new Error('Offline'));
    saver.save(HACKMD).catch(() => undefined);
    await expect(saver.finish()).resolves.toBeDefined();
    expect(saver.finish()).toBeNull();
  });
});

describe('a note on HackMD that changed', () => {
  it.each([
    ['is not written over', 'Theirs', 'changed'],
    ['counts as saved when it has this very text', 'Edited', 'saved'],
    ['is written when it has the text this one started from', 'Base', 'saved'],
  ])('%s', async (_name, latest, status) => {
    const { places, saver, written } = setup([{ key: KEY, text: 'Edited' }], latest);
    const result = await saver.save(HACKMD);
    expect(result.status).toBe(status);
    expect(written()).toEqual(status === 'saved' ? ['Edited'] : []);
    if (result.status === 'changed') expect(result.latest.content).toBe(latest);
    expect(places.hackmd.read).toHaveBeenCalledWith({ provider: 'hackmd', workspace: null, id: '1' });
  });

  const withEtag: SaveRequest = { key: KEY, target: { note: { provider: 'hackmd', workspace: null, id: '1' }, revision: 'W/"1"' } };

  it.each([
    ['nothing', null, 'saved'],
    ['only its details', inHackmd('Base', { title: 'Theirs' }), 'saved'],
    ['its text', inHackmd('Theirs'), 'changed'],
  ])('asks only for what is new with an ETag: %s', async (_name, latest, status) => {
    const { places, saver } = setup([{ key: KEY, text: 'Edited' }]);
    places.hackmd.readIfChanged.mockResolvedValue(latest);
    expect((await saver.save(withEtag)).status).toBe(status);
    expect(places.hackmd.readIfChanged).toHaveBeenCalledWith({ provider: 'hackmd', workspace: null, id: '1' }, 'W/"1"');
    expect(places.hackmd.read).not.toHaveBeenCalled();
  });

  it.each<[string, SaveRequest, (places: ReturnType<typeof setup>['places']) => void, string]>([
    ['the read with an ETag fails', withEtag, ({ hackmd }) => hackmd.readIfChanged.mockRejectedValue(new Error('Offline.')), ' Offline.'],
    ['the read fails', HACKMD, ({ hackmd }) => hackmd.read.mockResolvedValue({ source: 'error', error: 'Offline.' }), ' Offline.'],
    ['only an old copy is there', HACKMD, ({ hackmd }) => hackmd.read.mockResolvedValue({ source: 'cached', data: inHackmd('Base') }), ''],
  ])('writes nothing when %s', async (_name, request, fail, reason) => {
    const { places, saver, written } = setup([{ key: KEY, text: 'Edited' }]);
    fail(places);
    await expect(saver.save(request)).rejects.toThrow(`Could not check HackMD for newer changes, so your draft was not saved.${reason}`);
    expect(written()).toEqual([]);
  });
});

describe('saving a new note', () => {
  it.each([
    ['  Sprint Plan ', '# Ignored', 'Sprint Plan'],
    ['Untitled', '# First line\nText', 'First line'],
    ['', '  first line  \nsecond', 'first line'],
    ['', '', 'Untitled'],
  ])('is named %j with %j: %s', async (title, text, expected) => {
    const { places, saver } = setup([{ key: DRAFT, text, details: { title } }]);
    await saver.save({ key: DRAFT, target: { provider: 'hackmd', workspace: 'team', folder: 'folder' } });
    expect(places.hackmd.create).toHaveBeenCalledWith('team', { title: expected, content: text, parentFolderId: 'folder' });
  });

  it('becomes the saved note, under its key', async () => {
    const { saver, append, notes, places } = setup([{ key: DRAFT, text: '# Plan', details: { title: 'Untitled' } }]);
    const made = Promise.withResolvers<DocumentSummary>();
    places.hackmd.create.mockReturnValue(made.promise);
    const save = saver.save({ key: DRAFT, target: { provider: 'hackmd', workspace: null, folder: null } });
    await vi.waitFor(() => expect(places.hackmd.create).toHaveBeenCalled());
    append(' more');
    made.resolve(inHackmd('# Plan', { id: 'made', title: 'Plan' }));
    const nextKey = noteKey('note:["hackmd",null,"made"]');
    expect(await save).toMatchObject({ saved: { key: DRAFT, nextKey, title: 'Untitled', details: { title: 'Plan', baseTitle: 'Plan', baseContent: '# Plan' } } });
    expect(notes.find(nextKey)).toMatchObject({ text: '# Plan more', details: { title: 'Plan', baseContent: '# Plan' } });
  });

  it.each<[string, SaveRequest['target'], string]>([
    ['HackMD', { provider: 'hackmd', workspace: null, folder: null }, 'note:["hackmd",null,"made"]'],
    ['a Local Vault', { provider: 'vault', workspace: 'vault-1', folder: 'local-folder:Plans' }, 'note:["vault",null,"made"]'],
  ])('is made once in %s, also when it is saved again before a window knows', async (_name, target, nextNote) => {
    const { saver, append, places } = setup([{ key: DRAFT, text: 'One', details: { title: 'Plan' } }]);
    places.hackmd.read.mockResolvedValue({ source: 'remote', data: inHackmd('One') });
    const [create, write] = 'folder' in target && target.provider === 'vault' ? [places.vault.create, places.vault.write] : [places.hackmd.create, places.hackmd.write];
    const made = Promise.withResolvers<void>();
    places.hackmd.create.mockImplementationOnce(async () => { await made.promise; return inHackmd('One', { id: 'made', title: 'Plan' }); });
    places.vault.create.mockImplementationOnce(async () => { await made.promise; return inVault('One', { id: 'made', title: 'Plan' }); });
    const first = saver.save({ key: DRAFT, target });
    const second = saver.save({ key: DRAFT, target });
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    append(' two');
    made.resolve();
    await first;
    expect(await second).toMatchObject({ saved: { key: noteKey(nextNote), text: 'One two' } });
    expect(await saver.save({ key: DRAFT, target })).toEqual({ status: 'saved', saved: null });
    expect(create).toHaveBeenCalledOnce();
    if ('folder' in target && target.provider === 'vault') expect(create).toHaveBeenCalledWith({ title: 'Plan', content: 'One', vaultId: 'vault-1', parentPath: 'Plans' });
    expect(write).toHaveBeenCalledOnce();
    expect(JSON.stringify(write.mock.calls[0])).toContain('One two');
  });
});

describe('saving a file', () => {
  const VAULT: SaveRequest = { key: KEY, target: { note: { provider: 'vault', workspace: null, id: 'local-1' } } };

  it.each([
    ['its text alone', 'Note', {}],
    ['its new name too', 'Renamed', { title: 'Renamed' }],
  ])('writes %s', async (_name, title, renamed) => {
    const { places, saver } = setup([{ key: KEY, text: 'Edited', details: { ...BASE, title, baseRevision: revision } }]);
    const result = await saver.save(VAULT);
    expect(places.vault.write).toHaveBeenCalledWith({ noteId: 'local-1', ...renamed, content: 'Edited', expectedRevision: revision });
    expect(result).toMatchObject({ saved: { details: { baseRevision: { contentHash: 'next' } }, note: { kind: 'vault', snapshot: { vaultId: 'v' } } } });
  });

  it('keeps its line endings when only its name changes', async () => {
    const { places, saver } = setup([{ key: KEY, text: 'One\nTwo', details: { title: 'Renamed', baseTitle: 'Note', baseContent: 'One\r\nTwo', baseRevision: revision } }]);
    await saver.save(VAULT);
    expect(places.vault.write).toHaveBeenCalledWith(expect.objectContaining({ content: 'One\r\nTwo' }));
  });

  it('writes nothing without the revision the text started from', async () => {
    const { places, saver } = setup([{ key: KEY, text: 'Edited' }]);
    await expect(saver.save(VAULT)).rejects.toThrow('File changed on disk');
    expect(places.vault.write).not.toHaveBeenCalled();
  });

  it('goes by the revision of the text when the request has an older one', async () => {
    const { places, saver } = setup([{ key: KEY, text: 'Edited', details: { ...BASE, baseRevision: revision } }]);
    await saver.save({ ...VAULT, target: { ...VAULT.target, revision: { contentHash: 'older', mtimeMs: 0 } } });
    expect(places.vault.write).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: revision }));
  });

  it('never puts the shared text over what a window on its own saved', async () => {
    const own = { text: 'Own', details: BASE };
    const { notes, saver, written } = setup([{ key: KEY, text: 'Shared' }]);
    await saver.save({ ...HACKMD, own });
    expect(await saver.save(HACKMD)).toMatchObject({ status: 'changed', latest: { content: 'Own' } });
    expect(written()).toEqual(['Own']);
    expect(notes.find(KEY)).toMatchObject({ text: 'Shared', details: { baseContent: 'Base' } });

    const same = setup([{ key: KEY, text: 'Own' }]);
    await same.saver.save({ ...HACKMD, own });
    expect(same.notes.find(KEY)).toBeNull();
  });
});

describe('what plugins do with a save', () => {
  const createEvents = () => ({ willSave: vi.fn<SaveEvents['willSave']>(async () => undefined), didSave: vi.fn<SaveEvents['didSave']>() });

  it('saves what they change, with what is typed while they work', async () => {
    const events = createEvents();
    const { notes, saver, written } = setup([{ key: KEY, text: 'date: old\nText' }], 'Base', events);
    events.willSave.mockImplementation(async (_request, look) => {
      const note = look()!;
      expect(note).toMatchObject({ title: 'Note', text: 'date: old\nText' });
      notes.receive('one', { type: 'edit', id: '0', replicaId: 'r', version: 0, changes: [[0, 'typed', ''], note.text.length], origin: 'editor' });
      note.edit([{ from: 6, to: 9, insert: 'new' }, { from: 10, insert: '- ' }], 'acme.date');
      expect(look()!.text).toBe('typed\ndate: new\n- Text');
    });
    const result = await saver.save(HACKMD);
    expect(written()).toEqual(['typed\ndate: new\n- Text']);
    expect(result.status).toBe('saved');
    expect(events.willSave).toHaveBeenCalledOnce();
    expect(events.didSave).toHaveBeenCalledExactlyOnceWith({ uri: 'hackmd://note/1', title: 'Note', text: 'typed\ndate: new\n- Text' });
    expect(notes.find(KEY)).toBeNull();
  });

  it('says where the note is, as the rest of the API does', async () => {
    const events = createEvents();
    const details = { ...BASE, baseRevision: revision };
    const { places, saver } = setup([{ key: KEY, text: 'one', details }, { key: DRAFT, text: 'new', details: { title: 'Plan' } }], 'Base', events);
    const before: (string | null)[] = [];
    events.willSave.mockImplementation(async (getUri) => { before.push(await getUri()); });
    const save = (key: string, target: SaveRequest['target']) => saver.save({ key, target }).catch(() => undefined);
    places.hackmd.write.mockRejectedValueOnce(new Error('Offline'));
    await save(KEY, { note: { provider: 'hackmd', workspace: 'core', id: '1' } });
    places.vault.write.mockRejectedValueOnce(new Error('Gone'));
    await save(KEY, { note: { provider: 'vault', workspace: null, id: 'gone' } });
    await save(KEY, { note: { provider: 'vault', workspace: null, id: 'local-1' } });
    await save(DRAFT, { provider: 'hackmd', workspace: 'core', folder: null });
    expect(before).toEqual(['hackmd://team/core/note/1', null, 'vault://v/Plans/A%20b.md', 'draft://d1']);
    // A file may have a new name by then, and a new note a place.
    expect(events.didSave.mock.calls.map(([{ uri }]) => uri)).toEqual(['vault://v/Note.md', 'hackmd://team/core/note/made']);
  });

  it('asks them when its turn comes, and not without anything to save', async () => {
    const events = createEvents();
    const { append, saver, written } = setup([{ key: KEY, text: 'one' }], 'Base', events);
    const seen: string[] = [];
    events.willSave.mockImplementation(async (_request, look) => { seen.push(look()!.text); });
    const first = saver.save(HACKMD);
    const second = saver.save(HACKMD);
    append(' two');
    await Promise.all([first, second, saver.save(HACKMD)]);
    expect(seen).toEqual(written());
    expect(written()).toEqual(['one two']);
    expect(events.didSave).toHaveBeenCalledOnce();
  });

  it('writes nothing when the text is discarded meanwhile, and a late change has no effect', async () => {
    const events = createEvents();
    const { notes, places, saver } = setup([{ key: KEY, text: 'one' }], 'Base', events);
    events.willSave.mockImplementation(async (_request, look) => {
      const note = look()!;
      notes.receive('one', { type: 'discard', id: '0', replicaId: 'r', version: 0 });
      expect(look()).toBeNull();
      note.edit([{ from: 0, insert: 'late' }], 'acme.date');
    });
    expect(await saver.save(HACKMD)).toEqual({ status: 'saved', saved: null });
    expect(places.hackmd.write).not.toHaveBeenCalled();
    expect(events.didSave).not.toHaveBeenCalled();
  });

  it('leaves the text of a window on its own alone, and tells them once it is saved', async () => {
    const events = createEvents();
    const { saver, written } = setup([{ key: KEY, text: 'shared' }], 'Base', events);
    await saver.save({ ...HACKMD, own: { text: 'own', details: BASE } });
    expect(events.willSave).not.toHaveBeenCalled();
    expect(written()).toEqual(['own']);
    expect(events.didSave).toHaveBeenCalledOnce();
  });

  it('tells them nothing of a save that fails', async () => {
    const events = createEvents();
    const { places, saver } = setup([{ key: KEY, text: 'one' }], 'Base', events);
    places.hackmd.write.mockRejectedValue(new Error('Offline'));
    await expect(saver.save(HACKMD)).rejects.toThrow('Offline');
    expect(events.didSave).not.toHaveBeenCalled();
  });

  it('tells them nothing of what a plugin saves itself', async () => {
    const events = createEvents();
    const { saver, written } = setup([], 'Base', events);
    await saver.save({ ...HACKMD, own: { text: 'own', details: BASE }, byPlugin: true });
    expect(written()).toEqual(['own']);
    expect(events.willSave).not.toHaveBeenCalled();
    expect(events.didSave).not.toHaveBeenCalled();
  });
});

it('saves a note once at a time, also from two workspaces', async () => {
  const { places, saver } = setup([]);
  const answers: (() => void)[] = [];
  places.hackmd.write.mockImplementation((_note, { title, content }) => new Promise((resolve) => { answers.push(() => resolve(inHackmd(content, { title }))); }));
  const first = saver.save({ ...HACKMD, own: { text: 'one', details: BASE } });
  const second = saver.save({ ...HACKMD, key: JSON.stringify(['plugins', 'note:["hackmd",null,"1"]']), own: { text: 'two', details: BASE } });
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  expect(answers).toHaveLength(1);
  answers[0]();
  await first;
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]();
  await second;
});

it('saves to any provider, and to none that is not there', async () => {
  const note = { provider: 'gist', workspace: 'gists', id: 'g1' };
  const written = { note, uri: 'gist://g1', title: 'Plan', saved: { kind: 'hackmd' as const, document: inHackmd('One') } };
  const gists = { write: vi.fn<NoteProvider['write']>(async () => written), create: vi.fn<NoteProvider['create']>(async () => written) };
  const notes = createUnsavedNotes(() => undefined);
  const saver = createNoteSaver({ notes, providers: new Map([['gist', gists as unknown as NoteProvider]]) });
  const own = { text: 'One', details: { title: 'Plan' } };
  await saver.save({ key: DRAFT, target: { provider: 'gist', workspace: 'mine', folder: null }, own });
  expect(gists.create).toHaveBeenCalledExactlyOnceWith({ provider: 'gist', workspace: 'mine', folder: null }, { title: 'Plan', content: 'One' });
  const edited = { text: 'Two', details: BASE };
  await saver.save({ key: KEY, target: { note, revision: '7' }, own: edited });
  expect(gists.write).toHaveBeenCalledExactlyOnceWith(note, { title: 'Note', content: 'Two', base: { title: 'Note', content: 'Base', revision: '7' } });
  await expect(saver.save({ key: KEY, target: { note: { ...note, provider: 'other' } }, own: edited })).rejects.toThrow('No plugin that is on has notes at other://.');
});

describe('saving a note of a plugin that was renamed since', () => {
  it('goes on from its new title when more was typed while saving', async () => {
    const key = noteKey('note:["box",null,"1"]');
    const notes = createUnsavedNotes(() => undefined);
    notes.restore([{ id: '0', key, text: 'Mine', details: BASE }]);
    let note = { title: 'Renamed', text: 'Base', revision: '2' };
    const box = createPluginProvider('box', async (method, args) => {
      if (method === 'read') return note;
      const { title, text, revision } = args[1] as typeof note;
      if (revision !== note.revision) return null;
      note = { title, text, revision: `${Number(revision) + 1}` };
      if (text === 'Mine') notes.receive('one', { type: 'edit', id: '0', replicaId: 'r', version: 0, changes: [4, [0, ' too']], origin: 'editor' });
      return { revision: note.revision };
    });
    const saver = createNoteSaver({ notes, providers: new Map([['box', box]]) });
    const request: SaveRequest = { key, target: { note: { provider: 'box', workspace: null, id: '1' } } };
    await saver.save(request);
    expect(notes.find(key)).toMatchObject({ text: 'Mine too', details: { title: 'Renamed', baseTitle: 'Renamed' } });
    await saver.save(request);
    expect(note).toEqual({ title: 'Renamed', text: 'Mine too', revision: '4' });
  });
});
