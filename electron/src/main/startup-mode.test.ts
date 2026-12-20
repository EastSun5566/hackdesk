import { describe, expect, it, vi } from 'vitest';

import { shouldStartInBackground, waitForTray } from './startup-mode';

const base = { openedAtLogin: true, startInBackground: true, keepRunningInTray: true, waitForTray: async () => true };

describe('starting in the background', () => {
  it('opens a window unless the system opened HackDesk at login with background start chosen', async () => {
    expect(await shouldStartInBackground({ ...base, platform: 'linux' })).toBe(true);
    expect(await shouldStartInBackground({ ...base, platform: 'linux', openedAtLogin: false })).toBe(false);
    expect(await shouldStartInBackground({ ...base, platform: 'win32', startInBackground: false })).toBe(false);
  });

  it('waits in the menu bar on macOS, whatever the tray setting', async () => {
    const tray = vi.fn(async () => false);

    expect(await shouldStartInBackground({ ...base, platform: 'darwin', keepRunningInTray: false, waitForTray: tray })).toBe(true);
    expect(tray).not.toHaveBeenCalled();
  });

  it('needs Keep running in the tray and a tray on Windows and Linux', async () => {
    expect(await shouldStartInBackground({ ...base, platform: 'win32', keepRunningInTray: false })).toBe(false);
    expect(await shouldStartInBackground({ ...base, platform: 'linux', waitForTray: async () => false })).toBe(false);
  });
});

describe('waiting for the tray at login', () => {
  it('asks again until a tray shows up', async () => {
    const answers = [false, false, true];
    const sleep = vi.fn(async () => {});

    expect(await waitForTray(async () => answers.shift() ?? false, { timeoutMs: 5_000, intervalMs: 500, sleep })).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('gives up once the time is up, and counts a failed check as no tray', async () => {
    const check = vi.fn(async () => { throw new Error('no bus'); });
    const sleep = vi.fn(async () => {});

    expect(await waitForTray(check, { timeoutMs: 1_000, intervalMs: 500, sleep })).toBe(false);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('stops waiting once asked to', async () => {
    let stopped = false;
    const check = vi.fn(async () => false);
    const sleep = vi.fn(async () => { stopped = true; });

    expect(await waitForTray(check, { timeoutMs: 10_000, intervalMs: 500, stop: () => stopped, sleep })).toBe(false);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
