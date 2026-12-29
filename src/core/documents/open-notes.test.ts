import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentSummary } from '@/lib/electron-api';

import type { WorkspaceProvider } from '../plugin-main-api-proposed';
import { createHackmdProvider, type HackmdNotes } from '../../../plugins/hackdesk.hackmd/provider';
import { createVaultProvider } from '../providers/vault-provider';
import { createNoteOpener } from './open-notes';
import type { SaveRequest, SaveResult } from './save-notes';
import { createUnsavedNotes } from './unsaved-notes';

const URI = 'hackmd://note/1';
const FILE = 'vault://v/Plans/A.md';
const inWorkspace = (scope: string, note: string) => JSON.stringify([scope, note]);
const revision = 'hash';

function setup(unsaved: { key: string; text: string }[] = []) {
  const saved = { hackmd: 'Base\r\ntext', file: 'File' };
  const notes = createUnsavedNotes(() => undefined);
  notes.restore(unsaved.map((note, index) => ({ id: `${index}`, details: { title: 'Unsaved' }, ...note })));
  const places = {
    hackmd: { read: vi.fn<HackmdNotes['read']>(async () => ({ source: 'remote', data: { title: 'Note', content: saved.hackmd, etag: 'e1' } as DocumentSummary })) },
    vault: {
      find: vi.fn<WorkspaceProvider['find']>(async (_workspace, path) => (path === 'Plans/A.md' ? 'local-1' : null)),
      read: vi.fn<WorkspaceProvider['read']>(async () => ({ title: 'A', text: saved.file, revision })),
    },
  };
  const save = vi.fn(async (_request: SaveRequest): Promise<SaveResult> => ({ status: 'saved', saved: null }));
  const providers = new Map([
    ['hackmd', createHackmdProvider(places.hackmd as Partial<HackmdNotes> as HackmdNotes)],
    ['vault', createVaultProvider(places.vault as Partial<WorkspaceProvider> as WorkspaceProvider)],
  ]);
  const { save: saveNote, ...opener } = createNoteOpener({ notes, providers, save });
  return { ...opener, saveNote, notes, places, save, saved };
}

describe('opening a note', () => {
  it('gives its unsaved text, or else what is saved', async () => {
    const { open, places } = setup([
      { key: inWorkspace('personal', 'note:["hackmd",null,"1"]'), text: 'First' },
      { key: inWorkspace('team:a', 'note:["hackmd",null,"1"]'), text: 'Second' },
      { key: inWorkspace('personal', 'draft:d1'), text: 'New' },
    ]);
    expect(await open(URI)).toEqual({ title: 'Unsaved', text: 'Second', unsaved: { id: '1', version: 0 } });
    expect(await open('draft://d1')).toMatchObject({ text: 'New' });
    expect(places.hackmd.read).not.toHaveBeenCalled();
    expect(await open('hackmd://team/core/note/1')).toEqual({ title: 'Note', text: 'Base\ntext', unsaved: null });
    expect(places.hackmd.read).toHaveBeenCalledExactlyOnceWith({ provider: 'hackmd', workspace: 'core', id: '1' });
    expect(await open(FILE)).toEqual({ title: 'A', text: 'File', unsaved: null });
  });

  it('gives the unsaved text of a file', async () => {
    const { open } = setup([{ key: inWorkspace('local:v', 'note:["vault",null,"local-1"]'), text: 'Edited' }]);
    expect(await open(FILE)).toMatchObject({ text: 'Edited' });
  });

  it.each(['draft://gone', 'vault://v/Missing.md', 'https://hackmd.io/1', 'gist://1', ''])('says that there is no note at %j', async (uri) => {
    await expect(setup().open(uri)).rejects.toThrow(`There is no note at ${uri}.`);
  });

  it('says why HackMD gives none', async () => {
    const { open, places } = setup();
    places.hackmd.read.mockResolvedValue({ source: 'error', error: 'Not found' });
    await expect(open(URI)).rejects.toThrow('Not found');
  });
});

