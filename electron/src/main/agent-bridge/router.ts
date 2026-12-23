import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';

import { LOCAL_NOTE_NOT_FOUND_MESSAGE } from '../../../../src/lib/note-errors';
import { MAX_NOTE_SEARCH_QUERY_LENGTH } from '../../../../src/lib/note-index';
import {
  MAX_AGENT_NOTE_LENGTH,
  type AgentDraftResult,
  type AgentEditorSnapshot,
  type AgentProposalInput,
  type AgentProposalRefusal,
  type AgentProposalShown,
} from '../../../../src/lib/agent-bridge';
import type { AgentCommands } from './commands';
import type { AgentBridgeNotes } from './notes';
import type { AgentProposals } from './proposals';
import type { PluginCommands } from '../plugins/plugin-commands';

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
  propose(input: AgentProposalInput): Promise<AgentBridgeWindowResult<AgentProposalShown>>;
};

export type AgentBridgeDependencies = {
  getStatus: () => AgentBridgeStatus;
  notes: AgentBridgeNotes;
  editor: AgentBridgeEditor;
  proposals: AgentProposals;
  plugins?: PluginCommands;
  commands?: AgentCommands;
  createId?: () => string;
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
const proposalBodySchema = z.strictObject({
  tabId: z.string().min(1).max(200),
  baseContent: z.string().max(MAX_AGENT_NOTE_LENGTH),
  content: z.string().max(MAX_AGENT_NOTE_LENGTH),
}).refine(body => body.content !== body.baseContent, { message: 'The proposed text is the same as the current text.', path: ['content'] });
const newPluginBodySchema = z.strictObject({ id: z.string().min(1).max(200), with: z.literal('main').optional() });
const PLUGIN_PATH = /^\/v1\/plugins\/([^/]+)\/(check|apply|on|off|remove|rollback|logs)$/;
const PLUGIN_COMMANDS = { check: 'check', apply: 'apply', on: 'turnOn', off: 'turnOff', remove: 'remove', rollback: 'rollback', logs: 'logs' } as const;
const runBodySchema = z.strictObject({ args: z.record(z.string(), z.unknown()).default({}) });
const COMMAND_PATH = /^\/v1\/commands\/([^/]+)$/;
const PROPOSAL_PATH = /^\/v1\/proposals\/([^/]+)$/;
const PROPOSAL_REFUSALS: Record<AgentProposalRefusal, { status: number; code: string }> = {
  missing: { status: 404, code: 'tab_not_found' },
  stale: { status: 409, code: 'stale' },
  busy: { status: 409, code: 'proposal_pending' },
};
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
 * `Sec-Fetch-Site` or `Sec-Fetch-Dest`, and a DNS-rebound page arrives with its own `Host`. So a page
 * in a browser that sends Fetch Metadata (every current engine) cannot use the API, even one that
 * somehow holds the token; an older browser's page still lacks the token, which only this user can
 * read. `Sec-Fetch-Mode` alone is allowed: Node's own `fetch` sends it, and agents' scripts use that.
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

const METHODS: Record<string, string> = { '/v1/drafts': 'POST', '/v1/proposals': 'POST', '/v1/plugins': 'GET or POST' };
function methodFor(pathname: string) {
  const posts = COMMAND_PATH.test(pathname) || (PLUGIN_PATH.test(pathname) && !pathname.endsWith('/logs'));
  return METHODS[pathname] ?? (posts ? 'POST' : 'GET');
}

/** Runs a command about plugins. What it fails with is for the agent: what to fix, or what the user said. */
async function runPluginCommand(work: () => Promise<string>, status = 200): Promise<AgentBridgeResponse> {
  try {
    return { status, body: { message: await work() } };
  } catch (error) {
    return errorResponse(422, 'plugin_failed', error instanceof Error ? error.message : String(error));
  }
}

async function routePlugins(request: AgentBridgeRequest, pathname: string, plugins: PluginCommands) {
  if (pathname === '/v1/plugin-guide') return { status: 200, body: { content: await plugins.readGuide() } };
  if (pathname === '/v1/plugins') {
    if (request.method === 'GET') return { status: 200, body: await plugins.list() };
    const body = parseJsonBody(newPluginBodySchema, request);
    return isResponse(body) ? body : runPluginCommand(() => plugins.create(body.id, { withMain: body.with === 'main' }), 201);
  }
  const [, id, command] = PLUGIN_PATH.exec(pathname) ?? [];
  if (!id) return null;
  return runPluginCommand(() => plugins[PLUGIN_COMMANDS[command as keyof typeof PLUGIN_COMMANDS]](decodeURIComponent(id)));
}

async function route(request: AgentBridgeRequest, pathname: string, params: URLSearchParams, {
  getStatus,
  notes,
  editor,
  proposals,
  plugins,
  commands,
  createId = randomUUID,
}: AgentBridgeDependencies): Promise<AgentBridgeResponse> {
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

  if (pathname === '/v1/proposals') {
    const body = parseJsonBody(proposalBodySchema, request);
    if (isResponse(body)) return body;
    const proposalId = createId();
    // Recorded first, so a decision can never arrive for a proposal not known yet.
    proposals.add(proposalId);
    const result = await editor.propose({ proposalId, ...body });
    if (result.status !== 'answered') {
      proposals.remove(proposalId);
      return windowUnavailable(result);
    }
    const shown = result.value;
    if (shown.shown) return { status: 202, body: { proposalId, status: 'pending' } };
    proposals.remove(proposalId);
    const refusal = PROPOSAL_REFUSALS[shown.reason];
    return errorResponse(refusal.status, refusal.code, shown.error);
  }

  const proposalPath = PROPOSAL_PATH.exec(pathname);
  if (proposalPath) {
    const proposalId = decodeURIComponent(proposalPath[1]);
    const status = proposals.status(proposalId);
    return status
      ? { status: 200, body: { proposalId, status } }
      : errorResponse(404, 'proposal_not_found', 'HackDesk has no proposal with that id; it may be too old.');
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

  if (commands && pathname === '/v1/commands') return { status: 200, body: { commands: await commands.list() } };

  const commandPath = commands && COMMAND_PATH.exec(pathname);
  if (commandPath) {
    const body = request.body ? parseJsonBody(runBodySchema, request) : { args: {} };
    if (isResponse(body)) return body;
    const commandId = decodeURIComponent(commandPath[1]);
    try {
      return { status: 200, body: { result: await commands.run(commandId, body.args) } };
    } catch (error) {
      return errorResponse(422, 'command_failed', error instanceof Error ? error.message : String(error));
    }
  }

  const answer = plugins && await routePlugins(request, pathname, plugins);
  if (answer) return answer;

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
  const method = methodFor(url.pathname);
  if (!method.split(' or ').includes(request.method)) return errorResponse(405, 'method_not_allowed', `Use ${method} for ${url.pathname}.`);
  try {
    return await route(request, url.pathname, url.searchParams, dependencies);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'HackDesk could not answer.';
    if (message === LOCAL_NOTE_NOT_FOUND_MESSAGE) return errorResponse(404, 'note_not_found', message);
    if (error instanceof URIError) return errorResponse(400, 'invalid_request', 'The note id is not valid.');
    return errorResponse(500, 'failed', message);
  }
}
