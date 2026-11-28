import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AGENT_SKILL, AGENT_SKILL_MARKER } from './agent-skill';
import { getAgentSkillTargets, installAgentSkills, removeAgentSkills } from './skill-install';

const exists = (path: string) => stat(path).then(() => true, () => false);

describe('agent skill install', () => {
  let home: string;
  const claudeSkill = () => join(home, '.claude', 'skills', 'hackdesk', 'SKILL.md');
  const agentsSkill = () => join(home, '.agents', 'skills', 'hackdesk', 'SKILL.md');

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'hackdesk-skill-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('reports nothing installed in a fresh home', async () => {
    expect(await getAgentSkillTargets(home)).toEqual([
      { id: 'claude', label: 'Claude Code', installed: false, conflict: false },
      { id: 'agents', label: 'Codex and other agents', installed: false, conflict: false },
    ]);
  });

  it('installs the skill for Claude Code and for Codex and other agents, and updates its own copy', async () => {
    await mkdir(join(home, '.agents', 'skills', 'hackdesk'), { recursive: true });
    await writeFile(agentsSkill(), `old text\n${AGENT_SKILL_MARKER}\n`);

    const targets = await installAgentSkills(home);

    expect(targets.map(target => target.installed)).toEqual([true, true]);
    expect(await readFile(claudeSkill(), 'utf8')).toBe(AGENT_SKILL);
    expect(await readFile(agentsSkill(), 'utf8')).toBe(AGENT_SKILL);
  });

  it('leaves another skill named hackdesk alone, on install and on remove', async () => {
    await mkdir(join(home, '.claude', 'skills', 'hackdesk'), { recursive: true });
    await writeFile(claudeSkill(), '# Someone else’s hackdesk skill\n');

    expect((await installAgentSkills(home))[0]).toMatchObject({ installed: false, conflict: true });
    expect(await readFile(claudeSkill(), 'utf8')).toBe('# Someone else’s hackdesk skill\n');

    await removeAgentSkills(home);
    expect(await readFile(claudeSkill(), 'utf8')).toBe('# Someone else’s hackdesk skill\n');
    expect(await exists(agentsSkill())).toBe(false);
  });

  it('removes its folder, unless something else was put in it', async () => {
    await installAgentSkills(home);
    await writeFile(join(home, '.agents', 'skills', 'hackdesk', 'notes.txt'), 'mine');

    const targets = await removeAgentSkills(home);

    expect(targets.map(target => target.installed)).toEqual([false, false]);
    expect(await exists(join(home, '.claude', 'skills', 'hackdesk'))).toBe(false);
    expect(await readdir(join(home, '.agents', 'skills', 'hackdesk'))).toEqual(['notes.txt']);
  });
});

describe('agent skill text', () => {
  it('is a skill named hackdesk that documents every bridge endpoint', () => {
    expect(AGENT_SKILL).toMatch(/^---\nname: hackdesk\ndescription: .+\n---\n/);
    for (const endpoint of ['/v1/status', '/v1/workspaces', '/v1/search', '/v1/notes/', '/v1/editor', '/v1/drafts', '/v1/proposals', 'agent-bridge.json']) {
      expect(AGENT_SKILL, endpoint).toContain(endpoint);
    }
  });
});
