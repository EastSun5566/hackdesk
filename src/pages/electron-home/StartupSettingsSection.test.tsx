import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ElectronSettingsUpdate, LoginItemState } from '@/lib/electron-api';
import { defaultStartupSettings, defaultTraySettings, type AppSettings, type StartupSettings } from '@/lib/settings';

import { StartupSettingsSection } from './StartupSettingsSection';

const supported: LoginItemState = { supported: true, openAtLogin: false, requiresApproval: false, managedElsewhere: false };

function installApi(
  { loginItem = supported, startup = {}, keepRunning = true, trayAvailable = true, platform = 'linux' }: {
    loginItem?: Partial<LoginItemState>;
    startup?: Partial<StartupSettings>;
    keepRunning?: boolean;
    trayAvailable?: boolean;
    platform?: string;
  } = {},
) {
  let stored: Pick<AppSettings, 'startup' | 'tray'> = {
    startup: { ...defaultStartupSettings, ...startup },
    tray: { ...defaultTraySettings, keepRunning },
  };
  let item = { ...supported, ...loginItem };
  const settings = {
    get: vi.fn(async () => stored),
    update: vi.fn(async (update: ElectronSettingsUpdate) => {
      stored = { startup: update.startup ?? stored.startup, tray: { ...stored.tray, ...update.tray } };
      return stored;
    }),
  };
  const app = {
    getTrayAvailable: vi.fn(async () => trayAvailable),
    getLoginItem: vi.fn(async () => item),
    setLoginItem: vi.fn(async (openAtLogin: boolean) => {
      item = { ...item, openAtLogin };
      return item;
    }),
  };
  window.hackdeskAPI = { platform, settings, app } as never;
  return { settings, app };
}

const openAtLogin = () => screen.getByRole('switch', { name: 'Open at login' });
const startInBackground = () => screen.getByRole('switch', { name: 'Start in background' });
const keepRunningInTray = () => screen.getByRole('switch', { name: 'Keep running in the tray' });

describe('StartupSettingsSection', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
  });

  it('turns opening at login on and off through the system', async () => {
    const { app } = installApi();
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(openAtLogin()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(openAtLogin()).not.toBeChecked();
    fireEvent.click(openAtLogin());

    await waitFor(() => expect(app.setLoginItem).toHaveBeenCalledWith(true));
    await waitFor(() => expect(openAtLogin()).toBeChecked());
    fireEvent.click(openAtLogin());

    await waitFor(() => expect(app.setLoginItem).toHaveBeenLastCalledWith(false));
    await waitFor(() => expect(openAtLogin()).not.toBeChecked());
  });

  it('saves Start in background once HackDesk opens at login and has a tray to wait in', async () => {
    const { settings } = installApi({ loginItem: { openAtLogin: true } });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(startInBackground()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(startInBackground()).not.toBeChecked();
    fireEvent.click(startInBackground());

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ startup: { startInBackground: true } }));
    await waitFor(() => expect(startInBackground()).toBeChecked());
  });

  it.each(['linux', 'win32'])('needs Keep running in the tray to start in the background on %s', async (platform) => {
    installApi({ platform, keepRunning: false, loginItem: { openAtLogin: true }, startup: { startInBackground: true } });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(screen.getByText(/Needs Keep running in the tray/)).toBeInTheDocument());
    await waitFor(() => expect(keepRunningInTray()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(startInBackground()).toHaveAttribute('aria-disabled', 'true');
    expect(startInBackground()).not.toBeChecked();

    fireEvent.click(keepRunningInTray());

    await waitFor(() => expect(startInBackground()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(startInBackground()).toBeChecked();
  });

  it.each(['linux', 'win32'])('saves whether HackDesk keeps running in the tray on %s', async (platform) => {
    const { settings } = installApi({ platform, keepRunning: false });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(keepRunningInTray()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(keepRunningInTray()).not.toBeChecked();
    fireEvent.click(keepRunningInTray());

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ tray: { keepRunning: true } }));
    await waitFor(() => expect(keepRunningInTray()).toBeChecked());
  });

  it('turns both tray settings off and says why on a Linux desktop without a tray', async () => {
    installApi({ trayAvailable: false, loginItem: { openAtLogin: true }, startup: { startInBackground: true } });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(screen.getByText(/Your desktop shows no tray icons/)).toBeInTheDocument());
    expect(keepRunningInTray()).toHaveAttribute('aria-disabled', 'true');
    expect(keepRunningInTray()).not.toBeChecked();
    expect(startInBackground()).toHaveAttribute('aria-disabled', 'true');
    expect(startInBackground()).not.toBeChecked();
  });

  it('waits in the menu bar on macOS, without the tray setting', async () => {
    const { app } = installApi({ platform: 'darwin', keepRunning: false, loginItem: { openAtLogin: true } });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(startInBackground()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByText(/waits in the menu bar/)).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Keep running in the tray' })).not.toBeInTheDocument();
    expect(app.getTrayAvailable).not.toHaveBeenCalled();
  });

  it('leaves Start in background off while HackDesk does not open at login', async () => {
    const { app } = installApi();
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(app.getLoginItem).toHaveBeenCalled());
    await waitFor(() => expect(openAtLogin()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(startInBackground()).toHaveAttribute('aria-disabled', 'true');
  });

  it('tells macOS users to finish in System Settings', async () => {
    installApi({ platform: 'darwin', loginItem: { openAtLogin: true, requiresApproval: true } });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(screen.getByText(/allow HackDesk in System Settings, General, Login Items/)).toBeInTheDocument());
    expect(openAtLogin()).toBeChecked();
  });

  it('leaves a startup entry the user wrote to the desktop', async () => {
    const { app } = installApi({ loginItem: { openAtLogin: true, managedElsewhere: true } });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(screen.getByText(/A startup entry you added yourself/)).toBeInTheDocument());
    expect(openAtLogin()).toBeChecked();
    expect(openAtLogin()).toHaveAttribute('aria-disabled', 'true');
    // That entry starts HackDesk without the login flag, so it always opens a window.
    expect(startInBackground()).toHaveAttribute('aria-disabled', 'true');
    expect(app.setLoginItem).not.toHaveBeenCalled();
  });

  it('says when this copy cannot open at login', async () => {
    installApi({ loginItem: { supported: false } });
    render(<StartupSettingsSection active />);

    await waitFor(() => expect(screen.getByText('This copy of HackDesk cannot open at login.')).toBeInTheDocument());
    expect(openAtLogin()).toHaveAttribute('aria-disabled', 'true');
  });

  it('turns them all off from the page Reset', async () => {
    const { app, settings } = installApi({ loginItem: { openAtLogin: true }, startup: { startInBackground: true } });
    const { rerender } = render(<StartupSettingsSection active />);
    await waitFor(() => expect(startInBackground()).toBeChecked());

    rerender(<StartupSettingsSection active resetSignal={1} />);

    await waitFor(() => expect(app.setLoginItem).toHaveBeenCalledWith(false));
    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({
      startup: defaultStartupSettings, tray: { keepRunning: false },
    }));
    await waitFor(() => expect(openAtLogin()).not.toBeChecked());
    await waitFor(() => expect(keepRunningInTray()).not.toBeChecked());
  });
});
