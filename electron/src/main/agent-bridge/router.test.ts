import type { IncomingHttpHeaders } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCAL_NOTE_NOT_FOUND_MESSAGE } from '../../../../src/lib/note-errors';
import type { PluginCommands } from '../plugins/plugin-commands';
import type { AgentCommands } from './commands';
import type { AgentBridgeNotes } from './notes';
import { createAgentProposals } from './proposals';
import { handleAgentBridgeRequest, type AgentBridgeEditor } from './router';

const context = { port: 4100, token: 'secret-token' };
const notes = {
  listWorkspaces: vi.fn<AgentBridgeNotes['listWorkspaces']>(),
  search: vi.fn<AgentBridgeNotes['search']>(),
  readNote: vi.fn<AgentBridgeNotes['readNote']>(),
};
const editor = {
  snapshot: vi.fn<AgentBridgeEditor['snapshot']>(),
  createDraft: vi.fn<AgentBridgeEditor['createDraft']>(),
  propose: vi.fn<AgentBridgeEditor['propose']>(),
};
const plugins = {
  list: vi.fn<PluginCommands['list']>(),
  create: vi.fn<PluginCommands['create']>(),
  check: vi.fn<PluginCommands['check']>(),
  apply: vi.fn<PluginCommands['apply']>(),
  turnOn: vi.fn<PluginCommands['turnOn']>(),
  turnOff: vi.fn<PluginCommands['turnOff']>(),
  remove: vi.fn<PluginCommands['remove']>(),
  logs: vi.fn<PluginCommands['logs']>(),
  rollback: vi.fn<PluginCommands['rollback']>(),
  readGuide: vi.fn<PluginCommands['readGuide']>(),
};
const commands = { list: vi.fn<AgentCommands['list']>(), run: vi.fn<AgentCommands['run']>() };
let proposals = createAgentProposals();
const dependencies = {
  getStatus: () => ({ app: 'HackDesk' as const, version: '2.0.0', apiVersion: 1 as const }),
  notes,
  editor,
  get proposals() { return proposals; },
  plugins,
  commands,
  createId: () => 'proposal-1',
};

function request(headers: IncomingHttpHeaders = {}, url = '/v1/status', method = 'GET', body?: string) {
  return handleAgentBridgeRequest({
    method,
    url,
    headers: { host: '127.0.0.1:4100', authorization: 'Bearer secret-token', ...headers },
    body,
  }, context, dependencies);
}

const postDraft = (body: unknown, contentType = 'application/json') => request(
  { 'content-type': contentType },
  '/v1/drafts',
  'POST',
  typeof body === 'string' ? body : JSON.stringify(body),
);

const get = (url: string) => request({}, url);

beforeEach(() => {
  vi.resetAllMocks();
  proposals = createAgentProposals();
});

