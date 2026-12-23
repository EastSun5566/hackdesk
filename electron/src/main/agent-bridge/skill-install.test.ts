import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AGENT_SKILL, AGENT_SKILL_MARKER } from './agent-skill';
import { getAgentSkillTargets, installAgentSkills, removeAgentSkills, updateAgentSkills } from './skill-install';

const exists = (path: string) => stat(path).then(() => true, () => false);

describe('agent skill install', () => {
  let home: string;
  const skillFile = (...folders: string[]) => join(home, ...folders, 'skills', 'hackdesk', 'SKILL.md');
  const state = async (id: string) => (await getAgentSkillTargets(home)).find(target => target.id === id);

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'hackdesk-skill-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('knows the shared agents folder in any home, and only the agents whose own folder exists', async () => {
    await mkdir(join(home, '.cursor'));
    await mkdir(join(home, '.config', 'opencode'), { recursive: true });

    const targets = await getAgentSkillTargets(home);

    expect(targets.filter(target => target.detected).map(target => target.label)).toEqual(['Cursor', 'OpenCode', 'Codex and other agents']);
    expect(targets.every(target => !target.installed && !target.conflict)).toBe(true);
  });

  it('installs the skill for the agents found here, and nowhere else', async () => {
    await mkdir(join(home, '.claude'));
    await mkdir(join(home, '.gemini'));

    const targets = await installAgentSkills(home);

    expect(targets.filter(target => target.installed).map(target => target.id)).toEqual(['claude', 'gemini', 'agents']);
    expect(await readFile(skillFile('.claude'), 'utf8')).toBe(AGENT_SKILL);
    expect(await readFile(skillFile('.gemini'), 'utf8')).toBe(AGENT_SKILL);
    expect(await readFile(skillFile('.agents'), 'utf8')).toBe(AGENT_SKILL);
    expect(await exists(join(home, '.cursor'))).toBe(false);
    expect(await exists(join(home, '.config'))).toBe(false);
  });

  it('brings the skills it installed up to date, and only those', async () => {
    for (const agent of ['.cursor', '.gemini']) await mkdir(join(home, agent, 'skills', 'hackdesk'), { recursive: true });
    await mkdir(join(home, '.claude'));
    await writeFile(skillFile('.cursor'), `old text\n${AGENT_SKILL_MARKER}\n`);
    await writeFile(skillFile('.gemini'), 'the user\'s own');

    await updateAgentSkills(home);

    expect(await readFile(skillFile('.cursor'), 'utf8')).toBe(AGENT_SKILL);
    expect(await readFile(skillFile('.gemini'), 'utf8')).toBe('the user\'s own');
    expect(await exists(skillFile('.claude'))).toBe(false);
    expect(await exists(skillFile('.agents'))).toBe(false);
  });

  it('updates an older copy of its own skill', async () => {
    await mkdir(join(home, '.cursor', 'skills', 'hackdesk'), { recursive: true });
    await writeFile(skillFile('.cursor'), `old text\n${AGENT_SKILL_MARKER}\n`);
    expect(await state('cursor')).toMatchObject({ detected: true, installed: true });

    await installAgentSkills(home);

    expect(await readFile(skillFile('.cursor'), 'utf8')).toBe(AGENT_SKILL);
  });

  it('leaves another skill named hackdesk alone, on install and on remove', async () => {
    await mkdir(join(home, '.claude', 'skills', 'hackdesk'), { recursive: true });
    await writeFile(skillFile('.claude'), '# Someone else’s hackdesk skill\n');

    await installAgentSkills(home);
    expect(await state('claude')).toMatchObject({ detected: true, installed: false, conflict: true });
    expect(await readFile(skillFile('.claude'), 'utf8')).toBe('# Someone else’s hackdesk skill\n');

    await removeAgentSkills(home);
    expect(await readFile(skillFile('.claude'), 'utf8')).toBe('# Someone else’s hackdesk skill\n');
    expect(await exists(skillFile('.agents'))).toBe(false);
  });

  it('removes its skill wherever it is, and the folder unless something else was put in it', async () => {
    await mkdir(join(home, '.claude'));
    await installAgentSkills(home);
    await writeFile(join(home, '.agents', 'skills', 'hackdesk', 'notes.txt'), 'mine');

    const targets = await removeAgentSkills(home);

    expect(targets.some(target => target.installed)).toBe(false);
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
