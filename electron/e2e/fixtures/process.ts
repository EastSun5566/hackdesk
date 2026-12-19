import { execFile } from 'node:child_process';
import type { ElectronApplication } from '@playwright/test';

type AppProcess = ReturnType<ElectronApplication['process']>;

/**
 * Ends the app at once, as a crash would, and waits for it to exit. On Windows, killing the main
 * process leaves its helper processes running for a moment, still holding the profile, so an app
 * started again right away finds it locked and quits as a second instance. There the whole process
 * tree is ended, as Playwright's own close does.
 */
export async function killApp(app: ElectronApplication) {
  // A closed app no longer has a process, and asking for it throws.
  let child: AppProcess;
  try { child = app.process(); } catch { return; }
  await killProcessTree(child);
}

/**
 * On Windows, Playwright starts Electron through `cmd.exe`, so `app.process()` is that shell.
 * Killing only the shell leaves Electron running with Playwright's pipes open, and the worker then
 * waits for them to close until its teardown times out.
 */
export async function killProcessTree(child: AppProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((done) => child.once('exit', () => done()));
  if (process.platform === 'win32' && child.pid) {
    await new Promise<void>((done) => execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => done()));
  } else {
    child.kill('SIGKILL');
  }
  await exited;
}
