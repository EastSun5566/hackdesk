import { Readable, Writable } from 'node:stream';

import {
  client,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
  type InitializeResponse,
  type NewSessionResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SystemPrompt,
} from '@agentclientprotocol/sdk';

import type { AiModel } from '../../../../src/lib/ai';
import type { AcpStart } from './acp-agents';
import { createStderrTail, onCliGone, spawnCli, terminate } from './cli-process';
import { AiTurnCancelledError, cliArgs, type AiProviderAdapter, type ProviderLaunch, type ProviderProbe, type ProviderTurn } from './provider-types';

export type AcpAgentOptions = {
  title: string;
  start: (launch: ProviderLaunch) => Promise<AcpStart>;
  signInCommand: string;
  appVersion: string;
};

type Session = { id: string; agent: InitializeResponse; response: NewSessionResponse };

const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
/** Thinking still sends updates, so this long without any output means the agent is stuck. */
const STALL_TIMEOUT_MS = 120_000;
const PROBE_STALL_TIMEOUT_MS = 60_000;
/** How long an answered agent may take to forget its session before it is stopped anyway. */
const CLEANUP_TIMEOUT_MS = 3_000;
/** The pipes close a moment before the exit that explains why. */
const EXIT_REASON_TIMEOUT_MS = 1_500;
const AUTH_REQUIRED = -32000;

const STOP_MESSAGES: Record<string, string> = {
  max_tokens: 'stopped before the answer was complete because it reached its length limit.',
  max_turn_requests: 'stopped before the answer was complete because it reached its request limit.',
  refusal: 'declined to answer.',
};

class AcpSignInRequiredError extends Error {}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

/** Agents run with their tools off, so whatever one still asks to do is turned down. */
export function declinePermission(request: Pick<RequestPermissionRequest, 'options'>): RequestPermissionResponse {
  const reject = request.options.find(option => option.kind === 'reject_once');
  return { outcome: reject ? { outcome: 'selected', optionId: reject.optionId } : { outcome: 'cancelled' } };
}

function selectOption(response: Pick<NewSessionResponse, 'configOptions'>, category: 'model' | 'mode') {
  const option = response.configOptions?.find(item => item.category === category && item.type === 'select');
  return option?.type === 'select' ? option : null;
}

export function parseAcpModels(response: Pick<NewSessionResponse, 'configOptions'>): AiModel[] {
  const option = selectOption(response, 'model');
  if (!option) return [];
  return option.options
    .flatMap(item => ('options' in item ? item.options : [item]))
    .map(item => ({ id: item.value, label: item.name, isDefault: item.value === option.currentValue }));
}

/** The agent's way to take instructions for a whole session, or null when it has none. */
function sessionSystemPrompt(agent: InitializeResponse, system: string): SystemPrompt | null {
  const capability = agent.agentCapabilities?.sessionCapabilities?.systemPrompt;
  if (!capability) return null;
  return { mode: capability.mode?.override ? 'override' : 'append', content: [{ type: 'text', text: system }] };
}

