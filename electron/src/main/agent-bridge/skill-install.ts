import { mkdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AgentSkillTarget } from '../../../../src/lib/agent-bridge';
import { AGENT_SKILL, AGENT_SKILL_MARKER } from './agent-skill';

type TargetDefinition = {
  id: string;
  label: string;
  /** The folder, under the home folder, that holds the agent's user skills. */
  skills: readonly string[];
  /** The agent's own folder: the skill goes in only when it exists, so no agent gets a folder it never made. */
  detect?: readonly string[];
};

/**
 * Where each agent reads user skills, as the open skills CLI (vercel-labs/skills) lists them.
 * `~/.agents/skills` is the shared folder Codex, Cline, Pi, Zed and others read, so it always gets
 * the skill; the rest only when that agent is on this computer.
 */
const TARGETS: readonly TargetDefinition[] = [
  { id: 'claude', label: 'Claude Code', skills: ['.claude', 'skills'], detect: ['.claude'] },
  { id: 'cursor', label: 'Cursor', skills: ['.cursor', 'skills'], detect: ['.cursor'] },
  { id: 'gemini', label: 'Gemini CLI', skills: ['.gemini', 'skills'], detect: ['.gemini'] },
  { id: 'opencode', label: 'OpenCode', skills: ['.config', 'opencode', 'skills'], detect: ['.config', 'opencode'] },
  { id: 'copilot', label: 'GitHub Copilot', skills: ['.copilot', 'skills'], detect: ['.copilot'] },
  { id: 'windsurf', label: 'Windsurf', skills: ['.codeium', 'windsurf', 'skills'], detect: ['.codeium', 'windsurf'] },
  { id: 'amp', label: 'Amp', skills: ['.config', 'agents', 'skills'], detect: ['.config', 'agents'] },
  { id: 'droid', label: 'Droid', skills: ['.factory', 'skills'], detect: ['.factory'] },
  { id: 'agents', label: 'Codex and other agents', skills: ['.agents', 'skills'] },
];

const SKILL_FOLDER = 'hackdesk';

async function readSkill(file: string) {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

async function isFolder(path: string) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

const skillFolder = (home: string, target: TargetDefinition) => join(home, ...target.skills, SKILL_FOLDER);

/**
 * Each agent HackDesk knows: whether it is on this computer, whether HackDesk's skill is in its
 * folder, and whether another skill already uses the name there.
 */
export async function getAgentSkillTargets(home: string): Promise<AgentSkillTarget[]> {
  return Promise.all(TARGETS.map(async (target) => {
    const existing = await readSkill(join(skillFolder(home, target), 'SKILL.md'));
    return {
      id: target.id,
      label: target.label,
      detected: target.detect ? await isFolder(join(home, ...target.detect)) : true,
      installed: existing?.includes(AGENT_SKILL_MARKER) === true,
      conflict: existing !== null && !existing.includes(AGENT_SKILL_MARKER),
    };
  }));
}

/**
 * Writes or updates HackDesk's skill for every agent on this computer, leaving another skill named
 * hackdesk alone.
 */
export async function installAgentSkills(home: string) {
  const states = await getAgentSkillTargets(home);
  for (const [index, target] of TARGETS.entries()) {
    const state = states[index]!;
    if (state.conflict || !(state.detected || state.installed)) continue;
    const folder = skillFolder(home, target);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'SKILL.md'), AGENT_SKILL, 'utf8');
  }
  return getAgentSkillTargets(home);
}

/** Brings the skills an older HackDesk installed up to date, so agents know what this one can do. */
export async function updateAgentSkills(home: string) {
  for (const target of TARGETS) {
    const file = join(skillFolder(home, target), 'SKILL.md');
    const existing = await readSkill(file);
    if (existing?.includes(AGENT_SKILL_MARKER) && existing !== AGENT_SKILL) await writeFile(file, AGENT_SKILL, 'utf8');
  }
}

/** Removes HackDesk's skill wherever it is, and its folder once nothing else is in it. */
export async function removeAgentSkills(home: string) {
  const states = await getAgentSkillTargets(home);
  for (const [index, target] of TARGETS.entries()) {
    if (!states[index]!.installed) continue;
    const folder = skillFolder(home, target);
    await rm(join(folder, 'SKILL.md'), { force: true });
    await rmdir(folder).catch(() => undefined);
  }
  return getAgentSkillTargets(home);
}
