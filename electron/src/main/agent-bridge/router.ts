import { timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

import type { CliAnswer, CliInput } from './cli';

type AgentBridgeRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body?: Buffer<ArrayBuffer>;
};

export type AgentBridgeResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Sends what comes, instead of `body`, until `signal` ends. */
  follow?: CliAnswer['follow'];
};

/** The running bridge's address and token, which every request is checked against. */
type AgentBridgeContext = {
  port: number;
  token: string;
};

export type AgentBridgeDependencies = {
  run: (input: CliInput) => Promise<CliAnswer>;
};

/** What to run now instead of the API that RFC 0002 replaced, by the start of its paths. */
const REPLACED: [path: string, command: string][] = [
  ['/v1/search', 'hackdesk search <text>'],
  ['/v1/notes', 'hackdesk read <uri>'],
  ['/v1/commands', 'hackdesk commands'],
  ['/v1/plugin', 'hackdesk plugin'],
  ['/v1/drafts', 'hackdesk help'],
  ['/v1/proposals', 'hackdesk help'],
  ['/v1/', 'hackdesk state'],
];

/** `code` is for programs, which read errors of the replaced API as JSON; the hackdesk command prints the message. */
export function errorResponse(url: string, status: number, code: string, message: string): AgentBridgeResponse {
  return url.startsWith('/v1/')
    ? { status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: { code, message } }) }
    : { status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: `${message}\n` };
}

function tokensMatch(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Refuses anything a browser could send before looking at the token: browsers add `Origin`,
 * `Sec-Fetch-Site` or `Sec-Fetch-Dest`, and a DNS-rebound page arrives with its own `Host`. So a page
 * in a browser that sends Fetch Metadata (every current engine) cannot use the bridge, even one that
 * somehow holds the token; an older browser's page still lacks the token, which only this user can
 * read. `Sec-Fetch-Mode` alone is allowed: Node's own `fetch` sends it.
 */
function reject({ headers, url }: AgentBridgeRequest, context: AgentBridgeContext) {
  if (headers.origin !== undefined || headers['sec-fetch-site'] !== undefined || headers['sec-fetch-dest'] !== undefined) {
    return errorResponse(url, 403, 'browser_request', 'HackDesk does not accept requests from web pages.');
  }
  if (headers.host !== `127.0.0.1:${context.port}` && headers.host !== `localhost:${context.port}`) {
    return errorResponse(url, 403, 'wrong_host', 'Connect to HackDesk at 127.0.0.1.');
  }
  const match = /^Bearer (\S+)$/.exec(headers.authorization ?? '');
  if (!match || !tokensMatch(match[1], context.token)) {
    return errorResponse(url, 401, 'unauthorized', 'HackDesk has a new token. Try again.');
  }
  return null;
}

/** The arguments and standard input, as fields of a form: that keeps every character, and curl can send it. */
async function readInput({ headers, body }: AgentBridgeRequest): Promise<CliInput | null> {
  const contentType = headers['content-type'] ?? '';
  // One without fields, as for `hackdesk` alone, has no parts to read.
  const canFollow = headers['hackdesk-follow'] === undefined ? {} : { canFollow: true };
  if (!contentType) return { args: [], ...canFollow };
  try {
    const form = await new Response(body, { headers: { 'content-type': contentType } }).formData();
    const args = form.getAll('arg');
    const stdin = form.get('stdin');
    if (args.some((arg) => typeof arg !== 'string') || (stdin !== null && typeof stdin !== 'string')) return null;
    return { args: args as string[], ...canFollow, ...(stdin === null ? {} : { stdin: stdin as string }) };
  } catch {
    return null;
  }
}

/** Answers the hackdesk command (RFC 0002, How it works). */
export async function handleAgentBridgeRequest(
  request: AgentBridgeRequest,
  context: AgentBridgeContext,
  { run }: AgentBridgeDependencies,
): Promise<AgentBridgeResponse> {
  const { method, url } = request;
  const rejection = reject(request, context);
  if (rejection) return rejection;

  const now = REPLACED.find(([path]) => url.startsWith(path))?.[1];
  if (now) {
    return errorResponse(url, 410, 'gone', `This way to use HackDesk is gone. Run: ${now}. If the hackdesk command says this, it is an old copy: `
      + 'ask the user to choose Update Command in HackDesk, in Settings → AI → Agent access.');
  }
  if (url !== '/run') return errorResponse(url, 404, 'not_found', 'HackDesk has only /run. Use the hackdesk command.');
  if (method !== 'POST') return errorResponse(url, 405, 'method_not_allowed', 'Use POST.');
  const input = await readInput(request);
  if (!input) return errorResponse(url, 400, 'invalid_request', 'HackDesk could not read the arguments.');
  const { exit, output, needsStdin, follow } = await run(input);
  return {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'hackdesk-exit': String(exit), ...(needsStdin ? { 'hackdesk-stdin': '1' } : {}), ...(follow ? { 'hackdesk-follow': '1' } : {}) },
    body: output,
    follow,
  };
}