describe('agent bridge router: access', () => {
  it('answers /v1/status with the app and API version', async () => {
    await expect(request()).resolves.toEqual({ status: 200, body: { app: 'HackDesk', version: '2.0.0', apiVersion: 1 } });
    expect((await request({ host: 'localhost:4100' })).status).toBe(200);
    expect((await get('/v1/status?verbose=1')).status).toBe(200);
  });

  it('refuses a missing, wrong or malformed token', async () => {
    for (const authorization of [undefined, 'Bearer wrong', 'Bearer secret-token-longer', 'secret-token', 'Bearer  secret-token', 'Basic secret-token']) {
      expect(await request({ authorization }), String(authorization)).toEqual({
        status: 401,
        body: { error: expect.objectContaining({ code: 'unauthorized' }) },
      });
    }
  });

  it('refuses requests a browser sends, even with the right token', async () => {
    for (const headers of [
      { origin: 'https://example.com' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'none' },
      { 'sec-fetch-dest': 'empty' },
    ]) {
      expect(await request(headers), JSON.stringify(headers)).toEqual({
        status: 403,
        body: { error: expect.objectContaining({ code: 'browser_request' }) },
      });
    }
  });

  it('accepts Node fetch, which sends Sec-Fetch-Mode but no other browser header', async () => {
    expect((await request({ 'sec-fetch-mode': 'cors', 'user-agent': 'node' })).status).toBe(200);
  });

  it('refuses another Host, as a DNS-rebound page would send', async () => {
    for (const host of ['evil.example:4100', '127.0.0.1:4200', '127.0.0.1', undefined]) {
      expect((await request({ host })).status, String(host)).toBe(403);
    }
  });

  it('checks the browser and Host rules before the token, and reads nothing for a refused request', async () => {
    expect((await request({ origin: 'https://example.com', authorization: undefined }, '/v1/workspaces')).status).toBe(403);
    expect((await request({ host: 'evil.example:4100', authorization: undefined }, '/v1/workspaces')).status).toBe(403);
    expect((await request({ authorization: undefined }, '/v1/workspaces')).status).toBe(401);
    expect(notes.listWorkspaces).not.toHaveBeenCalled();
  });

  it('answers unknown paths and methods with errors', async () => {
    expect((await request({}, '/v1/status', 'POST')).status).toBe(405);
    expect(await get('/v1/nothing')).toEqual({
      status: 404,
      body: { error: expect.objectContaining({ code: 'not_found' }) },
    });
  });
});

describe('agent bridge router: notes', () => {
  it('lists workspaces', async () => {
    const workspaces = [{ id: 'local:v1', kind: 'local' as const, name: 'Notes', active: true, noteCount: 3 }];
    notes.listWorkspaces.mockResolvedValue(workspaces);

    await expect(get('/v1/workspaces')).resolves.toEqual({ status: 200, body: { workspaces } });
  });

  it('searches one workspace with a trimmed query and a bounded limit', async () => {
    notes.search.mockResolvedValue({ matches: [{ noteId: 'n1', title: 'Plan', snippet: 'the **plan**' }], indexedCount: 4 });

    await expect(get('/v1/search?q=%20plan%20&workspace=local%3Av1')).resolves.toEqual({
      status: 200,
      body: { matches: [{ noteId: 'n1', title: 'Plan', snippet: 'the **plan**' }], indexedCount: 4 },
    });
    expect(notes.search).toHaveBeenCalledWith('local:v1', 'plan', 20);

    await get('/v1/search?q=plan&workspace=hackmd:personal&limit=5');
    expect(notes.search).toHaveBeenLastCalledWith('hackmd:personal', 'plan', 5);
  });

  it('rejects a search without a query or workspace, or with a limit out of range', async () => {
    for (const url of [
      '/v1/search?workspace=local:v1',
      '/v1/search?q=%20&workspace=local:v1',
      '/v1/search?q=plan',
      '/v1/search?q=plan&workspace=local:v1&limit=0',
      '/v1/search?q=plan&workspace=local:v1&limit=51',
      `/v1/search?q=${'a'.repeat(201)}&workspace=local:v1`,
    ]) {
      expect(await get(url), url).toEqual({ status: 400, body: { error: expect.objectContaining({ code: 'invalid_request' }) } });
    }
    expect(notes.search).not.toHaveBeenCalled();
  });

  it('answers 404 for a workspace HackDesk does not have', async () => {
    notes.search.mockResolvedValue(null);
    expect(await get('/v1/search?q=plan&workspace=local:gone')).toEqual({
      status: 404,
      body: { error: expect.objectContaining({ code: 'workspace_not_found' }) },
    });
  });

  it('reads a note by its id in a workspace', async () => {
    const note = { id: 'n 1', workspace: 'local:v1', title: 'Plan', content: '# Plan', cached: false };
    notes.readNote.mockResolvedValue(note);

    await expect(get('/v1/notes/n%201?workspace=local:v1')).resolves.toEqual({ status: 200, body: { note } });
    expect(notes.readNote).toHaveBeenCalledWith('local:v1', 'n 1');
  });

  it('answers 404 for a note the workspace does not have, or a vault file that vanished', async () => {
    notes.readNote.mockResolvedValueOnce(null);
    expect((await get('/v1/notes/n1?workspace=local:v1')).body).toEqual({ error: expect.objectContaining({ code: 'note_not_found' }) });

    notes.readNote.mockRejectedValueOnce(new Error(LOCAL_NOTE_NOT_FOUND_MESSAGE));
    expect(await get('/v1/notes/n1?workspace=local:v1')).toEqual({
      status: 404,
      body: { error: { code: 'note_not_found', message: LOCAL_NOTE_NOT_FOUND_MESSAGE } },
    });
  });

  it('rejects a note request without a workspace or with a malformed id', async () => {
    expect((await get('/v1/notes/n1')).status).toBe(400);
    expect((await get('/v1/notes/%E0%A4%A?workspace=local:v1')).status).toBe(400);
    expect((await get(`/v1/notes/${'a'.repeat(201)}?workspace=local:v1`)).status).toBe(400);
    expect((await get('/v1/notes/a/b?workspace=local:v1')).status).toBe(404);
    expect(notes.readNote).not.toHaveBeenCalled();
  });

  it('reports other read failures as 500 with their message', async () => {
    notes.readNote.mockRejectedValue(new Error('The file is too large to open.'));
    expect(await get('/v1/notes/n1?workspace=local:v1')).toEqual({
      status: 500,
      body: { error: { code: 'failed', message: 'The file is too large to open.' } },
    });
  });
});

