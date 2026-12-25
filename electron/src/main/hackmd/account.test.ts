import { describe, expect, it, vi } from 'vitest';

import { mapTeam, mapUser } from './account';
import { createHackmd } from './hackmd';
import { createFetchMock, createTestHackmd, jsonResponse } from './hackmd.test-utils';

describe('HackMD account', () => {
  it('maps swagger Team and User fields', () => {
    expect(mapTeam({
      id: 'team-id',
      ownerId: 'owner-id',
      name: 'Engineering',
      logo: 'https://cdn.test/logo.png',
      path: 'engineering',
      description: 'Product engineering',
      visibility: 'public',
      upgraded: true,
      createdAt: 1_700_000_000,
    })).toEqual({
      id: 'team-id',
      ownerId: 'owner-id',
      name: 'Engineering',
      logo: 'https://cdn.test/logo.png',
      path: 'engineering',
      description: 'Product engineering',
      visibility: 'public',
      upgraded: true,
      createdAtMillis: 1_700_000_000_000,
    });

    expect(mapUser({
      id: 'user-id',
      email: 'user@example.com',
      name: 'Michael',
      userPath: 'michael',
      photo: 'https://cdn.test/me.png',
      upgraded: true,
      teams: [{ id: 'team-id', path: 'engineering', name: 'Engineering' }],
    })).toMatchObject({
      id: 'user-id',
      email: 'user@example.com',
      name: 'Michael',
      username: 'michael',
      photo: 'https://cdn.test/me.png',
      upgraded: true,
      teams: [{ id: 'team-id', path: 'engineering', name: 'Engineering' }],
    });
  });

  it('gives the account and its teams, or the last ones without a connection', async () => {
    const { calls, hackmd: { account } } = createTestHackmd([jsonResponse({ id: 'u1', userPath: 'ada' }), jsonResponse([{ id: 't1', path: 'design' }])]);

    expect(await account.getCurrentUser()).toMatchObject({ source: 'remote', data: { username: 'ada' } });
    expect(await account.listTeams()).toMatchObject({ source: 'remote', data: [{ path: 'design', name: 'design' }] });
    expect(calls.map(({ url }) => url)).toEqual(['https://api.test/v1/me', 'https://api.test/v1/teams']);
    // No more answers.
    expect(await account.getCurrentUser()).toMatchObject({ source: 'error', data: { username: 'ada' } });
    expect(await account.listTeams()).toMatchObject({ source: 'error', data: [{ path: 'design' }] });
  });

  it('validates a token without reading the stored token', async () => {
    const mock = createFetchMock([
      jsonResponse({
        id: 'user-id',
        name: 'Michael',
        userPath: 'michael',
        photo: '',
        email: 'michael@example.com',
        teams: [],
      }),
    ]);
    const readToken = vi.fn(async () => 'stored-token');
    const hackmd = createHackmd({
      baseUrl: 'https://api.test/v1',
      timeoutMs: 1000,
      fetcher: mock.fetcher,
      readToken,
    });

    const user = await hackmd.account.validateToken(' pasted-token ');

    expect(readToken).not.toHaveBeenCalled();
    expect(mock.calls[0].url).toBe('https://api.test/v1/me');
    expect(mock.calls[0].init.headers).toMatchObject({ Authorization: 'Bearer pasted-token' });
    expect(user).toMatchObject({ id: 'user-id', username: 'michael' });
  });
});
