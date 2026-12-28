import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { expect } from '@playwright/test';

const BIN = resolve(import.meta.dirname, '../../../build/bin');

/** Runs the hackdesk command HackDesk ships, as a coding agent does. */
export const hackdeskCommand = (home: string, ...args: string[]) => hackdeskCommandWithInput(home, '', ...args);

const [COMMAND, ...FIRST_ARGS] = process.platform === 'win32'
  ? ['powershell.exe', '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(BIN, 'hackdesk.ps1')]
  : ['sh', join(BIN, 'hackdesk')];

export function hackdeskCommandWithInput(home: string, input: string, ...args: string[]) {
  return new Promise<{ code: number; out: string; error: string }>((done) => {
    execFile(COMMAND, [...FIRST_ARGS, ...args], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' }, (error, stdout, stderr) => {
      done({ code: error ? Number(error.code) : 0, out: stdout.trim(), error: stderr.trim() });
    }).stdin!.end(input);
  });
}

/** Runs `hackdesk watch`. It ends when HackDesk stops serving agents. */
export async function startWatch(home: string) {
  await readCredentials(home);
  const child = spawn(COMMAND, [...FIRST_ARGS, 'watch'], { env: { ...process.env, HOME: home, USERPROFILE: home } });
  let [out, error] = ['', ''];
  child.stdout.setEncoding('utf8').on('data', (text: string) => { out += text; });
  child.stderr.setEncoding('utf8').on('data', (text: string) => { error += text; });
  const lines = () => out.split('\n').slice(0, -1).map((line) => JSON.parse(line) as Record<string, unknown>);
  return {
    lines,
    /** All lines put together. */
    now: () => Object.assign({}, ...lines()) as Record<string, unknown>,
    exit: new Promise<{ code: number | null; error: string }>((done) => { child.on('close', (code) => done({ code, error })); }),
  };
}

/** What HackDesk writes for that command once agent access is on. */
export async function readCredentials(home: string) {
  let credentials: { port: number; token: string } | undefined;
  await expect.poll(async () => {
    credentials = await readFile(join(home, '.hackdesk/agent-bridge.json'), 'utf8').then((text) => JSON.parse(text) as typeof credentials, () => undefined);
    return credentials !== undefined;
  }).toBe(true);
  return credentials!;
}

/** Asks HackDesk what the hackdesk command would, without starting a shell each time, which takes seconds on Windows. */
export async function connectAgent(home: string) {
  const { port, token } = await readCredentials(home);
  return async (...args: string[]) => {
    const body = new FormData();
    for (const arg of args) body.append('arg', arg);
    const response = await fetch(`http://127.0.0.1:${port}/run`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body });
    return { code: Number(response.headers.get('hackdesk-exit')), out: await response.text() };
  };
}
