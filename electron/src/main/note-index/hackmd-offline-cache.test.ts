import { describe, expect, it } from 'vitest';

import { createHackmdService } from '../hackmd-service';
import { createHackmdOfflineCache } from './hackmd-offline-cache';
import { openNoteStore } from './note-store';

type Routes = Record<string, unknown>;

/** A HackMD API that answers from `routes` while online and fails like a dropped connection offline. */
function fakeHackmd(routes: Routes) {
  const state = { online: true };
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    if (!state.online) throw new TypeError('fetch failed');
    const path = new URL(String(input)).pathname.replace('/v1', '');
    const method = init?.method ?? 'GET';
    const body = routes[`${method} ${path}`];
    if (body === undefined) return new Response('{"message":"Not found"}', { status: 404 });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"e1"' } });
  }) as typeof fetch;
  return { state, fetcher };
}

const note = (id: string, content: string) => ({ id, title: `Title ${id}`, content, tags: [], lastChangedAt: 1 });

/** A fresh service over the same store, as after restarting the app. */
function restart(store: ReturnType<typeof openNoteStore>, fetcher: typeof fetch) {
  const service = createHackmdService({ baseUrl: 'https://api.test/v1', fetcher, readToken: async () => 'token', readAttempts: 1, timeoutMs: 1000 });
  const cache = createHackmdOfflineCache(store);
  service.setDurableFallback(cache);
  return { service, cache };
}

