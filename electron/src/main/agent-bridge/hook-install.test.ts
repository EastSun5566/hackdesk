import { execFileSync } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { HackDeskCommandInfo } from '../../../../src/lib/agent-bridge';
import { getAgentHookTargets, getHookCommand, installAgentHooks, removeAgentHooks, updateAgentHooks } from './hook-install';

describe('agent hooks', () => {
  let home: string;
  let command: HackDeskCommandInfo;
  const claude = () => join(home, '.claude', 'settings.json');
  const codex = () => join(home, '.codex', 'hooks.json');
  const read = async (path: string) => JSON.parse(await readFile(path, 'utf8')) as unknown;
  const ours = (hookCommand = getHookCommand(command)) => ({ hooks: [{ type: 'command', command: hookCommand, timeout: 10 }] });
  const theirs = { matcher: '', hooks: [{ type: 'command', command: 'date' }] };

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'hackdesk-hook-'));
    command = { method: 'link', location: join(home, 'it’s mine', "o'hackdesk", 'hackdesk'), installed: true, outdated: false, conflict: false, blocked: null };
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  it('adds the hook for the agents that are here, once, and removes it again', async () => {
    expect(await getAgentHookTargets(home)).toEqual([]);
    await mkdir(join(home, '.codex'));
    await installAgentHooks(home, command);
    await installAgentHooks(home, command);
    expect(await read(codex())).toEqual({ hooks: { UserPromptSubmit: [ours()] } });
    expect(await getAgentHookTargets(home)).toEqual([{ id: 'codex', label: 'Codex', installed: true }]);
    await expect(stat(join(home, '.claude'))).rejects.toThrow();
    await removeAgentHooks(home);
    expect(await read(codex())).toEqual({});
  });

  it('keeps the user’s own settings and hooks as they are', async () => {
    await mkdir(join(home, '.claude'));
    const before = `${JSON.stringify({ model: 'opus', hooks: { Stop: [theirs], UserPromptSubmit: [theirs] }, env: { A: '1' } }, null, '\t')}\n`;
    await writeFile(claude(), before, { mode: 0o600 });
    await installAgentHooks(home, command);
    expect(await read(claude())).toEqual({ model: 'opus', hooks: { Stop: [theirs], UserPromptSubmit: [theirs, ours()] }, env: { A: '1' } });
    await removeAgentHooks(home);
    expect(await readFile(claude(), 'utf8')).toBe(before);
    expect(await readdir(join(home, '.claude'))).toEqual(['settings.json']);
    if (process.platform !== 'win32') expect((await stat(claude())).mode & 0o777).toBe(0o600);
  });

  it.runIf(process.platform !== 'win32')('writes through a link, as people keep these files elsewhere', async () => {
    await mkdir(join(home, '.claude'));
    await writeFile(join(home, 'dotfiles.json'), '{}');
    await symlink(join(home, 'dotfiles.json'), claude());
    await installAgentHooks(home, command);
    expect((await lstat(claude())).isSymbolicLink()).toBe(true);
    expect(await read(join(home, 'dotfiles.json'))).toEqual({ hooks: { UserPromptSubmit: [ours()] } });
  });

  it.each(['{ "model": ', '[]', '{"hooks":[]}', '{"hooks":{"UserPromptSubmit":{}}}'])('leaves a file alone that it can’t read, and does the others: %s', async (text) => {
    await mkdir(join(home, '.claude'));
    await mkdir(join(home, '.codex'));
    await writeFile(claude(), text);
    await expect(installAgentHooks(home, command)).rejects.toThrow('settings.json, and left it alone');
    expect(await readFile(claude(), 'utf8')).toBe(text);
    expect(await getAgentHookTargets(home)).toEqual([{ id: 'claude', label: 'Claude Code', installed: false }, { id: 'codex', label: 'Codex', installed: true }]);
  });

  it('needs the hackdesk command', async () => {
    await mkdir(join(home, '.claude'));
    await expect(installAgentHooks(home, { ...command, installed: false })).rejects.toThrow('Install the hackdesk command first.');
    await expect(installAgentHooks(home, null)).rejects.toThrow('Install the hackdesk command first.');
    await expect(stat(claude())).rejects.toThrow();
  });

  it('brings a hook that is there up to date, and adds none', async () => {
    await mkdir(join(home, '.claude'));
    await mkdir(join(home, '.codex'));
    const windows = (location: string) => ({ ...command, method: 'path' as const, location, installed: false });
    await updateAgentHooks(home, command);
    await expect(stat(claude())).rejects.toThrow();
    await writeFile(claude(), JSON.stringify({ hooks: { UserPromptSubmit: [theirs, ours(getHookCommand(windows('C:\\Old\\bin')))] } }));
    await updateAgentHooks(home, windows('C:\\Program Files\\HackDesk\\resources\\bin'));
    expect(await read(claude())).toEqual({ hooks: { UserPromptSubmit: [theirs, ours(
      'powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "C:/Program Files/HackDesk/resources/bin/hackdesk.ps1" --hook',
    )] } });
    await expect(stat(codex())).rejects.toThrow();
  });

  it.runIf(process.platform !== 'win32')('runs the command at its place, and says nothing once that is gone', async () => {
    const hook = () => execFileSync('sh', ['-c', getHookCommand(command)], { encoding: 'utf8' });
    expect(hook()).toBe('');
    await mkdir(join(command.location, '..'), { recursive: true });
    await writeFile(command.location, '#!/bin/sh\necho "ran $*"\n');
    await chmod(command.location, 0o755);
    expect(hook()).toBe('ran --hook\n');
  });
});
