import { describe, expect, it, vi } from 'vitest';

import { createHackmdProvider } from '../../../../src/core/providers/hackmd-provider';
import { callProvider, type ProviderCall } from '../../../../src/core/providers/note-provider';
import {
  HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE,
  HACKMD_NOTE_NOT_FOUND_MESSAGE,
  HACKMD_NOTE_VERSION_NOT_NAMED_MESSAGE,
  HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE,
  HACKMD_TEAM_TRASH_FORBIDDEN_MESSAGE,
} from '../../../../src/lib/note-errors';
import { createHackmd } from './hackmd';
import { createTestHackmd, jsonResponse, noteRef, textResponse } from './hackmd.test-utils';

describe('HackMD notes', () => {
  it('maps list/get/history requests with auth headers and escaped path segments', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse([{ id: 'history-note', title: 'History', lastChangedAt: 300 }]),
      jsonResponse({ id: 'note/id?', title: 'Escaped', content: '# Escaped' }),
    ]);

    const history = await hackmd.notes.listHistory(25);
    const note = await hackmd.notes.read(noteRef('note/id?'));

    expect(calls[0].url).toBe('https://api.test/v1/history?limit=25');
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer test-token' });
    expect(calls[1].url).toBe('https://api.test/v1/notes/note%2Fid%3F');
    expect(history).toMatchObject({ source: 'remote', data: [{ id: 'history-note' }] });
    expect(note).toMatchObject({ source: 'remote', data: { id: 'note/id?', content: '# Escaped' } });
  });

  it('reports a missing note only for 404, keeping other read failures temporary', async () => {
    const { hackmd } = createTestHackmd([
      jsonResponse({ id: 'cached', title: 'Cached', content: 'Cached body' }),
      jsonResponse({ message: 'Not Found' }, { status: 404, statusText: 'Not Found' }),
      ...Array.from({ length: 3 }, () => jsonResponse({ message: 'Unavailable' }, { status: 503, statusText: 'Service Unavailable' })),
    ]);

    await hackmd.notes.read(noteRef('cached'));
    expect(await hackmd.notes.read(noteRef('cached'))).toEqual({
      source: 'error',
      error: HACKMD_NOTE_NOT_FOUND_MESSAGE,
      data: expect.objectContaining({ id: 'cached' }),
    });
    expect(await hackmd.notes.read(noteRef('other'))).toEqual({ source: 'error', error: expect.stringContaining('having trouble') });
  });

  it('maps team note creation body and nested note response', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ note: { id: 'team-note', title: 'Team Note', content: '# Team Note', teamPath: 'engineering' } }),
    ]);

    const created = await hackmd.notes.create('engineering', {
      title: 'Team Note',
      content: '# Team Note',
      parentFolderId: 'folder-1',
    });

    expect(calls[0].url).toBe('https://api.test/v1/teams/engineering/notes');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toMatchObject({
      Authorization: 'Bearer test-token',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      title: 'Team Note',
      content: '# Team Note',
      parentFolderId: 'folder-1',
    });
    expect(created).toMatchObject({
      id: 'team-note',
      title: 'Team Note',
      content: '# Team Note',
      provider: 'hackmd',
      workspace: 'engineering',
    });
  });

  it('maps full note creation fields and image upload multipart body', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ note: { id: 'note-1', title: 'Spec', content: '# Spec' } }),
      jsonResponse({ data: { link: 'https://cdn.test/spec.png' } }),
    ]);

    await hackmd.notes.create(null, {
      title: 'Spec',
      description: 'API spec',
      tags: ['api', 'desktop'],
      content: '# Spec',
      readPermission: 'signed_in',
      writePermission: 'owner',
      commentPermission: 'signed_in_users',
      suggestEditPermission: 'owners',
      noteFeatures: { custom: true },
      permalink: 'spec',
      parentFolderId: 'folder-1',
      origin: 'hackdesk',
    });
    const upload = await hackmd.notes.addImage(noteRef('note-1'), {
      fileName: 'diagram.png',
      mimeType: 'image/png',
      bytes: new Uint8Array([1, 2, 3]).buffer,
    });

    expect(calls[0].url).toBe('https://api.test/v1/notes');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      title: 'Spec',
      description: 'API spec',
      tags: ['api', 'desktop'],
      content: '# Spec',
      readPermission: 'signed_in',
      writePermission: 'owner',
      commentPermission: 'signed_in_users',
      suggestEditPermission: 'owners',
      noteFeatures: { custom: true },
      permalink: 'spec',
      parentFolderId: 'folder-1',
      origin: 'hackdesk',
    });
    expect(calls[1].url).toBe('https://api.test/v1/notes/note-1/images');
    expect(calls[1].init.method).toBe('POST');
    expect(calls[1].init.body).toBeInstanceOf(FormData);
    expect(calls[1].init.headers).toMatchObject({ Authorization: 'Bearer test-token' });
    expect(calls[1].init.headers).not.toHaveProperty('Content-Type');
    expect((calls[1].init.body as FormData).get('image')).toBeTruthy();
    expect(upload).toEqual({ link: 'https://cdn.test/spec.png' });
  });

  it.each([
    [null, ''],
    ['team/with space', '/teams/team%2Fwith%20space'],
  ])('asks for the same things in My Workspace and in a team (%s)', async (workspace, root) => {
    const { calls, hackmd: { notes } } = createTestHackmd([
      jsonResponse([{ id: 'n1', teamPath: workspace }]),
      jsonResponse([{ id: 'f1' }]),
      jsonResponse({ root: ['f1', 2], f1: 'none' }),
      jsonResponse({ id: 'f2', name: 'Made' }),
      ...Array.from({ length: 4 }, () => textResponse('', { status: 204 })),
      textResponse('', { status: 202 }),
    ]);
    const note = noteRef('n/1', workspace);

    expect(await notes.listNotes(workspace)).toMatchObject({ source: 'remote', data: [{ id: 'n1', workspace }] });
    expect(await notes.listFolders(workspace)).toMatchObject({ source: 'remote', data: [{ id: 'f1' }] });
    expect(await notes.readFolderOrder(workspace)).toEqual({ source: 'remote', data: { root: ['f1'], f1: [] } });
    expect(await notes.createFolder(workspace, { name: 'Made' })).toMatchObject({ id: 'f2' });
    expect(await notes.updateFolder(workspace, 'f/2', { name: 'Renamed' })).toMatchObject({ id: 'f/2', name: 'Renamed' });
    expect(await notes.removeFolder(workspace, 'f/2')).toBeUndefined();
    expect(await notes.writeFolderOrder(workspace, { root: [] })).toBeUndefined();
    expect(await notes.remove(note)).toBeUndefined();
    expect(await notes.create(workspace, { title: 'Made', content: 'Text' })).toMatchObject({ id: '', title: 'Made', content: 'Text' });

    expect(calls.map(({ url, init }) => [init.method ?? 'GET', url.replace('https://api.test/v1', '')])).toEqual([
      ['GET', `${root}/notes`],
      ['GET', `${root}/folders`],
      ['GET', `${root}/folders/folder-order`],
      ['POST', `${root}/folders`],
      ['PATCH', `${root}/folders/f%2F2`],
      ['DELETE', `${root}/folders/f%2F2`],
      ['PUT', `${root}/folders/folder-order`],
      ['DELETE', `${root}/notes/n%2F1`],
      ['POST', `${root}/notes`],
    ]);
  });

  it('finds the note a link names', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse({ id: 'n1', title: 'Plan', shortId: 's1', teamPath: 'design' })]);

    await expect(hackmd.notes.resolveLink(' @design/plan ')).resolves.toEqual({ note: noteRef('n1', 'design'), title: 'Plan', shortId: 's1' });
    expect(calls[0].url).toBe('https://api.test/v1/notes/%40design%2Fplan');
  });

  it('sends an image as it is, with a name and type if it has none', async () => {
    const link = () => jsonResponse({ data: { link: 'https://cdn.test/a.png' } });
    const { calls, hackmd } = createTestHackmd([link(), link(), jsonResponse({ data: {} })]);
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const sent = (call: number) => (calls[call].init.body as FormData).get('image') as File;

    await hackmd.notes.addImage(noteRef('n1'), { fileName: 'a.png', mimeType: 'image/png', bytes });
    expect(sent(0)).toMatchObject({ name: 'a.png', type: 'image/png' });
    expect(new Uint8Array(await sent(0).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await hackmd.notes.addImage(noteRef('n1'), { fileName: '', mimeType: '', bytes });
    expect(sent(1)).toMatchObject({ name: 'image', type: 'application/octet-stream' });
    await expect(hackmd.notes.addImage(noteRef('n1'), { fileName: 'a.png', mimeType: 'image/png', bytes })).rejects.toThrow('did not return an uploaded image link');
  });

  it('fetches the note after PATCH returns 202 without a body', async () => {
    const { calls, hackmd } = createTestHackmd([
      textResponse('', { status: 202 }),
      jsonResponse({ id: 'note-1', title: 'Updated', content: '# Updated' }),
    ]);

    const updated = await hackmd.notes.update(noteRef('note-1'), {
      title: 'Updated',
      content: '# Updated',
      parentFolderId: 'folder-2',
    });

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://api.test/v1/notes/note-1');
    expect(calls[0].init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      title: 'Updated',
      content: '# Updated',
      parentFolderId: 'folder-2',
    });
    expect(calls[1].url).toBe('https://api.test/v1/notes/note-1');
    expect(calls[1].init.method).toBeUndefined();
    expect(updated).toMatchObject({ id: 'note-1', title: 'Updated', content: '# Updated' });
  });

  it('keeps the ETag from note reads and skips the body on 304', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ id: 'note-1', title: 'Note', content: 'Body' }, { headers: { ETag: 'W/"1"' } }),
      new Response(null, { status: 304, headers: { ETag: 'W/"1"' } }),
      jsonResponse({ id: 'note-1', title: 'Note', content: 'Changed' }, { headers: { ETag: 'W/"2"' } }),
      jsonResponse({ message: 'Not Found' }, { status: 404, statusText: 'Not Found' }),
    ]);

    expect(await hackmd.notes.read(noteRef('note-1'))).toMatchObject({ source: 'remote', data: { content: 'Body', etag: 'W/"1"' } });
    expect(await hackmd.notes.readIfChanged(noteRef('note-1'), 'W/"1"')).toBeNull();
    expect(calls[1].init.headers).toMatchObject({ Authorization: 'Bearer test-token', 'If-None-Match': 'W/"1"' });
    expect(await hackmd.notes.readIfChanged(noteRef('note-1', 'team a'), 'W/"1"')).toMatchObject({ content: 'Changed', etag: 'W/"2"' });
    expect(calls[2].url).toBe('https://api.test/v1/teams/team%20a/notes/note-1');
    await expect(hackmd.notes.readIfChanged(noteRef('note-1'), 'W/"2"')).rejects.toThrow(HACKMD_NOTE_NOT_FOUND_MESSAGE);
  });

  it('fails a conditional read that is not 304 and has no note', async () => {
    const { hackmd } = createTestHackmd([textResponse('', { status: 200 })]);

    await expect(hackmd.notes.readIfChanged(noteRef('note-1'), 'W/"1"')).rejects.toThrow('HackMD returned an empty note.');
  });

  it('keeps the ETag from the read after a 202 PATCH', async () => {
    const { hackmd } = createTestHackmd([
      textResponse('', { status: 202 }),
      jsonResponse({ id: 'note-1', title: 'Note', content: 'Saved' }, { headers: { ETag: 'W/"3"' } }),
    ]);

    await expect(hackmd.notes.update(noteRef('note-1'), { content: 'Saved' })).resolves.toMatchObject({ content: 'Saved', etag: 'W/"3"' });
  });

  it('lists the trash newest first with seconds and nullable removal dates', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse([
      { id: 'old', title: 'Old', tags: ['a', 1], deletedAt: 1_760_000_000, ownerId: 'u', teamId: null, shortId: 's1', publishType: 'edit', permanentDeletedAt: 1_762_592_000 },
      { id: 'new', title: '', tags: [], deletedAt: 1_760_500_000_000, ownerId: 'u', teamId: null, shortId: 's2', publishType: 'view', permanentDeletedAt: null },
    ])]);

    await expect(hackmd.notes.listTrash(null)).resolves.toEqual([
      { id: 'new', title: '', tags: [], deletedAtMillis: 1_760_500_000_000, permanentDeleteAtMillis: null },
      { id: 'old', title: 'Old', tags: ['a'], deletedAtMillis: 1_760_000_000_000, permanentDeleteAtMillis: 1_762_592_000_000 },
    ]);
    expect(calls[0].url).toBe('https://api.test/v1/trash');
  });

  it('lists team trash with an encoded team path', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse([])]);

    await expect(hackmd.notes.listTrash('team/with space')).resolves.toEqual([]);
    expect(calls[0].url).toBe('https://api.test/v1/teams/team%2Fwith%20space/trash');
  });

  it('reports team trash as admin-only on 403', async () => {
    const { hackmd } = createTestHackmd([
      jsonResponse({ errorCode: 'forbidden', message: 'No' }, { status: 403, statusText: 'Forbidden' }),
    ]);

    await expect(hackmd.notes.listTrash('team-a')).rejects.toThrow(HACKMD_TEAM_TRASH_FORBIDDEN_MESSAGE);
  });

  it('restores notes in one batch and reads a 207 partial result', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse({
      'note-1': { status: 'success' },
      'note-2': { status: 'failure', reason: 'NOT_FOUND' },
      'note-3': { status: 'failure', reason: 'SOMETHING_NEW' },
      extra: { status: 'success' },
    }, { status: 207 })]);

    await expect(hackmd.notes.restore(['note-1', 'note-2', 'note-3', 'note-4'])).resolves.toEqual({
      'note-1': { status: 'success' },
      'note-2': { status: 'failure', reason: 'NOT_FOUND' },
      'note-3': { status: 'failure', reason: 'UNKNOWN' },
      'note-4': { status: 'failure', reason: 'UNKNOWN' },
    });
    expect(calls[0].url).toBe('https://api.test/v1/trash/batch-restore');
    expect(calls[0].init.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ noteIds: ['note-1', 'note-2', 'note-3', 'note-4'] });
  });

  it('does not retry a failed batch restore', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ message: 'Unavailable' }, { status: 503, statusText: 'Service Unavailable' }),
    ]);

    await expect(hackmd.notes.restore(['note-1'])).rejects.toThrow('having trouble');
    expect(calls).toHaveLength(1);
  });

  it('drops cached notes and the restored note after a batch restore', async () => {
    const failure = () => jsonResponse({ message: 'Bad' }, { status: 400, statusText: 'Bad Request' });
    const { hackmd } = createTestHackmd([
      jsonResponse([{ id: 'kept', title: 'Kept' }]),
      jsonResponse({ id: 'note-1', title: 'Gone', content: 'Body' }),
      jsonResponse({ 'note-1': { status: 'success' } }),
      failure(),
      failure(),
    ]);

    await hackmd.notes.listNotes(null);
    await hackmd.notes.read(noteRef('note-1'));
    await hackmd.notes.restore(['note-1']);
    expect(await hackmd.notes.listNotes(null)).toEqual({ source: 'error', error: expect.any(String) });
    expect(await hackmd.notes.read(noteRef('note-1'))).toEqual({ source: 'error', error: expect.any(String) });
  });

  it('lists note comments with their threads, anchors and actors', async () => {
    const head = {
      id: 'c-1', threadId: 't-1', actor: { kind: 'user', userId: 'u', displayName: 'Ada' }, body: 'Should this be Q4?',
      contentType: 'plain_text', commentState: { status: 'open', reason: null, actedBy: null, actedAt: null }, isPinned: false,
      anchor: { offset: 4, length: 9 }, currentAnchor: { offset: 6, length: 9 }, excerpt: 'ship date', reactions: [],
      createdAt: 1_760_000_000_000, updatedAt: 1_760_000_000_000, isThreadHead: true, replyCount: 1,
      threadState: { status: 'hidden', reason: 'resolved', actedBy: null, actedAt: null, sourceCommentId: 'c-1' },
    };
    const reply = {
      ...head, id: 'c-2', actor: { kind: 'deleted_user' }, body: '  Yes  ', anchor: null, currentAnchor: { offset: -1, length: 2 },
      excerpt: null, isThreadHead: false, threadState: undefined,
    };
    const { calls, hackmd } = createTestHackmd([jsonResponse({ comments: [head, reply], pagination: { page: 2, limit: 100, hasNext: true } })]);

    await expect(hackmd.notes.listComments(noteRef('note/1'), { page: 2 })).resolves.toEqual({
      page: 2,
      hasNext: true,
      comments: [
        {
          id: 'c-1', threadId: 't-1', actor: { kind: 'user', displayName: 'Ada' }, body: 'Should this be Q4?', status: 'open', statusReason: null,
          isThreadHead: true, threadStatus: 'hidden', threadStatusReason: 'resolved', anchor: { offset: 4, length: 9 },
          currentAnchor: { offset: 6, length: 9 }, excerpt: 'ship date', createdAtMillis: 1_760_000_000_000, updatedAtMillis: 1_760_000_000_000,
        },
        expect.objectContaining({
          id: 'c-2', actor: { kind: 'deleted_user', displayName: null }, body: '  Yes  ', isThreadHead: false,
          threadStatus: null, anchor: null, currentAnchor: null, excerpt: null,
        }),
      ],
    });
    expect(calls[0].url).toBe('https://api.test/v1/notes/note%2F1/comments?page=2&limit=100&sort=asc');
  });

  it.each([403, 404])('reports comments as unavailable on %i', async (status) => {
    const { hackmd } = createTestHackmd([jsonResponse({ errorCode: 'forbidden', message: 'No access' }, { status, statusText: 'Nope' })]);

    await expect(hackmd.notes.listComments(noteRef('note-1'), {})).rejects.toThrow(HACKMD_NOTE_COMMENTS_UNAVAILABLE_MESSAGE);
  });

  it('resolves with PUT, reopens with DELETE and reports a conflict', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ comment: {}, cascade: { threadId: 't-1' } }),
      jsonResponse({ comment: {}, cascade: null }),
      jsonResponse({ errorCode: 'already_resolved', message: 'Already resolved', commentState: {} }, { status: 409, statusText: 'Conflict' }),
      jsonResponse({ errorCode: 'forbidden', message: 'No' }, { status: 403, statusText: 'Forbidden' }),
    ]);

    await expect(hackmd.notes.setCommentResolved(noteRef('note-1'), 'c-1', true)).resolves.toEqual({ status: 'updated' });
    await expect(hackmd.notes.setCommentResolved(noteRef('note-1'), 'c-1', false)).resolves.toEqual({ status: 'updated' });
    await expect(hackmd.notes.setCommentResolved(noteRef('note-1'), 'c-1', true)).resolves.toEqual({ status: 'conflict' });
    await expect(hackmd.notes.setCommentResolved(noteRef('note-1'), 'c-1', true)).rejects.toThrow("You can't resolve comments on this note.");
    expect(calls.map((call) => call.init.method)).toEqual(['PUT', 'DELETE', 'PUT', 'PUT']);
    expect(calls[0].url).toBe('https://api.test/v1/notes/note-1/comments/c-1/resolution');
  });

  it('does not retry a failed comment resolution', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ message: 'Unavailable' }, { status: 503, statusText: 'Service Unavailable' }),
    ]);

    await expect(hackmd.notes.setCommentResolved(noteRef('note-1'), 'c-1', true)).rejects.toThrow('having trouble');
    expect(calls).toHaveLength(1);
  });

  it('stops a read nobody waits for, but never a change', async () => {
    const asked: [string, AbortSignal][] = [];
    const answer = Promise.withResolvers<void>();
    const { notes } = createHackmd({
      readToken: async () => 'token',
      fetcher: async (url, init) => {
        asked.push([`${init?.method ?? 'GET'} ${String(url).split('/').at(-1)}`, init!.signal!]);
        await answer.promise;
        return jsonResponse({ id: 'v-1' });
      },
    });
    const providers = new Map([['hackmd', createHackmdProvider(notes)]]);
    const waiting = new AbortController();
    const note = noteRef('n1');
    const calls = ([
      { method: 'listVersions', args: [note, {}] },
      { method: 'listComments', args: [note, {}] },
      { method: 'setCommentResolved', args: [note, 'c-1', true] },
      { method: 'createVersion', args: [note, { name: 'A' }] },
      { method: 'updateVersion', args: [note, 'v-1', { name: 'A', description: '' }] },
    ] as const).map((call) => callProvider(providers, { scheme: 'hackmd', ...call } as unknown as ProviderCall, waiting.signal));
    await vi.waitFor(() => expect(asked).toHaveLength(5));
    waiting.abort();

    expect(asked.map(([request, signal]) => [request.replace(/\?.*/, ''), signal.aborted])).toEqual([
      ['GET versions', true],
      ['GET comments', true],
      ['PUT resolution', false],
      ['POST versions', false],
      ['PATCH versions', false],
    ]);
    answer.resolve();
    await Promise.all(calls);
  });

  it('returns the created note from a 207 partial create', async () => {
    const { hackmd } = createTestHackmd([
      jsonResponse({ note: { id: 'partial', title: 'Partial', content: '' }, error: 'Folder not found' }, { status: 207 }),
    ]);

    await expect(hackmd.notes.create(null, { title: 'Partial', parentFolderId: 'missing' })).resolves.toMatchObject({ id: 'partial' });
  });

  it('surfaces the reason from a failed write', async () => {
    const { hackmd } = createTestHackmd([
      jsonResponse({
        error: { code: 'quota_exceeded', message: 'Note limit reached.', upgradeUrl: 'https://hackmd.io/pricing', helpUrl: 'https://hackmd.io/help' },
      }, { status: 429, statusText: 'Too Many Requests' }),
      textResponse('not json', { status: 409, statusText: 'Conflict' }),
    ]);

    await expect(hackmd.notes.create(null, { title: 'Over quota' })).rejects.toThrow('Your HackMD workspace has reached its quota. Note limit reached.');
    await expect(hackmd.notes.update(noteRef('note-1'), { permalink: 'taken' })).rejects.toThrow('HackMD returned 409 Conflict.');
  });

  it('maps team PATCH and DELETE requests', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ note: { id: 'note-1', title: 'Team Updated', content: '# Team Updated' } }),
      textResponse('', { status: 204 }),
    ]);

    await hackmd.notes.update(noteRef('note-1', 'engineering'), {
      title: 'Team Updated',
      content: '# Team Updated',
      description: 'Updated description',
      tags: ['team'],
      permalink: 'team-updated',
      readPermission: 'signed_in',
      writePermission: 'owner',
      parentFolderId: 'folder-2',
    });
    await hackmd.notes.remove(noteRef('note-1', 'engineering'));

    expect(calls[0].url).toBe('https://api.test/v1/teams/engineering/notes/note-1');
    expect(calls[0].init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      title: 'Team Updated',
      content: '# Team Updated',
      description: 'Updated description',
      tags: ['team'],
      permalink: 'team-updated',
      readPermission: 'signed_in',
      writePermission: 'owner',
      parentFolderId: 'folder-2',
    });
    expect(calls[1].url).toBe('https://api.test/v1/teams/engineering/notes/note-1');
    expect(calls[1].init.method).toBe('DELETE');
  });

  it('maps folder list/create/order/update/delete requests', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse([{ id: 'folder-2', name: 'Zeta' }, { id: 'folder-1', name: 'Alpha' }]),
      jsonResponse({ root: ['folder-1'] }),
      jsonResponse({ folder: { id: 'folder-3', name: 'Roadmap', parentFolderId: 'folder-1' } }),
      textResponse('', { status: 204 }),
      jsonResponse({ id: 'folder-3', name: 'Roadmap Updated', description: 'Updated', icon: '1F4C1', color: '#2F80ED' }),
      jsonResponse({ id: 'folder-3', name: 'Team Roadmap Updated' }),
      textResponse('', { status: 204 }),
    ]);

    const folders = await hackmd.notes.listFolders(null);
    const order = await hackmd.notes.readFolderOrder(null);
    const created = await hackmd.notes.createFolder(null, { name: 'Roadmap', parentFolderId: 'folder-1' });
    await hackmd.notes.writeFolderOrder(null, { root: ['folder-1', 'folder-3'] });
    const updated = await hackmd.notes.updateFolder(null, 'folder-3', {
      name: 'Roadmap Updated',
      description: 'Updated',
      icon: '1F4C1',
      color: '#2F80ED',
      parentFolderId: null,
    });
    const updatedTeam = await hackmd.notes.updateFolder('engineering', 'folder-3', { name: 'Team Roadmap Updated' });
    await hackmd.notes.removeFolder('engineering', 'folder-3');

    expect(folders).toMatchObject({
      source: 'remote',
      data: [{ id: 'folder-1', name: 'Alpha' }, { id: 'folder-2', name: 'Zeta' }],
    });
    expect(order).toEqual({ source: 'remote', data: { root: ['folder-1'] } });
    expect(created).toMatchObject({ id: 'folder-3', name: 'Roadmap', parentId: 'folder-1' });
    expect(updated).toMatchObject({ id: 'folder-3', name: 'Roadmap Updated', description: 'Updated' });
    expect(updatedTeam).toMatchObject({ id: 'folder-3', name: 'Team Roadmap Updated' });
    expect(calls[0].url).toBe('https://api.test/v1/folders');
    expect(calls[1].url).toBe('https://api.test/v1/folders/folder-order');
    expect(calls[2].url).toBe('https://api.test/v1/folders');
    expect(calls[2].init.method).toBe('POST');
    expect(JSON.parse(String(calls[2].init.body))).toEqual({
      name: 'Roadmap',
      parentFolderId: 'folder-1',
    });
    expect(calls[3].url).toBe('https://api.test/v1/folders/folder-order');
    expect(calls[3].init.method).toBe('PUT');
    expect(JSON.parse(String(calls[3].init.body))).toEqual({
      order: { root: ['folder-1', 'folder-3'] },
    });
    expect(calls[4].url).toBe('https://api.test/v1/folders/folder-3');
    expect(calls[4].init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[4].init.body))).toEqual({
      name: 'Roadmap Updated',
      description: 'Updated',
      icon: '1F4C1',
      color: '#2F80ED',
      parentFolderId: null,
    });
    expect(calls[5].url).toBe('https://api.test/v1/teams/engineering/folders/folder-3');
    expect(calls[5].init.method).toBe('PATCH');
    expect(calls[6].url).toBe('https://api.test/v1/teams/engineering/folders/folder-3');
    expect(calls[6].init.method).toBe('DELETE');
  });

  it('does not share what is kept between accounts', async () => {
    const accountA = createHackmd({
      baseUrl: 'https://api.test/v1',
      readToken: async () => 'token-a',
      fetcher: vi.fn(async () => jsonResponse([{ id: 'note-a', title: 'Account A' }])) as typeof fetch,
    });
    const accountB = createHackmd({
      baseUrl: 'https://api.test/v1',
      readToken: async () => 'token-b',
      fetcher: vi.fn(async () => { throw new Error('offline'); }) as typeof fetch,
    });

    await expect(accountA.notes.listNotes(null)).resolves.toMatchObject({ source: 'remote' });
    await expect(accountB.notes.listNotes(null)).resolves.toEqual({ source: 'error', error: 'offline' });
  });
});

