import { describe, expect, it, vi } from 'vitest';

import { allowSystemKeyringInE2E, isKwalletDisabled, preferSecretService } from './linux-password-store';

const noKwalletConfig = () => null;

function commandLine(switches: string[] = []) {
  return { hasSwitch: vi.fn((name: string) => switches.includes(name)), appendSwitch: vi.fn() };
}

describe('preferSecretService', () => {
  it.each([
    ['Hyprland', { XDG_CURRENT_DESKTOP: 'Hyprland' }],
    ['sway', { XDG_CURRENT_DESKTOP: 'sway', DESKTOP_SESSION: 'sway' }],
    ['niri', { XDG_CURRENT_DESKTOP: 'niri' }],
    ['no desktop variables', {}],
  ])('uses the Secret Service on %s', (_name, env) => {
    const line = commandLine();
    expect(preferSecretService(line, 'linux', env, noKwalletConfig)).toBe(true);
    expect(line.appendSwitch).toHaveBeenCalledWith('password-store', 'gnome-libsecret');
  });

  it.each([
    ['GNOME', { XDG_CURRENT_DESKTOP: 'GNOME' }],
    ['Ubuntu GNOME', { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }],
    ['Budgie on GNOME', { XDG_CURRENT_DESKTOP: 'Budgie:GNOME' }],
    ['KDE Plasma', { XDG_CURRENT_DESKTOP: 'KDE' }],
    ['a KDE session', { KDE_FULL_SESSION: 'true' }],
    ['a Plasma session name', { DESKTOP_SESSION: 'plasma' }],
    ['Cinnamon', { XDG_CURRENT_DESKTOP: 'X-Cinnamon' }],
    ['XFCE', { XDG_CURRENT_DESKTOP: 'XFCE' }],
    ['a GNOME session name', { DESKTOP_SESSION: 'gnome-xorg' }],
  ])('leaves Chromium\'s choice on %s', (_name, env) => {
    const line = commandLine();
    expect(preferSecretService(line, 'linux', env, noKwalletConfig)).toBe(false);
    expect(line.appendSwitch).not.toHaveBeenCalled();
  });

  it.each([
    ['KDE Plasma', { XDG_CURRENT_DESKTOP: 'KDE' }],
    ['a KDE session', { KDE_FULL_SESSION: 'true' }],
    ['a Plasma session name', { DESKTOP_SESSION: 'plasma' }],
  ])('uses the Secret Service on %s with KWallet turned off', (_name, env) => {
    const line = commandLine();
    expect(preferSecretService(line, 'linux', env, () => '[Wallet]\nEnabled=false\n')).toBe(true);
    expect(line.appendSwitch).toHaveBeenCalledWith('password-store', 'gnome-libsecret');
  });

  it('leaves KWallet to Chromium on KDE when it is on, and KWallet settings alone on GNOME', () => {
    const kde = commandLine();
    expect(preferSecretService(kde, 'linux', { XDG_CURRENT_DESKTOP: 'KDE' }, () => '[Wallet]\nEnabled=true\n')).toBe(false);
    const gnome = commandLine();
    expect(preferSecretService(gnome, 'linux', { XDG_CURRENT_DESKTOP: 'GNOME' }, () => '[Wallet]\nEnabled=false\n')).toBe(false);
    expect([...kde.appendSwitch.mock.calls, ...gnome.appendSwitch.mock.calls]).toEqual([]);
  });

  it('keeps an explicit --password-store', () => {
    const line = commandLine(['password-store']);
    expect(preferSecretService(line, 'linux', { XDG_CURRENT_DESKTOP: 'Hyprland' })).toBe(false);
    expect(line.appendSwitch).not.toHaveBeenCalled();
  });

  it.each(['darwin', 'win32'] as const)('does nothing on %s', (platform) => {
    const line = commandLine();
    expect(preferSecretService(line, platform, {})).toBe(false);
    expect(line.appendSwitch).not.toHaveBeenCalled();
  });
});

describe('allowSystemKeyringInE2E', () => {
  function e2eCommandLine(passwordStore: string) {
    return { getSwitchValue: vi.fn(() => passwordStore), removeSwitch: vi.fn() };
  }

  it('drops the basic store Playwright adds when the run provides a keyring', () => {
    const line = e2eCommandLine('basic');
    expect(allowSystemKeyringInE2E(line, false, { HACKDESK_E2E_SYSTEM_KEYRING: '1' })).toBe(true);
    expect(line.removeSwitch).toHaveBeenCalledWith('password-store');
  });

  it.each([
    ['a packaged build', true, { HACKDESK_E2E_SYSTEM_KEYRING: '1' }, 'basic'],
    ['a run without a keyring', false, {}, 'basic'],
    ['a store chosen on purpose', false, { HACKDESK_E2E_SYSTEM_KEYRING: '1' }, 'gnome-libsecret'],
  ])('keeps the switch in %s', (_name, isPackaged, env, store) => {
    const line = e2eCommandLine(store);
    expect(allowSystemKeyringInE2E(line, isPackaged, env)).toBe(false);
    expect(line.removeSwitch).not.toHaveBeenCalled();
  });
});

describe('isKwalletDisabled', () => {
  it.each([
    ['[Wallet]\nEnabled=false\n', true],
    ['[Wallet]\r\nFirst Use=false\r\nEnabled = 0\r\n', true],
    ['[Wallet]\nEnabled=true\n', false],
    ['[Wallet]\nFirst Use=false\n', false],
    ['[Auto Allow]\nEnabled=false\n[Wallet]\nUse One Wallet=true\n', false],
    ['', false],
    [null, false],
  ])('reads %j as %s', (config, disabled) => {
    expect(isKwalletDisabled(config)).toBe(disabled);
  });
});