describe('editing a note', () => {
  let desk: ReturnType<typeof setup>;
  const key = inWorkspace('personal', 'note:["hackmd",null,"1"]');
  const type = (version: number, text: string, length: number) => desk.notes.receive('one', { type: 'edit', id: '0', replicaId: 'r', version, changes: [[0, text], length], origin: 'editor' });

  beforeEach(() => { desk = setup([{ key, text: 'Text' }]); });

  it('joins the unsaved text, over what was typed since', async () => {
    const opened = await desk.open(URI);
    type(0, 'My ', 4);
    const edited = await desk.edit(URI, opened, [{ from: 0, to: 4, insert: 'Plan' }], 'acme.a');
    expect(edited).toMatchObject({ text: 'My Plan', unsaved: { id: '0', version: 2 } });
    expect(await desk.edit(URI, edited, [{ from: 7, insert: '!' }], 'acme.a')).toMatchObject({ text: 'My Plan!' });
    expect(desk.save).not.toHaveBeenCalled();
  });

  it('saves a note without unsaved text at once, on what it is based on', async () => {
    desk = setup();
    const opened = await desk.open(URI);
    expect(await desk.edit(URI, opened, [{ from: 5, to: 9, insert: 'words' }, { from: 0, insert: '# ' }], 'acme.a')).toEqual({ title: 'Note', text: '# Base\nwords', unsaved: null });
    await desk.edit(FILE, await desk.open(FILE), [{ from: 4, insert: '!' }], 'acme.a');
    expect(desk.save.mock.calls).toEqual([[{
      key: inWorkspace('plugins', 'note:["hackmd",null,"1"]'),
      target: { note: { provider: 'hackmd', workspace: null, id: '1' }, revision: 'e1' },
      own: { text: '# Base\nwords', details: { title: 'Note', baseTitle: 'Note', baseContent: 'Base\r\ntext' } },
      byPlugin: true,
    }], [{
      key: inWorkspace('plugins', 'note:["vault",null,"local-1"]'),
      target: { note: { provider: 'vault', workspace: null, id: 'local-1' }, revision },
      own: { text: 'File!', details: { title: 'A', baseTitle: 'A', baseContent: 'File' } },
      byPlugin: true,
    }]]);
  });

  it('writes nothing when nothing changes', async () => {
    desk = setup();
    const opened = await desk.open(URI);
    expect(await desk.edit(URI, opened, [{ from: 0, to: 4, insert: 'Base' }], 'acme.a')).toMatchObject({ text: 'Base\ntext' });
    expect(desk.save).not.toHaveBeenCalled();
  });

  it('fails when the note is another one than was opened', async () => {
    const edits = [{ from: 0, insert: '!' }];
    const changed = 'The note has changed since it was opened. Open it again.';
    // Saved then, and typed in since.
    const opened = { title: 'Note', text: 'Base', unsaved: null };
    await expect(desk.edit(URI, opened, edits, 'acme.a')).rejects.toThrow(changed);
    expect(desk.notes.peek('note:["hackmd",null,"1"]')).toMatchObject({ text: 'Text' });
    // The window has it open but nothing was typed.
    expect(await desk.edit(URI, { ...opened, text: 'Text' }, edits, 'acme.a')).toMatchObject({ text: '!Text' });

    // Changed where it is kept, before the edit or just before it was written.
    desk = setup();
    await expect(desk.edit(URI, opened, edits, 'acme.a')).rejects.toThrow(changed);
    expect(desk.save).not.toHaveBeenCalled();
    desk.save.mockResolvedValue({ status: 'changed', latest: {} as DocumentSummary });
    await expect(desk.edit(URI, await desk.open(URI), edits, 'acme.a')).rejects.toThrow(changed);
  });

  it('goes on once the user saved what it opened', async () => {
    const opened = await desk.open(URI);
    desk.notes.receive('one', { type: 'discard', id: '0', replicaId: 'r', version: 0 });
    desk.saved.hackmd = 'Text';
    expect(await desk.edit(URI, opened, [{ from: 4, insert: '!' }], 'acme.a')).toEqual({ title: 'Note', text: 'Text!', unsaved: null });
    expect(desk.save).toHaveBeenCalledOnce();
  });
});

describe('saving a note', () => {
  const key = inWorkspace('personal', 'note:["hackmd",null,"1"]');

  it('saves its unsaved text where it is kept, and nothing without any', async () => {
    const desk = setup([{ key, text: 'Text' }]);
    desk.save.mockResolvedValue({ status: 'saved', saved: {} as never });
    expect(await desk.saveNote(FILE)).toBe(false);
    expect(desk.save).not.toHaveBeenCalled();
    expect(await desk.saveNote(URI)).toBe(true);
    expect(desk.save).toHaveBeenCalledExactlyOnceWith({ key, target: { note: { provider: 'hackmd', workspace: null, id: '1' } } });
  });

  it('says when it was changed where it is kept', async () => {
    const desk = setup([{ key, text: 'Text' }]);
    desk.save.mockResolvedValue({ status: 'changed', latest: {} as DocumentSummary });
    await expect(desk.saveNote(URI)).rejects.toThrow('nothing was saved');
  });
});