describe('HackMD note versions', () => {
  const named = {
    id: 'v-2', name: 'Before launch', name_source: 'user', description: 'Ready', created_at: '2026-10-14T10:30:00.000Z',
    created_by: { user_id: 'u-1', display_name: 'Michael', photo: 'https://cdn.test/m.png' }, authorship: [], content_available: true,
  };
  const automatic = {
    id: 'v-1', name: '', name_source: 'system', description: null, created_at: '2026-10-13T08:00:00Z',
    created_by: null, authorship: [], content_available: false,
  };

  it('lists a page of versions with the requested filters', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ data: [named, automatic], meta: { page: 2, total_pages: 3, total: 45, limit: 20 } }),
    ]);

    const page = await hackmd.notes.listVersions(noteRef('note/1'), { namedOnly: true, page: 2, limit: 20 });

    expect(calls[0].url).toBe('https://api.test/v1/notes/note%2F1/versions?named_only=true&page=2&limit=20');
    expect(page).toEqual({
      page: 2,
      totalPages: 3,
      total: 45,
      versions: [
        {
          id: 'v-2', name: 'Before launch', nameSource: 'user', description: 'Ready', createdAtMillis: Date.UTC(2026, 9, 14, 10, 30),
          createdBy: { userId: 'u-1', displayName: 'Michael', photo: 'https://cdn.test/m.png' }, contentAvailable: true,
        },
        {
          id: 'v-1', name: '', nameSource: 'system', description: null, createdAtMillis: Date.UTC(2026, 9, 13, 8),
          createdBy: null, contentAvailable: false,
        },
      ],
    });
  });

  it('reads a version and its content only when HackMD has it', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ ...named, content: '# Before' }),
      jsonResponse({ ...automatic, content: 'stale' }),
    ]);

    await expect(hackmd.notes.getVersion(noteRef('note-1'), 'v-2')).resolves.toMatchObject({ id: 'v-2', content: '# Before' });
    await expect(hackmd.notes.getVersion(noteRef('note-1'), 'v-1')).resolves.toMatchObject({ id: 'v-1', content: null });
    expect(calls[0].url).toBe('https://api.test/v1/notes/note-1/versions/v-2');
  });

  it('compares a version with the live note', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse({ unified_diff: '@@ -1 +1 @@\n-a\n+b\n' })]);

    await expect(hackmd.notes.compareVersions(noteRef('note-1'), 'version:v-2', 'note_content')).resolves.toEqual({ unifiedDiff: '@@ -1 +1 @@\n-a\n+b\n' });
    expect(calls[0].url).toBe('https://api.test/v1/notes/note-1/versions/compare?base=version%3Av-2&target=note_content');
  });

  it.each([403, 404])('reports version history as unavailable on %i', async (status) => {
    const { hackmd } = createTestHackmd([jsonResponse({ error_code: 'forbidden', message: 'No access' }, { status, statusText: 'Nope' })]);

    await expect(hackmd.notes.listVersions(noteRef('note-1'), {})).rejects.toThrow(HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE);
  });

  it('names the current content as a version, sent once', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse(named, { status: 201 })]);

    await expect(hackmd.notes.createVersion(noteRef('note-1'), { name: 'Before launch', description: 'Ready' }))
      .resolves.toEqual({ status: 'created', version: expect.objectContaining({ id: 'v-2', nameSource: 'user' }) });
    expect(calls[0].url).toBe('https://api.test/v1/notes/note-1/versions');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ base: 'note_content', name: 'Before launch', description: 'Ready' });
  });

  it('reports the conflicts HackMD returns instead of failing', async () => {
    const { hackmd } = createTestHackmd([
      jsonResponse({ error_code: 'no_content_change', message: 'Nothing new', latest_version_id: 'v-2', latest_name_source: 'user' }, { status: 409, statusText: 'Conflict' }),
      jsonResponse({ error_code: 'version_already_named', message: 'Named', version_id: 'v-3', name: 'x' }, { status: 409, statusText: 'Conflict' }),
    ]);

    await expect(hackmd.notes.createVersion(noteRef('note-1'), { name: 'Again' })).resolves.toEqual({ status: 'no_content_change', latestVersionId: 'v-2' });
    await expect(hackmd.notes.createVersion(noteRef('note-1'), { name: 'Again' })).resolves.toEqual({ status: 'version_already_named', latestVersionId: 'v-3' });
  });

  it('names an auto-saved version by sending it as the base', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse({ ...automatic, name: 'Draft A', name_source: 'user' }, { status: 201 })]);

    await expect(hackmd.notes.createVersion(noteRef('note-1'), { name: 'Draft A', base: 'version:v-1' }))
      .resolves.toEqual({ status: 'created', version: expect.objectContaining({ id: 'v-1', name: 'Draft A' }) });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ base: 'version:v-1', name: 'Draft A' });
  });

  it('edits a named version with PATCH, sent once', async () => {
    const { calls, hackmd } = createTestHackmd([jsonResponse({ ...named, name: 'Launch v2', description: null })]);

    await expect(hackmd.notes.updateVersion(noteRef('note-1'), 'v-2', { name: 'Launch v2', description: '' }))
      .resolves.toEqual(expect.objectContaining({ id: 'v-2', name: 'Launch v2', description: null }));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.test/v1/notes/note-1/versions');
    expect(calls[0].init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ base: 'version:v-2', name: 'Launch v2', description: '' });
  });

  it('reads the version back when the edit answer has no id', async () => {
    const { calls, hackmd } = createTestHackmd([textResponse('', { status: 200 }), jsonResponse({ ...named, name: 'Launch v2' })]);

    await expect(hackmd.notes.updateVersion(noteRef('note-1'), 'v-2', { name: 'Launch v2', description: 'Ready' }))
      .resolves.toEqual(expect.objectContaining({ id: 'v-2', name: 'Launch v2' }));
    expect(calls[1].url).toBe('https://api.test/v1/notes/note-1/versions/v-2');
  });

  it('explains editing a version that has no name, and missing history', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ error_code: 'version_not_named', message: 'Not named', version_id: 'v-1' }, { status: 422, statusText: 'Unprocessable Entity' }),
      jsonResponse({ message: 'Nope' }, { status: 404, statusText: 'Not Found' }),
      jsonResponse({ message: 'Unavailable' }, { status: 503, statusText: 'Service Unavailable' }),
    ]);

    await expect(hackmd.notes.updateVersion(noteRef('note-1'), 'v-1', { name: 'x', description: '' })).rejects.toThrow(HACKMD_NOTE_VERSION_NOT_NAMED_MESSAGE);
    await expect(hackmd.notes.updateVersion(noteRef('note-1'), 'v-1', { name: 'x', description: '' })).rejects.toThrow(HACKMD_NOTE_VERSIONS_UNAVAILABLE_MESSAGE);
    await expect(hackmd.notes.updateVersion(noteRef('note-1'), 'v-1', { name: 'x', description: '' })).rejects.toThrow('having trouble');
    expect(calls).toHaveLength(3);
  });

  it('does not retry a failed version write', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ message: 'Unavailable' }, { status: 503, statusText: 'Service Unavailable' }),
    ]);

    await expect(hackmd.notes.createVersion(noteRef('note-1'), { name: 'x' })).rejects.toThrow('having trouble');
    expect(calls).toHaveLength(1);
  });

  it('retries a version read after a transient failure', async () => {
    const { calls, hackmd } = createTestHackmd([
      jsonResponse({ message: 'Unavailable' }, { status: 503, statusText: 'Service Unavailable', headers: { 'Retry-After': '0' } }),
      jsonResponse({ data: [], meta: { page: 1, total_pages: 1, total: 0 } }),
    ]);

    await expect(hackmd.notes.listVersions(noteRef('note-1'), {})).resolves.toMatchObject({ versions: [], totalPages: 1 });
    expect(calls).toHaveLength(2);
  });
});

