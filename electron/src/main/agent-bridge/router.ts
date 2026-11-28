import { timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';

import { LOCAL_NOTE_NOT_FOUND_MESSAGE } from '../../../../src/lib/note-errors';
import { MAX_NOTE_SEARCH_QUERY_LENGTH } from '../../../../src/lib/note-index';
import { MAX_AGENT_NOTE_LENGTH, type AgentDraftResult, type AgentEditorSnapshot } from '../../../../src/lib/agent-bridge';
import type { AgentBridgeNotes } from './notes';

export const AGENT_BRIDGE_API_VERSION = 1;

export type AgentBridgeRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  /** The request body as text; empty for a GET. */
  body?: string;
};

export type AgentBridgeResponse = {
  status: number;
  body: unknown;
};

/** The running bridge's address and token, which every request is checked against. */
export type AgentBridgeContext = {
  port: number;
  token: string;
};

export type AgentBridgeStatus = {
  app: 'HackDesk';
  version: string;
  apiVersion: typeof AGENT_BRIDGE_API_VERSION;
};

/** What the HackDesk window answered, or why it could not. */
export type AgentBridgeWindowResult<T> =
  | { status: 'answered'; value: T }
  | { status: 'no-window' }
  | { status: 'timed-out' };

export type AgentBridgeEditor = {
  snapshot(): Promise<AgentBridgeWindowResult<AgentEditorSnapshot>>;
  createDraft(content: string): Promise<AgentBridgeWindowResult<AgentDraftResult>>;
};

export type AgentBridgeDependencies = {
  getStatus: () => AgentBridgeStatus;
  notes: AgentBridgeNotes;
  editor: AgentBridgeEditor;
};

const workspaceSchema = z.string().min(1).max(300);
const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(MAX_NOTE_SEARCH_QUERY_LENGTH),
  workspace: workspaceSchema,
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
const noteQuerySchema = z.object({ workspace: workspaceSchema });
const noteIdSchema = z.string().min(1).max(200);
const draftBodySchema = z.strictObject({
  content: z.string().max(MAX_AGENT_NOTE_LENGTH).refine(content => content.trim().length > 0, 'Write something for the draft.'),
});
const NOTE_PATH = /^\/v1\/notes\/([^/]+)$/;

function errorResponse(status: number, code: string, message: string): AgentBridgeResponse {
  return { status, body: { error: { code, message } } };
}

const workspaceNotFound = () => errorResponse(404, 'workspace_not_found', 'HackDesk has no such workspace. List them with GET /v1/workspaces.');

function tokensMatch(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Refuses anything a browser could send before looking at the token: browsers add `Origin`,
 * `Sec-Fetch-Site` or `Sec-Fetch-Dest`, and a DNS-rebound page arrives with its own `Host`. So no web
 * page can use the API, even one that somehow holds the token. `Sec-Fetch-Mode` alone is allowed:
 * Node's own `fetch` sends it, and agents' scripts use that.
 */
export function rejectAgentBridgeRequest(request: AgentBridgeRequest, context: AgentBridgeContext): AgentBridgeResponse | null {
  const { headers } = request;
  if (headers.origin !== undefined || headers['sec-fetch-site'] !== undefined || headers['sec-fetch-dest'] !== undefined) {
    return errorResponse(403, 'browser_request', 'HackDesk does not accept requests from web pages.');
  }
  if (headers.host !== `127.0.0.1:${context.port}` && headers.host !== `localhost:${context.port}`) {
    return errorResponse(403, 'wrong_host', 'Connect to HackDesk at 127.0.0.1.');
  }
  const match = /^Bearer (\S+)$/.exec(headers.authorization ?? '');
  if (!match || !tokensMatch(match[1], context.token)) {
    return errorResponse(401, 'unauthorized', 'Send the token from agent-bridge.json as a Bearer token.');
  }
  return null;
}

function parseQuery<T extends z.ZodType>(schema: T, params: URLSearchParams): z.infer<T> | AgentBridgeResponse {
  const result = schema.safeParse(Object.fromEntries(params));
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  return errorResponse(400, 'invalid_request', `${issue?.path.join('.') || 'query'}: ${issue?.message ?? 'invalid'}`);
}

function isResponse(value: unknown): value is AgentBridgeResponse {
  return typeof value === 'object' && value !== null && 'status' in value && 'body' in value;
}

function parseJsonBody<T extends z.ZodType>(schema: T, request: AgentBridgeRequest): z.infer<T> | AgentBridgeResponse {
  // A JSON content type is also something no web page can send without a CORS preflight.
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    return errorResponse(415, 'unsupported_media_type', 'Send the body as application/json.');
  }
  let value: unknown;
  try {
    value = JSON.parse(request.body ?? '');
  } catch {
    return errorResponse(400, 'invalid_request', 'The body is not valid JSON.');
  }
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  return errorResponse(400, 'invalid_request', `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}`);
}

