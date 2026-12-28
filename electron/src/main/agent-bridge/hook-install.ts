import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { AgentHookTarget, HackDeskCommandInfo } from '../../../../src/lib/agent-bridge';
import { renameOver } from '../../../../src/lib/rename-over';

/**
 * Where each agent reads the user's hooks. Both take the same JSON, and add what a hook of this event prints to the message:
 * https://code.claude.com/docs/en/hooks and https://learn.chatgpt.com/docs/hooks.
 */
const TARGETS = [
  { id: 'claude', label: 'Claude Code', folder: '.claude', file: 'settings.json' },
  { id: 'codex', label: 'Codex', folder: '.codex', file: 'hooks.json' },
] as const;
const EVENT = 'UserPromptSubmit';
/** HackDesk's own hook, whichever copy of HackDesk added it. */
const OURS = /hackdesk(\.ps1)?['"] --hook$/;
/** In seconds. The command gives up before that. */
const TIMEOUT = 10;

type Json = Record<string, unknown>;
type Target = (typeof TARGETS)[number];

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isOurs = (hook: unknown) => isObject(hook) && typeof hook.command === 'string' && OURS.test(hook.command);

/** What the agent runs, in whichever shell it uses. It says nothing once the hackdesk command is gone. */
export function getHookCommand({ method, location }: Pick<HackDeskCommandInfo, 'method' | 'location'>) {
  if (method === 'path') {
    // Git Bash, PowerShell and cmd all read this the same way.
    return `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${location.replaceAll('\\', '/')}/hackdesk.ps1" --hook`;
  }
  const command = `'${location.replaceAll("'", "'\\''")}'`;
  return `[ ! -x ${command} ] || ${command} --hook`;
}

/** The agent's file, and the groups of hooks in it for each message. Fails when they are not as the agent reads them. */
async function readHooks(home: string, { folder, file }: Target) {
  const path = join(home, folder, file);
  const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  let content: unknown;
  try {
    content = text.trim() ? JSON.parse(text) : {};
  } catch {
    content = null;
  }
  const hooks = isObject(content) ? content.hooks ?? {} : null;
  const groups = isObject(hooks) ? hooks[EVENT] ?? [] : null;
  if (!isObject(content) || !isObject(hooks) || !Array.isArray(groups)) throw new Error(`HackDesk could not read ${path}, and left it alone.`);
  return { path, text, content, hooks, groups: groups as unknown[] };
}

const listHooks = (group: unknown) => (isObject(group) && Array.isArray(group.hooks) ? group.hooks as unknown[] : []);

/** The same groups without HackDesk's hook. */
function withoutOurs(groups: unknown[]) {
  return groups.flatMap((group) => {
    const hooks = listHooks(group);
    const others = hooks.filter((hook) => !isOurs(hook));
    if (others.length === hooks.length) return [group];
    return others.length > 0 ? [{ ...group as Json, hooks: others }] : [];
  });
}

/** Changes only the groups, and keeps the rest of the file with its indent, its permissions and a link to it. */
async function writeHooks({ path, text, content, hooks }: Awaited<ReturnType<typeof readHooks>>, groups: unknown[]) {
  const nextHooks: Json = { ...hooks, [EVENT]: groups };
  if (groups.length === 0) delete nextHooks[EVENT];
  const next: Json = { ...content, hooks: nextHooks };
  if (Object.keys(nextHooks).length === 0) delete next.hooks;
  const target = await realpath(path).catch(() => path);
  const mode = await stat(target).then((info) => info.mode & 0o777, () => 0o600);
  const temporary = `${target}.tmp-${randomUUID()}`;
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(temporary, `${JSON.stringify(next, null, /^[ \t]+(?=")/m.exec(text)?.[0] ?? 2)}\n`, { mode });
    await renameOver(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** The agents on this computer that can have the hook, and whether they do. */
export async function getAgentHookTargets(home: string): Promise<AgentHookTarget[]> {
  const targets = await Promise.all(TARGETS.map(async (target) => {
    const detected = await stat(join(home, target.folder)).then((info) => info.isDirectory(), () => false);
    if (!detected) return [];
    const installed = await readHooks(home, target).then(({ groups }) => groups.some((group) => listHooks(group).some(isOurs)), () => false);
    return [{ id: target.id, label: target.label, installed }];
  }));
  return targets.flat();
}

async function changeHooks(home: string, ids: string[], change: (groups: unknown[]) => unknown[]) {
  // One that can't be read doesn't stop the others.
  const results = await Promise.allSettled(TARGETS.filter(({ id }) => ids.includes(id)).map(async (target) => {
    const file = await readHooks(home, target);
    const next = change(file.groups);
    if (JSON.stringify(next) !== JSON.stringify(file.groups)) await writeHooks(file, next);
  }));
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

/** Codex wants the user to allow a hook again when it changed, so one that is right already stays as it is. */
function withOurs(groups: unknown[], command: string) {
  const ours = { type: 'command', command, timeout: TIMEOUT };
  const [found, ...more] = groups.flatMap(listHooks).filter(isOurs);
  if (found && more.length === 0 && (found as Json).command === command) return groups;
  return [...withoutOurs(groups), { hooks: [ours] }];
}

/** Adds the hook for each agent on this computer. */
export async function installAgentHooks(home: string, command: HackDeskCommandInfo | null) {
  if (!command || (command.method === 'link' && !command.installed)) throw new Error('Install the hackdesk command first.');
  const targets = await getAgentHookTargets(home);
  await changeHooks(home, targets.map(({ id }) => id), (groups) => withOurs(groups, getHookCommand(command)));
}

/** Brings a hook that is there up to date, as HackDesk may be in another folder now. */
export async function updateAgentHooks(home: string, command: HackDeskCommandInfo | null) {
  if (!command) return;
  const targets = await getAgentHookTargets(home);
  await changeHooks(home, targets.filter(({ installed }) => installed).map(({ id }) => id), (groups) => withOurs(groups, getHookCommand(command)));
}

/** Removes HackDesk's hook, and leaves the user's own. */
export async function removeAgentHooks(home: string) {
  const targets = await getAgentHookTargets(home);
  await changeHooks(home, targets.filter(({ installed }) => installed).map(({ id }) => id), withoutOurs);
}
