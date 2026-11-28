import { mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AgentSkillTarget } from '../../../../src/lib/agent-bridge';
import { AGENT_SKILL, AGENT_SKILL_MARKER } from './agent-skill';

/** Where each agent looks for user skills: Claude Code in its own folder, Codex and others in ~/.agents. */
const TARGETS = [
  { id: 'claude', label: 'Claude Code', path: ['.claude', 'skills', 'hackdesk'] },
  { id: 'agents', label: 'Codex and other agents', path: ['.agents', 'skills', 'hackdesk'] },
] as const;

async function readSkill(file: string) {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** Whether HackDesk's skill is in each agent's folder, or another skill already uses the name. */
export async function getAgentSkillTargets(home: string): Promise<AgentSkillTarget[]> {
  return Promise.all(TARGETS.map(async ({ id, label, path }) => {
    const existing = await readSkill(join(home, ...path, 'SKILL.md'));
    return {
      id,
      label,
      installed: existing?.includes(AGENT_SKILL_MARKER) === true,
      conflict: existing !== null && !existing.includes(AGENT_SKILL_MARKER),
    };
  }));
}

/** Writes or updates HackDesk's skill for every agent, leaving another skill named hackdesk alone. */
export async function installAgentSkills(home: string) {
  for (const target of await getAgentSkillTargets(home)) {
    if (target.conflict) continue;
    const folder = join(home, ...TARGETS.find(entry => entry.id === target.id)!.path);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'SKILL.md'), AGENT_SKILL, 'utf8');
  }
  return getAgentSkillTargets(home);
}

/** Removes HackDesk's skill, and its folder once nothing else is in it. */
export async function removeAgentSkills(home: string) {
  for (const target of await getAgentSkillTargets(home)) {
    if (!target.installed) continue;
    const folder = join(home, ...TARGETS.find(entry => entry.id === target.id)!.path);
    await rm(join(folder, 'SKILL.md'), { force: true });
    await rmdir(folder).catch(() => undefined);
  }
  return getAgentSkillTargets(home);
}