describe('agent bridge router: editor', () => {
  const snapshot = { workspace: 'hackmd:personal', tabs: [], activeTab: null };

  it('returns what the window shows', async () => {
    editor.snapshot.mockResolvedValue({ status: 'answered', value: snapshot });
    await expect(get('/v1/editor')).resolves.toEqual({ status: 200, body: snapshot });
  });

  it('answers 409 with no window open and 504 when the window does not answer', async () => {
    editor.snapshot.mockResolvedValueOnce({ status: 'no-window' });
    expect(await get('/v1/editor')).toEqual({ status: 409, body: { error: expect.objectContaining({ code: 'no_window' }) } });
    editor.snapshot.mockResolvedValueOnce({ status: 'timed-out' });
    expect(await get('/v1/editor')).toEqual({ status: 504, body: { error: expect.objectContaining({ code: 'timeout' }) } });
  });

  it('opens a draft from a JSON body', async () => {
    editor.createDraft.mockResolvedValue({ status: 'answered', value: { accepted: true } });

    await expect(postDraft({ content: '# From an agent' })).resolves.toEqual({ status: 201, body: { accepted: true } });
    expect(editor.createDraft).toHaveBeenCalledWith('# From an agent');
    expect((await postDraft({ content: 'x' }, 'application/json; charset=utf-8')).status).toBe(201);
  });

  it('passes on why the window refused the draft', async () => {
    editor.createDraft.mockResolvedValueOnce({ status: 'answered', value: { accepted: false, error: 'Choose a local vault before capturing here.' } });
    expect(await postDraft({ content: '# Draft' })).toEqual({
      status: 409,
      body: { error: { code: 'draft_refused', message: 'Choose a local vault before capturing here.' } },
    });
    editor.createDraft.mockResolvedValueOnce({ status: 'no-window' });
    expect((await postDraft({ content: '# Draft' })).status).toBe(409);
  });

  it('accepts only a JSON body with non-empty text, and only by POST', async () => {
    expect((await postDraft({ content: '# Draft' }, 'text/plain')).status).toBe(415);
    expect((await postDraft('{not json')).status).toBe(400);
    for (const body of [{}, { content: '  \n ' }, { content: 42 }, { content: '# Draft', noteId: 'n1' }]) {
      expect((await postDraft(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await get('/v1/drafts')).status).toBe(405);
    expect((await request({ 'content-type': 'application/json' }, '/v1/editor', 'POST', '{}')).status).toBe(405);
    expect(editor.createDraft).not.toHaveBeenCalled();
  });
});

describe('agent bridge router: proposals', () => {
  const propose = (body: unknown) => request({ 'content-type': 'application/json' }, '/v1/proposals', 'POST', JSON.stringify(body));
  const body = { tabId: 'tab-1', baseContent: '# Plan\n\nold', content: '# Plan\n\nnew' };

  it('offers a proposal to the window and reports it pending, then what the user decided', async () => {
    editor.propose.mockResolvedValue({ status: 'answered', value: { shown: true } });

    await expect(propose(body)).resolves.toEqual({ status: 202, body: { proposalId: 'proposal-1', status: 'pending' } });
    expect(editor.propose).toHaveBeenCalledWith({ proposalId: 'proposal-1', ...body });
    await expect(get('/v1/proposals/proposal-1')).resolves.toEqual({ status: 200, body: { proposalId: 'proposal-1', status: 'pending' } });

    proposals.settle('proposal-1', 'accepted');
    await expect(get('/v1/proposals/proposal-1')).resolves.toEqual({ status: 200, body: { proposalId: 'proposal-1', status: 'accepted' } });
  });

  it('passes on why the window did not show it, and forgets it', async () => {
    for (const [reason, status, code] of [['missing', 404, 'tab_not_found'], ['stale', 409, 'stale'], ['busy', 409, 'proposal_pending']] as const) {
      editor.propose.mockResolvedValueOnce({ status: 'answered', value: { shown: false, reason, error: `${reason} reason` } });
      expect(await propose(body), reason).toEqual({ status, body: { error: { code, message: `${reason} reason` } } });
    }
    editor.propose.mockResolvedValueOnce({ status: 'no-window' });
    expect((await propose(body)).status).toBe(409);
    editor.propose.mockResolvedValueOnce({ status: 'timed-out' });
    expect((await propose(body)).status).toBe(504);

    expect((await get('/v1/proposals/proposal-1')).status).toBe(404);
  });

  it('rejects a proposal without a tab and both texts, or one that changes nothing', async () => {
    for (const invalid of [
      { tabId: 'tab-1', content: 'new' },
      { baseContent: 'old', content: 'new' },
      { tabId: 'tab-1', baseContent: 'same', content: 'same' },
      { ...body, extra: true },
    ]) {
      expect((await propose(invalid)).status, JSON.stringify(invalid)).toBe(400);
    }
    expect((await request({ 'content-type': 'text/plain' }, '/v1/proposals', 'POST', JSON.stringify(body))).status).toBe(415);
    expect((await get('/v1/proposals')).status).toBe(405);
    expect(editor.propose).not.toHaveBeenCalled();
  });

  it('answers 404 for a proposal it does not know', async () => {
    expect(await get('/v1/proposals/unknown')).toEqual({ status: 404, body: { error: expect.objectContaining({ code: 'proposal_not_found' }) } });
  });
});

describe('agent bridge router: plugins', () => {
  const post = (url: string, body?: unknown) => request(
    body ? { 'content-type': 'application/json' } : {}, url, 'POST', body ? JSON.stringify(body) : undefined,
  );

  it('lists the plugins and gives the guide', async () => {
    plugins.list.mockResolvedValue({ plugins: [], off: [], safeMode: null });
    plugins.readGuide.mockResolvedValue('# Guide');
    await expect(get('/v1/plugins')).resolves.toEqual({ status: 200, body: { plugins: [], off: [], safeMode: null } });
    await expect(get('/v1/plugin-guide')).resolves.toEqual({ status: 200, body: { content: '# Guide' } });
  });

  it('gives what a plugin logged', async () => {
    plugins.logs.mockResolvedValueOnce('10:00:00 log   hi').mockRejectedValueOnce(new Error('There is none.'));
    await expect(get('/v1/plugins/me.daily/logs')).resolves.toEqual({ status: 200, body: { message: '10:00:00 log   hi' } });
    expect(plugins.logs).toHaveBeenCalledWith('me.daily');
    expect((await get('/v1/plugins/me.daily/logs')).status).toBe(422);
    expect((await post('/v1/plugins/me.daily/logs')).status).toBe(405);
  });

  it('makes a plugin', async () => {
    plugins.create.mockResolvedValue('Made it.');
    await expect(post('/v1/plugins', { id: 'me.daily' })).resolves.toEqual({ status: 201, body: { message: 'Made it.' } });
    expect(plugins.create).toHaveBeenLastCalledWith('me.daily', { withMain: false });
    expect((await post('/v1/plugins', { id: 'me.daily', with: 'main' })).status).toBe(201);
    expect(plugins.create).toHaveBeenLastCalledWith('me.daily', { withMain: true });
    expect((await post('/v1/plugins', { id: 'me.daily', with: 'ui' })).status).toBe(400);
    expect((await post('/v1/plugins', { id: 'me.daily', more: true })).status).toBe(400);
  });

  it.each([['check', 'check'], ['apply', 'apply'], ['on', 'turnOn'], ['off', 'turnOff'], ['remove', 'remove'], ['rollback', 'rollback']] as const)('runs %s, and says what is wrong', async (path, name) => {
    plugins[name].mockResolvedValueOnce('Done.').mockRejectedValueOnce(new Error('ui.tsx:1:1 No.\nui.tsx:2:1 No.'));
    await expect(post(`/v1/plugins/me%2Edaily/${path}`)).resolves.toEqual({ status: 200, body: { message: 'Done.' } });
    expect(plugins[name]).toHaveBeenCalledWith('me.daily');
    await expect(post(`/v1/plugins/me.daily/${path}`)).resolves.toEqual({
      status: 422, body: { error: { code: 'plugin_failed', message: 'ui.tsx:1:1 No.\nui.tsx:2:1 No.' } },
    });
    expect((await get(`/v1/plugins/me.daily/${path}`)).status).toBe(405);
  });

  it('knows no other command', async () => {
    expect((await get('/v1/plugins/me.daily/explode')).status).toBe(404);
    expect((await post('/v1/plugin-guide')).status).toBe(405);
    expect((await request({}, '/v1/plugins', 'DELETE')).status).toBe(405);
  });
});

describe('agent bridge router: commands', () => {
  const run = (body?: string, contentType = 'application/json') => request({ 'content-type': contentType }, '/v1/commands/me.daily%2Eadd', 'POST', body);

  it('lists the commands', async () => {
    commands.list.mockResolvedValue([{ id: 'me.daily.add', title: 'Add', plugin: 'Daily', when: undefined, args: undefined }]);
    await expect(get('/v1/commands')).resolves.toEqual({ status: 200, body: { commands: [{ id: 'me.daily.add', title: 'Add', plugin: 'Daily' }] } });
  });

  it('runs one, and says what is wrong', async () => {
    commands.run.mockResolvedValue('Added.');
    await expect(run('{"args":{"text":"a"}}')).resolves.toEqual({ status: 200, body: { result: 'Added.' } });
    await expect(run()).resolves.toMatchObject({ status: 200 });
    await expect(run('{}')).resolves.toMatchObject({ status: 200 });
    expect(commands.run.mock.calls).toEqual([['me.daily.add', { text: 'a' }], ['me.daily.add', {}], ['me.daily.add', {}]]);
    commands.run.mockRejectedValue(new Error('It needs text.'));
    await expect(run('{}')).resolves.toEqual({ status: 422, body: { error: { code: 'command_failed', message: 'It needs text.' } } });
  });

  it('refuses another body or method', async () => {
    expect((await run('{"args":["a"]}')).status).toBe(400);
    expect((await run('{"text":"a"}')).status).toBe(400);
    expect((await run('{}', 'text/plain')).status).toBe(415);
    expect((await get('/v1/commands/me.daily.add')).status).toBe(405);
    expect((await request({}, '/v1/commands', 'POST')).status).toBe(405);
    expect(commands.run).not.toHaveBeenCalled();
  });
});