/** The answer for a request the window could not take: none open, or it did not answer in time. */
function windowUnavailable(result: { status: 'no-window' | 'timed-out' }) {
  return result.status === 'no-window'
    ? errorResponse(409, 'no_window', 'Open a HackDesk window, then try again.')
    : errorResponse(504, 'timeout', 'The HackDesk window did not answer in time.');
}

const METHODS: Record<string, string> = { '/v1/drafts': 'POST' };

async function route(request: AgentBridgeRequest, pathname: string, params: URLSearchParams, { getStatus, notes, editor }: AgentBridgeDependencies): Promise<AgentBridgeResponse> {
  if (pathname === '/v1/status') return { status: 200, body: getStatus() };

  if (pathname === '/v1/editor') {
    const result = await editor.snapshot();
    return result.status === 'answered' ? { status: 200, body: result.value } : windowUnavailable(result);
  }

  if (pathname === '/v1/drafts') {
    const body = parseJsonBody(draftBodySchema, request);
    if (isResponse(body)) return body;
    const result = await editor.createDraft(body.content);
    if (result.status !== 'answered') return windowUnavailable(result);
    return result.value.accepted
      ? { status: 201, body: { accepted: true } }
      : errorResponse(409, 'draft_refused', result.value.error);
  }

  if (pathname === '/v1/workspaces') return { status: 200, body: { workspaces: await notes.listWorkspaces() } };

  if (pathname === '/v1/search') {
    const query = parseQuery(searchQuerySchema, params);
    if (isResponse(query)) return query;
    const result = await notes.search(query.workspace, query.q, query.limit);
    return result ? { status: 200, body: result } : workspaceNotFound();
  }

  const notePath = NOTE_PATH.exec(pathname);
  if (notePath) {
    const query = parseQuery(noteQuerySchema, params);
    if (isResponse(query)) return query;
    const noteId = noteIdSchema.safeParse(decodeURIComponent(notePath[1]));
    if (!noteId.success) return errorResponse(400, 'invalid_request', 'Give a note id from search results.');
    const note = await notes.readNote(query.workspace, noteId.data);
    return note
      ? { status: 200, body: { note } }
      : errorResponse(404, 'note_not_found', 'This workspace has no note with that id that HackDesk can read.');
  }

  return errorResponse(404, 'not_found', `HackDesk has no ${pathname} endpoint.`);
}

export async function handleAgentBridgeRequest(
  request: AgentBridgeRequest,
  context: AgentBridgeContext,
  dependencies: AgentBridgeDependencies,
): Promise<AgentBridgeResponse> {
  const rejection = rejectAgentBridgeRequest(request, context);
  if (rejection) return rejection;

  let url: URL;
  try {
    url = new URL(request.url, 'http://127.0.0.1');
  } catch {
    return errorResponse(400, 'invalid_request', 'The request URL is not valid.');
  }
  const method = METHODS[url.pathname] ?? 'GET';
  if (request.method !== method) return errorResponse(405, 'method_not_allowed', `Use ${method} for ${url.pathname}.`);
  try {
    return await route(request, url.pathname, url.searchParams, dependencies);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'HackDesk could not answer.';
    if (message === LOCAL_NOTE_NOT_FOUND_MESSAGE) return errorResponse(404, 'note_not_found', message);
    if (error instanceof URIError) return errorResponse(400, 'invalid_request', 'The note id is not valid.');
    return errorResponse(500, 'failed', message);
  }
}