describe('HackMD notes kept for reading offline', () => {
  type Route = (url: string, init: RequestInit) => Response | Promise<Response>;

  function createRoutedHackmd(route: { current: Route }) {
    return createHackmd({
      baseUrl: 'https://api.test/v1',
      timeoutMs: 1000,
      fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => route.current(String(input), init ?? {})) as typeof fetch,
      readToken: async () => 'test-token',
    });
  }

  const offline: Route = () => { throw new Error('offline'); };
  const note = (id: string, title = id) => ({ id, title, content: `${title} body` });
  const okRoute = (byPath: Record<string, unknown>): Route => (url, init) => {
    const path = url.replace('https://api.test/v1', '');
    if (init.method && init.method !== 'GET') return init.method === 'DELETE' ? textResponse('', { status: 204 }) : jsonResponse(note('n1', 'Updated'));
    if (!(path in byPath)) throw new Error(`Unexpected ${path}`);
    return jsonResponse(byPath[path]);
  };

  it('keeps separate fallback values for different history limits', async () => {
    const route = { current: okRoute({ '/history?limit=20': [note('a')], '/history?limit=50': [note('a'), note('b')] }) };
    const hackmd = createRoutedHackmd(route);
    await hackmd.notes.listHistory(20);
    await hackmd.notes.listHistory(50);
    route.current = offline;
    expect((await hackmd.notes.listHistory(20)).data?.map((item) => item.id)).toEqual(['a']);
    expect((await hackmd.notes.listHistory(50)).data?.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it.each([
    // The saved document is the newest copy, so it becomes the note's fallback.
    ['update', (hackmd: ReturnType<typeof createHackmd>) => hackmd.notes.update(noteRef('n1'), { content: 'Updated' }), 'Updated body'],
    ['delete', (hackmd: ReturnType<typeof createHackmd>) => hackmd.notes.remove(noteRef('n1')), null],
  ])('invalidates note lists, the document and history after %s', async (_, mutate, fallbackContent) => {
    const route = { current: okRoute({ '/notes': [note('n1')], '/notes/n1': note('n1'), '/history?limit=20': [note('n1')] }) };
    const hackmd = createRoutedHackmd(route);
    await Promise.all([hackmd.notes.listNotes(null), hackmd.notes.read(noteRef('n1')), hackmd.notes.listHistory(20)]);
    await mutate(hackmd);
    route.current = offline;
    expect(await hackmd.notes.listNotes(null)).toEqual({ source: 'error', error: 'offline' });
    expect(await hackmd.notes.read(noteRef('n1'))).toEqual(fallbackContent === null
      ? { source: 'error', error: 'offline' }
      : { source: 'error', error: 'offline', data: expect.objectContaining({ id: 'n1', content: fallbackContent }) });
    expect(await hackmd.notes.listHistory(20)).toEqual({ source: 'error', error: 'offline' });
  });

  it('invalidates team note lists, the team document and history after a team update', async () => {
    const route = { current: okRoute({ '/teams/design/notes': [note('n1')], '/teams/design/notes/n1': note('n1'), '/history?limit=20': [note('n1')], '/notes': [note('other')] }) };
    const hackmd = createRoutedHackmd(route);
    await Promise.all([hackmd.notes.listNotes('design'), hackmd.notes.read(noteRef('n1', 'design')), hackmd.notes.listHistory(20), hackmd.notes.listNotes(null)]);
    await hackmd.notes.update(noteRef('n1', 'design'), { content: 'Updated' });
    route.current = offline;
    expect(await hackmd.notes.listNotes('design')).toEqual({ source: 'error', error: 'offline' });
    expect(await hackmd.notes.read(noteRef('n1', 'design'))).toEqual({ source: 'error', error: 'offline', data: expect.objectContaining({ content: 'Updated body' }) });
    expect(await hackmd.notes.listHistory(20)).toEqual({ source: 'error', error: 'offline' });
    expect((await hackmd.notes.listNotes(null)).data?.map((item) => item.id)).toEqual(['other']);
  });

  it.each([null, 'design'])('drops the folders, their order or the notes a folder change makes stale (%s)', async (workspace) => {
    const root = workspace ? '/teams/design' : '';
    const online = okRoute({ [`${root}/notes`]: [note('n1')], [`${root}/folders`]: [{ id: 'f1' }], [`${root}/folders/folder-order`]: { root: ['f1'] } });
    const route = { current: online };
    const { notes } = createRoutedHackmd(route);
    for (const [change, stale] of [
      [() => notes.createFolder(workspace, { name: 'New' }), ['folders']],
      [() => notes.updateFolder(workspace, 'f1', { name: 'New' }), ['folders']],
      [() => notes.writeFolderOrder(workspace, {}), ['folders', 'order']],
      [() => notes.removeFolder(workspace, 'f1'), ['notes', 'folders']],
    ] as const) {
      const lists = { notes: notes.listNotes, folders: notes.listFolders, order: notes.readFolderOrder };
      route.current = online;
      for (const list of Object.values(lists)) await list(workspace);
      await change();
      route.current = offline;
      const gone = [];
      for (const [name, list] of Object.entries(lists)) if (!(await list(workspace)).data) gone.push(name);
      expect(gone).toEqual(stale);
    }
  });

  it.each([
    ['started before the mutation', 'before'],
    ['started while the mutation is in flight', 'during'],
  ])('does not let a late list response %s restore stale data', async (_, timing) => {
    let releaseList!: () => void;
    let releaseUpdate!: () => void;
    const listGate = new Promise<void>((done) => { releaseList = done; });
    const updateGate = new Promise<void>((done) => { releaseUpdate = done; });
    const route = { current: (async (_url: string, init: RequestInit) => {
      if (init.method === 'PATCH') { await updateGate; return jsonResponse(note('n1', 'Updated')); }
      await listGate;
      return jsonResponse([note('n1', 'Stale')]);
    }) as Route };
    const hackmd = createRoutedHackmd(route);
    let list!: ReturnType<typeof hackmd.notes.listNotes>;
    if (timing === 'before') list = hackmd.notes.listNotes(null);
    const update = hackmd.notes.update(noteRef('n1'), { content: 'Updated' });
    if (timing === 'during') list = hackmd.notes.listNotes(null);
    releaseList();
    await list;
    releaseUpdate();
    await update;
    route.current = offline;
    expect(await hackmd.notes.listNotes(null)).toEqual({ source: 'error', error: 'offline' });
  });

  it('gives nothing old while a change is on its way', async () => {
    const answer = Promise.withResolvers<Response>();
    const route = { current: okRoute({ '/notes': [note('n1')] }) };
    const hackmd = createRoutedHackmd(route);
    await hackmd.notes.listNotes(null);
    route.current = (_url, init) => {
      if (init.method === 'DELETE') return answer.promise;
      throw new Error('offline');
    };
    const removed = hackmd.notes.remove(noteRef('n1'));
    expect(await hackmd.notes.listNotes(null)).toEqual({ source: 'error', error: 'offline' });
    answer.resolve(textResponse('', { status: 204 }));
    await removed;
  });

  it('does not cache a response from the previous credentials after the cache is cleared', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => { release = done; });
    const route = { current: (async () => { await gate; return jsonResponse([note('old-account')]); }) as Route };
    const hackmd = createRoutedHackmd(route);
    const list = hackmd.notes.listNotes(null);
    hackmd.clearCache();
    release();
    await list;
    route.current = offline;
    expect(await hackmd.notes.listNotes(null)).toEqual({ source: 'error', error: 'offline' });
  });
});
