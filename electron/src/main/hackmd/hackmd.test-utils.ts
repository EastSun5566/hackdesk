import { vi } from 'vitest';

import type { NoteIdentity } from '../../../../src/core/documents/document-key';
import { createHackmdNotes } from '../../../../plugins/hackdesk.hackmd/notes';
import { createHackmd } from './hackmd';
import type { HackmdRequestSettings } from './request';

export const noteRef = (id: string, workspace: string | null = null): NoteIdentity => ({ provider: 'hackmd', workspace, id });

type FetchCall = {
  url: string;
  init: RequestInit;
};

export function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

export function textResponse(body: string, init: ResponseInit = {}) {
  return new Response(init.status === 204 ? null : body, init);
}

export function createFetchMock(responses: Response[]) {
  const calls: FetchCall[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    const response = responses.shift();

    if (!response) {
      throw new Error('Unexpected fetch call.');
    }

    return response;
  }) as unknown as typeof fetch;

  return { calls, fetcher };
}

/** HackMD as HackDesk has it, with the notes of `hackdesk.hackmd`. */
export function startHackmd(settings: HackmdRequestSettings) {
  const hackmd = createHackmd(settings);
  return { ...hackmd, notes: createHackmdNotes(hackmd.api.request, hackmd.api.cache) };
}

/** HackMD, answering with `responses` in order. */
export function createTestHackmd(responses: Response[]) {
  const mock = createFetchMock(responses);
  const hackmd = startHackmd({
    baseUrl: 'https://api.test/v1',
    timeoutMs: 1000,
    fetcher: mock.fetcher,
    readToken: async () => 'test-token',
  });

  return { ...mock, hackmd };
}
