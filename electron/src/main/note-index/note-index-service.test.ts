import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ListedNote } from '../../../../src/core/providers/note-provider';
import { noteRef, startHackmd } from '../hackmd/hackmd.test-utils';
import { createNoteIndexService } from './note-index-service';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function service(keepHackmdNotes = true, files: Record<string, string> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'hackdesk-note-index-'));
  directories.push(directory);
  const path = join(directory, 'cache', 'notes.sqlite');
  const readNotes = vi.fn(async (_workspace: string, notes: readonly ListedNote[]) => notes.map(({ id, path: file, revision }) => ({ id, text: files[file] ?? '', revision })));
  return { path, index: createNoteIndexService({ path, keepHackmdNotes, readNotes, log: vi.fn() }) };
}

function vaultNote(path: string): ListedNote {
  return { id: path, title: path, path, folder: null, createdAtMillis: null, updatedAtMillis: null, revision: 'h' };
}

const exists = (path: string) => access(path).then(() => true, () => false);

describe('note index service', () => {
  it('writes nothing until the cache is first used', async () => {
    const { path, index } = await service();
    index.setKeepHackmdNotes(true);
    expect(await exists(path)).toBe(false);
    expect(index.search({ query: 'text', scope: { type: 'hackmd', teamPath: null } })).toEqual({ matches: [], indexedCount: 0 });
    expect(await exists(path)).toBe(true);
    await index.close();
  });

  it('stops keeping and searching HackMD notes when turned off', async () => {
    const { index } = await service();
    index.hackmdFallback.write('note:n1', { id: 'n1', title: 'Kept', content: 'kept text', etag: null });
    expect(index.status().hackmdNotes).toBe(1);
    index.setKeepHackmdNotes(false);
    expect(index.status().hackmdNotes).toBe(0);
    index.hackmdFallback.write('note:n2', { id: 'n2', title: 'Skipped', content: 'skipped text', etag: null });
    expect(index.status().hackmdNotes).toBe(0);
    expect(index.search({ query: 'text', scope: { type: 'hackmd', teamPath: null } }).indexedCount).toBe(0);
    await index.close();
  });

  it('keeps nothing that is read for an agent, but updates what the user opened', async () => {
    const { index } = await service();
    const scope = { type: 'hackmd', teamPath: null } as const;
    const answers: Record<string, string> = { n1: 'first', n2: 'secret' };
    const hackmd = startHackmd({
      baseUrl: 'https://api.test/v1',
      fetcher: (async (url: string | URL | Request) => {
        const id = String(url).split('/').at(-1)!;
        return new Response(JSON.stringify({ id, title: id, content: answers[id] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch,
      readToken: async () => 'token',
    });
    hackmd.setDurableFallback(index.hackmdFallback);
    await hackmd.notes.read(noteRef('n1'));
    answers.n1 = 'second';
    await index.withoutKeeping(() => Promise.all([hackmd.notes.read(noteRef('n1')), hackmd.notes.read(noteRef('n2'))]));
    expect(index.getNote(scope, 'n1')).toMatchObject({ content: 'second' });
    expect(index.getNote(scope, 'n2')).toBeNull();
    expect(index.listNotes(scope).map(({ noteId }) => noteId)).toEqual(['n1']);
    expect(index.search({ query: 'secret', scope }).matches).toEqual([]);
    // Then the user opens it.
    await hackmd.notes.read(noteRef('n2'));
    expect(index.getNote(scope, 'n2')).toMatchObject({ content: 'secret' });
    await index.close();
  });

  it('returns one kept note by workspace and counts the notes of each workspace', async () => {
    const { index } = await service(true, { 'a.md': 'vault text', 'b.md': 'more' });
    await index.indexVault({ workspace: 'vault-1', notes: [vaultNote('a.md'), vaultNote('b.md')], folders: [], skippedFiles: [] });
    index.hackmdFallback.write('note:n1', { id: 'n1', title: 'Mine', content: 'mine text', etag: null });
    index.hackmdFallback.write('team:atlas:note:n2', { id: 'n2', title: 'Team', content: 'team text', etag: null });

    expect(index.getNote({ type: 'local', vaultId: 'vault-1' }, 'a.md')).toMatchObject({ title: 'a.md', content: 'vault text' });
    expect(index.getNote({ type: 'local', vaultId: 'vault-2' }, 'a.md')).toBeNull();
    expect(index.getNote({ type: 'hackmd', teamPath: null }, 'n1')).toMatchObject({ title: 'Mine', content: 'mine text' });
    expect(index.getNote({ type: 'hackmd', teamPath: null }, 'n2')).toBeNull();
    expect(index.getNote({ type: 'hackmd', teamPath: 'atlas' }, 'n2')).toMatchObject({ title: 'Team' });
    expect(index.listNotes({ type: 'local', vaultId: 'vault-1' }).map(({ noteId }) => noteId)).toEqual(['a.md', 'b.md']);
    expect(index.listNotes({ type: 'hackmd', teamPath: null })).toEqual([expect.objectContaining({ noteId: 'n1', title: 'Mine' })]);
    expect(index.listNotes({ type: 'hackmd', teamPath: 'other' })).toEqual([]);
    expect(index.indexedWorkspaces()).toEqual({
      local: [{ vaultId: 'vault-1', noteCount: 2 }],
      hackmd: [{ teamPath: 'atlas', noteCount: 1 }, { teamPath: null, noteCount: 1 }],
    });

    index.setKeepHackmdNotes(false);
    expect(index.getNote({ type: 'hackmd', teamPath: null }, 'n1')).toBeNull();
    expect(index.listNotes({ type: 'hackmd', teamPath: null })).toEqual([]);
    expect(index.indexedWorkspaces().hackmd).toEqual([]);
    await index.close();
  });

  it('resolves vault links by path and lists the notes linking back', async () => {
    const { index } = await service(true, { 'notes/a.md': 'See [B](./b.md).', 'notes/b.md': 'B body' });
    await index.indexVault({ workspace: 'vault-1', notes: [vaultNote('notes/a.md'), vaultNote('notes/b.md')], folders: [], skippedFiles: [] });
    const from = { source: 'local', vaultId: 'vault-1', noteId: 'notes/a.md' } as const;

    expect(index.resolveLink({ target: './b.md', kind: 'url', from })).toMatchObject({ kind: 'local', vaultId: 'vault-1', noteId: 'notes/b.md', snippet: 'B body' });
    expect(index.resolveLink({ target: '../../outside.md', kind: 'url', from })).toBeNull();
    expect(index.backlinks({ target: { source: 'local', vaultId: 'vault-1', noteId: 'notes/b.md' } })).toEqual({
      notes: [{ kind: 'local', vaultId: 'vault-1', noteId: 'notes/a.md', title: 'notes/a.md', snippet: null }],
      hackmdIndexed: 0,
    });
    await index.close();
  });

  it("forgets one folder's notes and keeps the others", async () => {
    const { index } = await service(true, { 'a.md': 'apple', 'b.md': 'banana' });
    await index.indexVault({ workspace: 'vault-a', notes: [vaultNote('a.md')], folders: [], skippedFiles: [] });
    await index.indexVault({ workspace: 'vault-b', notes: [vaultNote('b.md')], folders: [], skippedFiles: [] });

    await index.forgetVault('vault-b');

    expect(index.search({ query: 'banana', scope: { type: 'local', vaultId: 'vault-b' }, limit: 10 }).matches).toEqual([]);
    expect(index.search({ query: 'apple', scope: { type: 'local', vaultId: 'vault-a' }, limit: 10 }).matches).toHaveLength(1);
    await index.close();
  });

  it('resolves HackMD embeds from local data only, and only while HackMD notes are kept', async () => {
    const { index } = await service();
    index.hackmdFallback.write('notes', [{ id: 'n2', shortId: 'plan2', permalink: 'plan', userPath: 'me', workspace: null, title: 'Plan' }]);
    index.hackmdFallback.write('note:n1', { id: 'n1', shortId: 's1', title: 'Embedding', content: '{%hackmd @me/plan %}', etag: null });
    const from = { source: 'hackmd', teamPath: null, noteId: 'n1' } as const;

    expect(index.resolveLink({ target: '@me/plan', kind: 'embed', from })).toEqual({ kind: 'hackmd', noteId: 'n2', teamPath: null, title: 'Plan', shortId: 'plan2', snippet: null });
    expect(index.backlinks({ target: { source: 'hackmd', id: 'n2', shortId: 'plan2', permalink: 'plan', userPath: 'me', teamPath: null } })).toEqual({
      notes: [{ kind: 'hackmd', noteId: 'n1', teamPath: null, title: 'Embedding', shortId: 's1', snippet: null }],
      hackmdIndexed: 1,
    });

    index.setKeepHackmdNotes(false);
    expect(index.resolveLink({ target: 'https://hackmd.io/@me/plan', kind: 'url', from })).toBeNull();
    await index.close();
  });
});
