import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CliAnswer, CliInput } from './cli';
import { handleAgentBridgeRequest } from './router';

const run = vi.fn<(input: CliInput) => Promise<CliAnswer>>();

async function send(url = '/run', { headers = {}, method = 'POST', form = new FormData(), body }: { headers?: Record<string, string>; method?: string; form?: FormData; body?: string } = {}) {
  const sent = new Response(body ?? form);
  return handleAgentBridgeRequest({
    method,
    url,
    headers: { host: '127.0.0.1:4100', authorization: 'Bearer secret-token', 'content-type': sent.headers.get('content-type')!, ...headers },
    body: Buffer.from(await sent.arrayBuffer()),
  }, { port: 4100, token: 'secret-token' }, { run });
}

beforeEach(() => {
  run.mockReset();
  run.mockResolvedValue({ exit: 0, output: 'Done.\n' });
});

describe('who may use the bridge', () => {
  it.each([
    ['no token', { authorization: '' }, 401],
    ['a wrong token', { authorization: 'Bearer wrong' }, 401],
    ['another scheme', { authorization: 'Basic secret-token' }, 401],
    ['an origin', { origin: 'null' }, 403],
    ['a site', { 'sec-fetch-site': 'same-origin' }, 403],
    ['a destination', { 'sec-fetch-dest': 'empty' }, 403],
    ['another host', { host: 'evil.example:4100' }, 403],
    ['another port', { host: '127.0.0.1:80' }, 403],
  ])('refuses %s', async (_name, headers, status) => {
    expect(await send('/run', { headers })).toMatchObject({ status, body: expect.stringMatching(/\.\n$/) as string });
    expect((await send('/v1/status', { headers })).status).toBe(status);
    expect(run).not.toHaveBeenCalled();
  });

  it('takes localhost, and the fetch of Node', async () => {
    expect((await send('/run', { headers: { host: 'localhost:4100', 'sec-fetch-mode': 'cors' } })).status).toBe(200);
  });
});

describe('/run', () => {
  it('runs the arguments, each character as it is', async () => {
    const form = new FormData();
    const args = ['edit', '', '--old', 'two\nlines "週報"', '--flag'];
    for (const arg of args) form.append('arg', arg);
    expect(await send('/run', { form })).toEqual({ status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'hackdesk-exit': '0' }, body: 'Done.\n' });
    form.append('stdin', '');
    await send('/run', { form });
    expect(run.mock.calls.map(([{ args: given, stdin }]) => [given.map((arg) => arg.replaceAll('\r\n', '\n')), stdin])).toEqual([[args, undefined], [args, '']]);
  });

  it('says how it ended, and when it needs standard input', async () => {
    run.mockResolvedValueOnce({ exit: 2, output: 'No.\n' }).mockResolvedValueOnce({ exit: 1, output: '', needsStdin: true });
    expect(await send()).toMatchObject({ status: 200, headers: { 'hackdesk-exit': '2' }, body: 'No.\n' });
    expect((await send()).headers).toMatchObject({ 'hackdesk-exit': '1', 'hackdesk-stdin': '1' });
  });

  it('refuses what is not from the hackdesk command', async () => {
    expect(await send('/run', { method: 'GET' })).toMatchObject({ status: 405 });
    expect(await send('/run', { body: '{"args":[]}' })).toMatchObject({ status: 400 });
    const form = new FormData();
    form.append('arg', new Blob(['x']), 'file.txt');
    expect(await send('/run', { form })).toMatchObject({ status: 400 });
    expect(await send('/other')).toMatchObject({ status: 404 });
    expect(run).not.toHaveBeenCalled();
  });
});

it.each([
  ['/v1/status', 'hackdesk state'], ['/v1/editor', 'hackdesk state'], ['/v1/workspaces', 'hackdesk state'], ['/v1/search?q=a&workspace=b', 'hackdesk search <text>'],
  ['/v1/notes/n1?workspace=b', 'hackdesk read <uri>'], ['/v1/commands/a.b', 'hackdesk commands'], ['/v1/plugins/a.b/apply', 'hackdesk plugin'], ['/v1/plugin-guide', 'hackdesk plugin'],
  ['/v1/drafts', 'hackdesk help'], ['/v1/proposals/p1', 'hackdesk help'],
])('says what to run instead of %s', async (url, command) => {
  const { status, headers, body } = await send(url, { method: 'GET' });
  expect({ status, type: headers['content-type'] }).toEqual({ status: 410, type: 'application/json; charset=utf-8' });
  // The old command prints the message.
  expect((JSON.parse(body) as { error: { message: string } }).error.message).toMatch(new RegExp(`Run: ${command}\\. .*Update Command`));
});
