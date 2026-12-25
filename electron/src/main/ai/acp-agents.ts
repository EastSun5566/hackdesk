import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { AcpAgentId } from '../../../../src/lib/ai';
import { parseJsonObject } from './cli-process';
import type { ProviderLaunch } from './provider-types';

export type AcpStart = {
  /** What makes the agent's command speak ACP, with its tools off. */
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** The session mode that has no tools; a session in another mode is refused. */
  mode?: string;
};

const OPENCODE_AGENT = 'hackdesk';
/** Gemini CLI puts admin policies above the user's own, so nothing they allow comes back. */
const GEMINI_POLICY = '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n';

/** Replaces the file whole: an agent starting at the same time must never read half a policy. */
async function writeOnce(path: string, content: string) {
  if (await readFile(path, 'utf8').catch(() => null) === content) return;
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${crypto.randomUUID()}`;
  await writeFile(temporary, content, { mode: 0o600 });
  await rename(temporary, path);
}

/**
 * How each agent starts without tools: text in a note could otherwise have it run commands that the
 * user's own settings allow. An agent that has no such switch is not offered.
 */
export const ACP_AGENT_STARTS: Record<AcpAgentId, (launch: ProviderLaunch) => Promise<AcpStart>> = {
  // An agent's own rules come after the user's, and the last match wins; rules for every agent would come
  // before theirs. OpenCode 1 and 2 both read this form.
  opencode: async ({ env }) => ({
    args: ['acp'],
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        ...parseJsonObject(env.OPENCODE_CONFIG_CONTENT ?? ''),
        default_agent: OPENCODE_AGENT,
        agent: { [OPENCODE_AGENT]: { mode: 'primary', permission: { '*': 'deny' } } },
      }),
    },
    mode: OPENCODE_AGENT,
  }),
  gemini: async ({ cwd }) => {
    const policy = join(cwd, 'no-tools.toml');
    await writeOnce(policy, GEMINI_POLICY);
    return { args: ['--acp', '--admin-policy', policy] };
  },
  // An empty list of the tools the model may have.
  copilot: async () => ({ args: ['--acp', '--available-tools='] }),
};
