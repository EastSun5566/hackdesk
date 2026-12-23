import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary } from '@/lib/electron-api';
import type { LocalVaultDocumentMutationResult } from '@/lib/local-vault';

import { createNoteSaver, type NotePlaces, type SaveRequest } from './save-notes';
import { createUnsavedNotes, type SavedText, type UnsavedNoteDetails } from './unsaved-notes';

const noteKey = (note: string) => JSON.stringify(['personal', note]);
const KEY = noteKey('note:personal:1');
const HACKMD: SaveRequest = { key: KEY, target: { kind: 'hackmd', note: { id: '1', teamPath: null } } };
const DRAFT = noteKey('draft:d1');
const BASE = { title: 'Note', baseTitle: 'Note', baseContent: 'Base' };
const revision = { contentHash: 'hash', mtimeMs: 1 };

const inHackmd = (content: string, more: Partial<DocumentSummary> = {}) => ({ id: '1', teamPath: null, title: 'Note', content, ...more }) as DocumentSummary;
const inVault = (content: string, more: object = {}) => ({
  document: { id: 'local-1', title: 'Note', content, revision: { contentHash: 'next', mtimeMs: 2 }, ...more }, snapshot: { vaultId: 'v' },
}) as unknown as LocalVaultDocumentMutationResult;

/** The notes with unsaved text, and the places they are saved to. HackMD has one note, with `latest`. */
function setup(unsaved: { key: string; text: string; details?: UnsavedNoteDetails }[], latest = 'Base') {
  const notes = createUnsavedNotes(() => undefined);
  notes.restore(unsaved.map((note, index) => ({ id: `${index}`, details: BASE, ...note })));
  const places = {
    hackmd: {
      read: vi.fn<NotePlaces['hackmd']['read']>(async () => ({ source: 'remote', data: inHackmd(latest) })),
      readIfChanged: vi.fn<NotePlaces['hackmd']['readIfChanged']>(async () => null),
      write: vi.fn<NotePlaces['hackmd']['write']>(async (_note, { title, content }) => {
        latest = content;
        return inHackmd(content, { title });
      }),
      create: vi.fn<NotePlaces['hackmd']['create']>(async (teamPath, { title, content }) => inHackmd(content, { id: 'made', teamPath, title })),
    },
    vault: {
      write: vi.fn<NotePlaces['vault']['write']>(async ({ content }) => inVault(content)),
      create: vi.fn<NotePlaces['vault']['create']>(async ({ title, content }) => inVault(content, { id: 'made', title })),
    },
  };
  const saved = vi.fn((_id: string | null, _saved: SavedText) => undefined);
  const saver = createNoteSaver({
    notes: { find: notes.find, saved: (id, text) => { notes.saved(id, text); saved(id, text); } },
    places,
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
    expect(places.hackmd.write).toHaveBeenCalledExactlyOnceWith({ id: '1', teamPath: null }, { title: 'Note', content: 'Edited' });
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
    const other = noteKey('note:personal:2');
    const { places, saver } = setup([{ key: KEY, text: 'One' }, { key: other, text: 'Two' }]);
    const never = new Promise<never>(() => undefined);
    places.hackmd.write.mockImplementationOnce(() => never);
    void saver.save(HACKMD);
    await vi.waitFor(() => expect(places.hackmd.write).toHaveBeenCalledOnce());
    await expect(saver.save({ key: other, target: { kind: 'hackmd', note: { id: '2', teamPath: null } } })).resolves.toMatchObject({ status: 'saved' });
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
    expect(places.hackmd.read).toHaveBeenCalledWith({ id: '1', teamPath: null });
  });

  const withEtag: SaveRequest = { key: KEY, target: { kind: 'hackmd', note: { id: '1', teamPath: null }, etag: 'W/"1"' } };

  it.each([
    ['nothing', null, 'saved'],
    ['only its details', inHackmd('Base', { title: 'Theirs' }), 'saved'],
    ['its text', inHackmd('Theirs'), 'changed'],
  ])('asks only for what is new with an ETag: %s', async (_name, latest, status) => {
    const { places, saver } = setup([{ key: KEY, text: 'Edited' }]);
    places.hackmd.readIfChanged.mockResolvedValue(latest);
    expect((await saver.save(withEtag)).status).toBe(status);
    expect(places.hackmd.readIfChanged).toHaveBeenCalledWith({ id: '1', teamPath: null }, 'W/"1"');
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
    await saver.save({ key: DRAFT, target: { kind: 'new-in-hackmd', teamPath: 'team', parentFolderId: 'folder' } });
    expect(places.hackmd.create).toHaveBeenCalledWith('team', { title: expected, content: text, parentFolderId: 'folder' });
  });

  it('becomes the saved note, under its key', async () => {
    const { saver, append, notes, places } = setup([{ key: DRAFT, text: '# Plan', details: { title: 'Untitled' } }]);
    const made = Promise.withResolvers<DocumentSummary>();
    places.hackmd.create.mockReturnValue(made.promise);
    const save = saver.save({ key: DRAFT, target: { kind: 'new-in-hackmd', teamPath: null } });
    await vi.waitFor(() => expect(places.hackmd.create).toHaveBeenCalled());
    append(' more');
    made.resolve(inHackmd('# Plan', { id: 'made', title: 'Plan' }));
    const nextKey = noteKey('note:personal:made');
    expect(await save).toMatchObject({ saved: { key: DRAFT, nextKey, title: 'Untitled', details: { title: 'Plan', baseTitle: 'Plan', baseContent: '# Plan' } } });
    expect(notes.find(nextKey)).toMatchObject({ text: '# Plan more', details: { title: 'Plan', baseContent: '# Plan' } });
  });

  it.each<[string, SaveRequest['target'], string]>([
    ['HackMD', { kind: 'new-in-hackmd', teamPath: null }, 'note:personal:made'],
    ['a Local Vault', { kind: 'new-in-vault', vaultId: 'vault-1', parentPath: null }, 'note:__hackdesk_local_vault__:made'],
  ])('is made once in %s, also when it is saved again before a window knows', async (_name, target, nextNote) => {
    const { saver, append, places } = setup([{ key: DRAFT, text: 'One', details: { title: 'Plan' } }]);
    places.hackmd.read.mockResolvedValue({ source: 'remote', data: inHackmd('One') });
    const [create, write] = target.kind === 'new-in-vault' ? [places.vault.create, places.vault.write] : [places.hackmd.create, places.hackmd.write];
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
    if (target.kind === 'new-in-vault') expect(create).toHaveBeenCalledWith({ title: 'Plan', content: 'One', vaultId: 'vault-1', parentPath: null });
    expect(write).toHaveBeenCalledOnce();
    expect(JSON.stringify(write.mock.calls[0])).toContain('One two');
  });
});

describe('saving a file', () => {
  const VAULT: SaveRequest = { key: KEY, target: { kind: 'vault', noteId: 'local-1' } };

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
