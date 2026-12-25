import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ACP_AGENT_STARTS, startGemini } from './acp-agents';

async function launch(env: NodeJS.ProcessEnv = {}) {
  return { executable: 'agent', cwd: await mkdtemp(join(tmpdir(), 'hackdesk-acp-')), env };
}

describe('starting agents without tools', () => {
  it('gives OpenCode an agent of its own that denies every tool, and keeps other inline settings', async () => {
    const inline = JSON.stringify({ model: 'a/one', default_agent: 'build', agent: { build: { permission: { bash: 'allow' } } } });
    const { args, env, mode } = await ACP_AGENT_STARTS.opencode(await launch({ OPENCODE_CONFIG_CONTENT: inline }));
    expect(args).toEqual(['acp']);
    expect(mode).toBe('hackdesk');
    expect(JSON.parse(env!.OPENCODE_CONFIG_CONTENT!)).toEqual({
      model: 'a/one', default_agent: 'hackdesk', agent: { hackdesk: { mode: 'primary', permission: { '*': 'deny' } } },
    });
    expect((await ACP_AGENT_STARTS.opencode(await launch({ OPENCODE_CONFIG_CONTENT: 'not json' }))).env?.OPENCODE_CONFIG_CONTENT).toContain('"*":"deny"');
  });

  it('gives Gemini CLI an admin policy that denies every tool, and repairs a changed one', async () => {
    const options = await launch();
    const policy = join(options.cwd, 'no-tools.toml');
    const starts = await Promise.all([ACP_AGENT_STARTS.gemini(options), ACP_AGENT_STARTS.gemini(options)]);
    for (const start of starts) expect(start.args).toEqual(['--acp', '--admin-policy', policy]);
    const content = await readFile(policy, 'utf8');
    expect(content).toContain('toolName = "*"\ndecision = "deny"');
    await writeFile(policy, '');
    await ACP_AGENT_STARTS.gemini(options);
    expect(await readFile(policy, 'utf8')).toBe(content);
    expect(await readdir(options.cwd)).toEqual(['no-tools.toml']);
  });

  it('does not start Gemini CLI where system policies would replace that one', async () => {
    const { cwd } = await launch();
    const system = await mkdtemp(join(tmpdir(), 'hackdesk-policies-'));
    await writeFile(join(system, 'notes.txt'), '');
    await expect(startGemini({ cwd }, system)).resolves.toHaveProperty('args');
    await writeFile(join(system, 'company.toml'), '');
    await expect(startGemini({ cwd }, system)).rejects.toThrow('could not turn off');
  });

  it('gives Copilot an empty list of tools', async () => {
    expect(await ACP_AGENT_STARTS.copilot(await launch())).toEqual({ args: ['--acp', '--available-tools='], minVersion: '1.0.123' });
  });
});