export function createAcpProvider({ title, start, signInCommand, appVersion }: AcpAgentOptions): AiProviderAdapter {
  const running = new Set<() => void>();

  function describeError(error: unknown) {
    if (!(error instanceof RequestError)) return error instanceof Error ? error : new Error(String(error));
    if (error.code === AUTH_REQUIRED) return new AcpSignInRequiredError(`Run \`${signInCommand}\` in a terminal to sign in, then try again.`);
    // "Internal error" alone explains nothing; agents put the reason beside it.
    const data = error.data as { details?: unknown; message?: unknown } | null | undefined;
    const details = [data?.details, data?.message].find(value => typeof value === 'string' && value.trim());
    return new Error(typeof details === 'string' ? details : error.message);
  }

  /** One process and one session for one piece of work; nothing stays running afterwards. */
  async function withSession<T>(
    launch: ProviderLaunch,
    options: { system?: string; signal?: AbortSignal; stallTimeoutMs: number; onText?: (text: string) => void },
    work: (session: Session, request: ReturnType<typeof connect>['agent']) => Promise<T>,
  ): Promise<T> {
    const { args, env, mode, minVersion } = await start(launch);
    if (options.signal?.aborted) throw new AiTurnCancelledError();
    const child = spawnCli(launch.executable, cliArgs(launch, args), { cwd: launch.cwd, env: { ...launch.env, ...env } });
    const stderr = createStderrTail();
    let session: Session | null = null;
    let settled = false;
    let finished = false;
    let fail: (error: Error) => void = () => undefined;
    const failure = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });
    // It may be rejected after the work is done, when nothing waits for it any more.
    failure.catch(() => undefined);

    child.stdin.on('error', () => undefined);
    child.stdout.on('error', () => undefined);
    child.on('error', error => fail(new Error(`${title} could not start: ${error.message}`)));
    onCliGone(child, code => fail(new Error(stderr.text || `${title} exited with status ${code ?? 'unknown'}.`)));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => stderr.push(chunk));

    const connection = connect(child, {
      onText: (sessionId, text) => {
        if (!settled && sessionId === session?.id) options.onText?.(text);
      },
      // What it says around a tool is not the answer, and a declined tool can end the turn as if it were complete.
      onToolUse: () => fail(new Error(`${title} tried to use a tool, so HackDesk discarded its answer. Try again.`)),
    });
    const stop = () => {
      running.delete(stop);
      connection.close();
      child.stdin.end();
      terminate(child);
    };
    running.add(stop);

    let stallTimer: NodeJS.Timeout | undefined;
    const watchForStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => fail(new Error(`${title} stopped responding. Try again, or check it in a terminal.`)), options.stallTimeoutMs);
    };
    watchForStall();
    child.stdout.on('data', watchForStall);
    const abort = () => fail(new AiTurnCancelledError());
    options.signal?.addEventListener('abort', abort, { once: true });

    const run = async () => {
      const agent = await connection.agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION,
        clientInfo: { name: 'hackdesk', title: 'HackDesk', version: appVersion },
        // No files, terminal or forms: an agent has only what it brings itself.
        clientCapabilities: {},
      });
      if (agent.protocolVersion !== PROTOCOL_VERSION) {
        throw new Error(`${title} uses a version of the Agent Client Protocol that HackDesk does not support.`);
      }
      if (minVersion && (agent.agentInfo?.version ?? '').localeCompare(minVersion, 'en', { numeric: true }) < 0) {
        throw new Error(`HackDesk needs ${title} ${minVersion} or later. Update ${title}, then try again.`);
      }
      const systemPrompt = options.system ? sessionSystemPrompt(agent, options.system) : null;
      const response = await connection.agent.request(methods.agent.session.new, {
        cwd: launch.cwd,
        mcpServers: [],
        ...(systemPrompt ? { systemPrompt } : {}),
      });
      session = { id: response.sessionId, agent, response };
      if (mode && selectOption(response, 'mode')?.currentValue !== mode) {
        throw new Error(`HackDesk could not turn off ${title}'s tools. Update ${title}, then try again.`);
      }
      const result = await work(session, connection.agent);
      finished = true;
      return result;
    };

    try {
      return await Promise.race([
        run().catch(async (error: unknown) => {
          if (connection.signal.aborted) await Promise.race([failure, delay(EXIT_REASON_TIMEOUT_MS)]);
          throw describeError(error);
        }),
        failure,
      ]);
    } finally {
      settled = true;
      clearTimeout(stallTimer);
      child.stdout.off('data', watchForStall);
      options.signal?.removeEventListener('abort', abort);
      // The answer does not wait for this.
      void Promise.race([forget(session, connection.agent, finished), delay(CLEANUP_TIMEOUT_MS)]).finally(stop);
    }
  }

  function connect(
    child: ReturnType<typeof spawnCli>,
    { onText, onToolUse }: { onText: (sessionId: string, text: string) => void; onToolUse: () => void },
  ) {
    return client({ name: 'hackdesk' })
      .onRequest(methods.client.session.requestPermission, ({ params }) => {
        onToolUse();
        return declinePermission(params);
      })
      .onNotification(methods.client.session.update, ({ params }) => {
        const { update } = params;
        if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') onText(params.sessionId, update.content.text);
        else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') onToolUse();
      })
      .connect(ndJsonStream(
        Writable.toWeb(child.stdin),
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
        { maxMessageBytes: MAX_MESSAGE_BYTES },
      ));
  }

  /** Stops a turn that is still running, and keeps note text out of the agent's own history where it can. */
  async function forget(session: Session | null, agent: ReturnType<typeof connect>['agent'], finished: boolean) {
    if (!session) return;
    try {
      if (!finished) await agent.notify(methods.agent.session.cancel, { sessionId: session.id });
      if (session.agent.agentCapabilities?.sessionCapabilities?.delete) {
        await agent.request(methods.agent.session.delete, { sessionId: session.id });
      }
    } catch {
      // Best effort: the agent may already be gone.
    }
  }

  async function probe(launch: ProviderLaunch, signal?: AbortSignal): Promise<ProviderProbe> {
    const base = { version: null, plan: null, models: [], usage: null };
    try {
      return await withSession(launch, { signal, stallTimeoutMs: PROBE_STALL_TIMEOUT_MS }, async ({ agent, response }) => ({
        ...base,
        phase: 'ready' as const,
        message: null,
        version: agent.agentInfo?.version ?? null,
        models: parseAcpModels(response),
      }));
    } catch (error) {
      const phase = error instanceof AcpSignInRequiredError ? 'sign-in-required' : 'failed';
      return { ...base, phase, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async function stream(launch: ProviderLaunch, turn: ProviderTurn) {
    await withSession(launch, {
      system: turn.system,
      signal: turn.signal,
      stallTimeoutMs: turn.stallTimeoutMs ?? STALL_TIMEOUT_MS,
      onText: turn.onDelta,
    }, async ({ id, agent, response }, connection) => {
      const model = selectOption(response, 'model');
      if (turn.model && model && model.currentValue !== turn.model) {
        await connection.request(methods.agent.session.setConfigOption, { sessionId: id, configId: model.id, value: turn.model });
      }
      const text = sessionSystemPrompt(agent, turn.system) ? turn.prompt : `${turn.system}\n\n${turn.prompt}`;
      const { stopReason } = await connection.request(methods.agent.session.prompt, { sessionId: id, prompt: [{ type: 'text', text }] });
      if (stopReason !== 'end_turn') throw new Error(`${title} ${STOP_MESSAGES[stopReason] ?? 'could not finish the response.'}`);
    });
  }

  return {
    probe,
    stream,
    dispose: () => {
      for (const stop of [...running]) stop();
    },
  };
}
