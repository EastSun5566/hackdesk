import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';

import { createAcpProvider, declinePermission } from './acp-agent';
import { ACP_AGENT_STARTS } from './acp-agents';
import { createFakeCli } from './fake-cli-fixtures';
import { AiTurnCancelledError, type ProviderTurn } from './provider-types';

const provider = createAcpProvider({ title: 'OpenCode', start: ACP_AGENT_STARTS.opencode, signInCommand: 'opencode auth login', appVersion: '1.0.0' });

type Received = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown };

function turn(overrides: Partial<ProviderTurn> = {}) {
  const deltas: string[] = [];
  return {
    deltas,
    input: { model: null, system: 'system', prompt: 'prompt', signal: new AbortController().signal, onDelta: (text: string) => deltas.push(text), ...overrides },
  };
}

async function received(path: string): Promise<Received[]> {
  const text = await readFile(path, 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line) as Received);
}

async function sent(path: string, method: string) {
  return (await received(path)).find(message => message.method === method)?.params;
}

describe('ACP agent provider', () => {
  it('reports the version and the models from every group', async () => {
    const fake = await createFakeCli('opencode');
    expect(await provider.probe(fake.launch)).toEqual({
      phase: 'ready', message: null, version: '2.6.7', plan: null, usage: null,
      models: [{ id: 'a/one', label: 'A / One', isDefault: true }, { id: 'b/two', label: 'B / Two', isDefault: false }],
    });
  });

  it('asks for a sign-in when the agent needs one', async () => {
    const fake = await createFakeCli('opencode', { FAKE_SIGNED_OUT: '1' });
    expect(await provider.probe(fake.launch)).toMatchObject({ phase: 'sign-in-required', message: expect.stringContaining('opencode auth login') });
    await expect(provider.stream(fake.launch, turn().input)).rejects.toThrow('opencode auth login');
  });

  it('refuses an agent that speaks another protocol version', async () => {
    const fake = await createFakeCli('opencode', { FAKE_PROTOCOL: '2' });
    expect(await provider.probe(fake.launch)).toMatchObject({ phase: 'failed', message: expect.stringContaining('does not support') });
  });

  it('streams only the answer, offers no tools, and deletes the session', async () => {
    const fake = await createFakeCli('opencode');
    const { deltas, input } = turn();
    await provider.stream(fake.launch, input);
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(await sent(fake.receivedFile, 'initialize')).toMatchObject({ protocolVersion: 1, clientCapabilities: {} });
    expect(await sent(fake.receivedFile, 'session/new')).toEqual({ cwd: fake.launch.cwd, mcpServers: [] });
    // Without a system prompt of its own, the agent reads the instructions before the request.
    expect((await sent(fake.receivedFile, 'session/prompt'))?.prompt).toEqual([{ type: 'text', text: 'system\n\nprompt' }]);
    expect(await sent(fake.receivedFile, 'session/set_config_option')).toBeUndefined();
    await vi.waitFor(async () => expect(await sent(fake.receivedFile, 'session/delete')).toEqual({ sessionId: 's1' }));
    expect(await sent(fake.receivedFile, 'session/cancel')).toBeUndefined();
  });

  it('switches to the chosen model first', async () => {
    const fake = await createFakeCli('opencode');
    await provider.stream(fake.launch, turn({ model: 'b/two' }).input);
    expect(await sent(fake.receivedFile, 'session/set_config_option')).toMatchObject({ configId: 'model', value: 'b/two' });
  });

  it.each([
    ['override', '{"mode":{"override":{}}}'],
    ['append', '{}'],
  ])('sends the instructions as a system prompt in %s mode', async (mode, capability) => {
    const fake = await createFakeCli('opencode', { FAKE_SYSTEM_PROMPT: capability });
    await provider.stream(fake.launch, turn().input);
    expect((await sent(fake.receivedFile, 'session/new'))?.systemPrompt).toEqual({ mode, content: [{ type: 'text', text: 'system' }] });
    expect((await sent(fake.receivedFile, 'session/prompt'))?.prompt).toEqual([{ type: 'text', text: 'prompt' }]);
  });

  it('declines what the agent asks permission for', async () => {
    const fake = await createFakeCli('opencode', { FAKE_MODE: 'ask' });
    await expect(provider.stream(fake.launch, turn().input)).rejects.toThrow('tried to use a tool');
    await vi.waitFor(async () => {
      const reply = (await received(fake.receivedFile)).find(message => message.id === 'ask-1');
      expect(reply?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } });
    });
    // An agent that offers only ways to allow it gets no choice at all.
    expect(declinePermission({ options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }] })).toEqual({ outcome: { outcome: 'cancelled' } });
  });

  it('fails a turn that used a tool instead of returning what was said around it', async () => {
    const fake = await createFakeCli('opencode', { FAKE_MODE: 'tool' });
    await expect(provider.stream(fake.launch, turn().input)).rejects.toThrow('tried to use a tool');
  });

  it('sends nothing to an agent that kept its tools', async () => {
    const fake = await createFakeCli('opencode', { FAKE_KEEPS_TOOLS: '1' });
    await expect(provider.stream(fake.launch, turn().input)).rejects.toThrow('could not turn off OpenCode\'s tools');
    expect(await provider.probe(fake.launch)).toMatchObject({ phase: 'failed', message: expect.stringContaining('could not turn off') });
    expect(await sent(fake.receivedFile, 'session/prompt')).toBeUndefined();
  });

  it('sends nothing to a version that is too old', async () => {
    const copilot = createAcpProvider({
      title: 'Copilot', start: async () => ({ args: ['acp'], minVersion: '1.0.123' }), signInCommand: 'copilot login', appVersion: '1.0.0',
    });
    const old = await createFakeCli('opencode', { FAKE_VERSION: '1.0.99' });
    await expect(copilot.stream(old.launch, turn().input)).rejects.toThrow('needs Copilot 1.0.123 or later');
    expect(await sent(old.receivedFile, 'session/new')).toBeUndefined();
    for (const version of ['1.0.123', '1.1.0']) {
      expect(await copilot.probe((await createFakeCli('opencode', { FAKE_VERSION: version })).launch)).toMatchObject({ phase: 'ready', version });
    }
  });

  it('cancels a running turn', async () => {
    const fake = await createFakeCli('opencode', { FAKE_MODE: 'hang' });
    const controller = new AbortController();
    const { input } = turn({ signal: controller.signal, onDelta: () => controller.abort() });
    await expect(provider.stream(fake.launch, input)).rejects.toBeInstanceOf(AiTurnCancelledError);
    await vi.waitFor(async () => {
      expect(await sent(fake.receivedFile, 'session/cancel')).toEqual({ sessionId: 's1' });
      expect(await sent(fake.receivedFile, 'session/delete')).toEqual({ sessionId: 's1' });
    });
    await expect(provider.stream(fake.launch, input)).rejects.toBeInstanceOf(AiTurnCancelledError);
  });

  it('gives up on an agent that stops responding', async () => {
    const fake = await createFakeCli('opencode', { FAKE_MODE: 'hang' });
    await expect(provider.stream(fake.launch, turn({ stallTimeoutMs: 1_000 }).input)).rejects.toThrow('OpenCode stopped responding');
  });

  it.each([
    ['why the agent exited', { FAKE_MODE: 'crash' }, 'crashed mid-turn'],
    ['the reason behind an internal error', { FAKE_MODE: 'error' }, 'Usage limit reached'],
    ['an answer cut short', { FAKE_STOP_REASON: 'max_tokens' }, 'before the answer was complete'],
    ['a refusal', { FAKE_STOP_REASON: 'refusal' }, 'declined to answer'],
  ])('reports %s', async (_name, env, message) => {
    const fake = await createFakeCli('opencode', env);
    await expect(provider.stream(fake.launch, turn().input)).rejects.toThrow(message);
  });

  it('reports a command that cannot start', async () => {
    const fake = await createFakeCli('opencode');
    await expect(provider.stream({ ...fake.launch, executable: `${fake.executable}-missing`, prefixArgs: [] }, turn().input)).rejects.toThrow('could not start');
  });

  it('stops a running agent when disposed', async () => {
    const fake = await createFakeCli('opencode', { FAKE_MODE: 'hang' });
    const running = provider.stream(fake.launch, turn({ onDelta: () => provider.dispose?.() }).input);
    await expect(running).rejects.toThrow();
  });
});