describe('HackMD offline cache', () => {
  it('reads what earlier versions left on disk, and leaves it the way they read it', async () => {
    const store = openNoteStore(':memory:');
    // HackMD's own name for the workspace, in its answers and on disk.
    const stored = { ...note('t1', ''), shortId: 's1', permalink: 'plan', userPath: null, teamPath: 'atlas' };
    store.putResponse('team:atlas:notes', [stored]);
    store.putResponse('history:20', [stored]);
    store.putNote({ source: 'hackmd', workspace: 'atlas', noteId: 't1', title: 'Title t1', content: 'Old text', revision: null, meta: JSON.stringify(stored) });

    const api = fakeHackmd({
      'GET /teams/atlas/notes': [stored],
      'GET /history': [stored],
      'GET /teams/atlas/notes/t1': { ...stored, content: 'New text' },
    });
    api.state.online = false;
    const offline = restart(store, api.fetcher).service;
    for (const value of [await offline.listTeamNotes('atlas'), await offline.listHistory(20)]) {
      expect(value).toMatchObject({ source: 'error', data: [{ id: 't1', workspace: 'atlas' }] });
      expect((value.data as object[])[0]).not.toHaveProperty('teamPath');
    }
    expect(await offline.getNote('t1', 'atlas')).toMatchObject({ source: 'error', data: { id: 't1', workspace: 'atlas', content: 'Old text' } });

    api.state.online = true;
    const online = restart(store, api.fetcher).service;
    await online.listTeamNotes('atlas');
    await online.listHistory(20);
    await online.getNote('t1', 'atlas');
    const written = [
      (store.getResponse('team:atlas:notes') as object[])[0]!,
      (store.getResponse('history:20') as object[])[0]!,
      JSON.parse(store.getNote('hackmd', 'atlas', 't1')!.meta!) as object,
    ];
    for (const onDisk of written) {
      expect(onDisk).toMatchObject({ id: 't1', teamPath: 'atlas' });
      expect(onDisk).not.toHaveProperty('workspace');
    }
    expect(store.getNote('hackmd', 'atlas', 't1')?.content).toBe('New text');
    expect(store.findHackmdNote({ kind: 'named', owner: 'atlas', slug: 'plan' })).toMatchObject({ noteId: 't1', teamPath: 'atlas' });
  });

  it('serves opened notes and lists after a restart without a connection', async () => {
    const store = openNoteStore(':memory:');
    const api = fakeHackmd({
      'GET /me': { id: 'user-1', name: 'Fixture' },
      'GET /notes': [note('n1', ''), note('n2', '')],
      'GET /notes/n1': note('n1', 'Offline body text'),
    });
    const online = restart(store, api.fetcher).service;
    await online.getCurrentUser();
    await online.listNotes();
    expect(await online.getNote('n1')).toMatchObject({ source: 'remote' });

    api.state.online = false;
    const offline = restart(store, api.fetcher).service;
    expect(await offline.listNotes()).toMatchObject({ source: 'error', data: [{ id: 'n1' }, { id: 'n2' }] });
    expect(await offline.getNote('n1')).toMatchObject({ source: 'error', data: { id: 'n1', content: 'Offline body text', etag: '"e1"' } });
    // Never opened, so never downloaded.
    expect(await offline.getNote('n2')).toMatchObject({ source: 'error' });
    expect((await offline.getNote('n2')).data).toBeUndefined();
    expect(store.search({ query: 'body text', source: 'hackmd', workspace: 'personal' }).matches.map(match => match.noteId)).toEqual(['n1']);
  });

  it('keeps the saved text of a note, and forgets notes HackMD no longer lists', async () => {
    const store = openNoteStore(':memory:');
    const routes: Routes = {
      'GET /notes/n1': note('n1', 'before'),
      'PATCH /notes/n1': note('n1', 'after the save'),
      'GET /teams/team-a/notes/t1': note('t1', 'team text'),
      'GET /teams/team-a/notes': [note('t2', '')],
    };
    const api = fakeHackmd(routes);
    const { service } = restart(store, api.fetcher);
    await service.getNote('n1');
    await service.updateNote('n1', { content: 'after the save' });
    expect(store.getNote('hackmd', 'personal', 'n1')?.content).toBe('after the save');

    await service.getNote('t1', 'team-a');
    expect(store.getNote('hackmd', 'team-a', 't1')).not.toBeNull();
    await service.listTeamNotes('team-a');
    expect(store.getNote('hackmd', 'team-a', 't1')).toBeNull();

    routes['GET /notes'] = [];
    await service.listNotes();
    expect(store.getNote('hackmd', 'personal', 'n1')).toBeNull();
  });

  it('keeps the newest saved text when overlapping saves or a late re-read answer out of order', async () => {
    const store = openNoteStore(':memory:');
    const pending: (() => void)[] = [];
    const fetcher = (async (_input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'PATCH') {
        const { content } = JSON.parse(String(init?.body)) as { content: string };
        const body = { ...note('n1', content), lastChangedAt: content === 'newer' ? 3 : 2 };
        const response = new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
        // The older save's answer arrives last.
        if (content === 'older') return new Promise<Response>(resolve => pending.push(() => resolve(response)));
        return response;
      }
      const stale = { ...note('n1', 'stale re-read'), lastChangedAt: 1 };
      return new Response(JSON.stringify(stale), { headers: { 'Content-Type': 'application/json', ETag: '"e0"' } });
    }) as typeof fetch;
    const { service } = restart(store, fetcher);

    const older = service.updateNote('n1', { content: 'older' });
    await service.updateNote('n1', { content: 'newer' });
    pending.forEach(release => release());
    await older;
    expect(store.getNote('hackmd', 'personal', 'n1')?.content).toBe('newer');

    await service.getNoteIfChanged('n1', null, '"e-old"');
    expect(store.getNote('hackmd', 'personal', 'n1')?.content).toBe('newer');
  });

  it('keeps the newest version when two reads of one note answer out of order', async () => {
    const store = openNoteStore(':memory:');
    const releases: (() => void)[] = [];
    let reads = 0;
    const fetcher = (async () => {
      reads += 1;
      // The first read saw the note before a remote edit and answers last.
      const body = reads === 1 ? { ...note('n1', 'before the edit'), lastChangedAt: 1 } : { ...note('n1', 'after the edit'), lastChangedAt: 2 };
      const response = new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ETag: `"e${reads}"` } });
      return reads === 1 ? new Promise<Response>(resolve => releases.push(() => resolve(response))) : response;
    }) as typeof fetch;
    const { service } = restart(store, fetcher);

    const first = service.getNote('n1');
    await expect(service.getNote('n1')).resolves.toMatchObject({ data: { content: 'after the edit' } });
    releases.forEach(release => release());
    // The caller still gets what HackMD answered; only the cached copy keeps the newer one.
    await expect(first).resolves.toMatchObject({ data: { content: 'before the edit' } });
    expect(store.getNote('hackmd', 'personal', 'n1')?.content).toBe('after the edit');
  });

  it('drops one account\'s notes when another signs in, and everything when turned off', async () => {
    const store = openNoteStore(':memory:');
    const routes: Routes = { 'GET /me': { id: 'user-1' }, 'GET /notes/n1': note('n1', 'private text') };
    const api = fakeHackmd(routes);
    const { service, cache } = restart(store, api.fetcher);
    await service.getCurrentUser();
    await service.getNote('n1');
    routes['GET /me'] = { id: 'user-2' };
    await service.getCurrentUser();
    expect(store.status().hackmdNotes).toBe(0);
    expect(store.getMeta('account_id')).toBe('user-2');

    await service.getNote('n1');
    cache.setEnabled(false);
    expect(store.status().hackmdNotes).toBe(0);
    await service.getNote('n1');
    expect(store.status().hackmdNotes).toBe(0);
  });
});
