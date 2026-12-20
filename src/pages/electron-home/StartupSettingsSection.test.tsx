import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LoginItemState } from '@/lib/electron-api';
import { defaultStartupSettings, type StartupSettings } from '@/lib/settings';

import { StartupSettingsSection } from './StartupSettingsSection';

const supported: LoginItemState = { supported: true, openAtLogin: false, requiresApproval: false, managedElsewhere: false };

function installApi(
  { loginItem = supported, startup = {}, platform = 'linux' }: {
    loginItem?: Partial<LoginItemState>;
    startup?: Partial<StartupSettings>;
    platform?: string;
  } = {},
) {
  let stored = { ...defaultStartupSettings, ...startup };
  let item = { ...supported, ...loginItem };
  const settings = {
    get: vi.fn(async () => ({ startup: stored })),
    update: vi.fn(async (update: { startup: StartupSettings }) => {
      stored = update.startup;
      return { startup: stored };
    }),
  };
  const app = {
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

describe('StartupSettingsSection', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
  });

  it('turns opening at login on and off through the system', async () => {
    const { app } = installApi();
    render(<StartupSettingsSection active trayReady />);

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
    render(<StartupSettingsSection active trayReady />);

    await waitFor(() => expect(startInBackground()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(startInBackground()).not.toBeChecked();
    fireEvent.click(startInBackground());

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ startup: { startInBackground: true } }));
    await waitFor(() => expect(startInBackground()).toBeChecked());
  });

  it.each(['linux', 'win32'])('needs Keep running in the tray to start in the background on %s', async (platform) => {
    installApi({ platform, loginItem: { openAtLogin: true }, startup: { startInBackground: true } });
    render(<StartupSettingsSection active trayReady={false} />);

    await waitFor(() => expect(screen.getByText(/Needs Keep running in the tray/)).toBeInTheDocument());
    expect(startInBackground()).toHaveAttribute('aria-disabled', 'true');
    expect(startInBackground()).not.toBeChecked();
  });

  it('waits in the menu bar on macOS, without the tray setting', async () => {
    installApi({ platform: 'darwin', loginItem: { openAtLogin: true } });
    render(<StartupSettingsSection active trayReady={false} />);

    await waitFor(() => expect(startInBackground()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByText(/waits in the menu bar/)).toBeInTheDocument();
  });

  it('leaves Start in background off while HackDesk does not open at login', async () => {
    const { app } = installApi();
    render(<StartupSettingsSection active trayReady />);

    await waitFor(() => expect(app.getLoginItem).toHaveBeenCalled());
    await waitFor(() => expect(openAtLogin()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(startInBackground()).toHaveAttribute('aria-disabled', 'true');
  });

  it('tells macOS users to finish in System Settings', async () => {
    installApi({ platform: 'darwin', loginItem: { openAtLogin: true, requiresApproval: true } });
    render(<StartupSettingsSection active trayReady={false} />);

    await waitFor(() => expect(screen.getByText(/allow HackDesk in System Settings, General, Login Items/)).toBeInTheDocument());
    expect(openAtLogin()).toBeChecked();
  });

  it('leaves a startup entry the user wrote to the desktop', async () => {
    const { app } = installApi({ loginItem: { openAtLogin: true, managedElsewhere: true } });
    render(<StartupSettingsSection active trayReady />);

    await waitFor(() => expect(screen.getByText(/A startup entry you added yourself/)).toBeInTheDocument());
    expect(openAtLogin()).toBeChecked();
    expect(openAtLogin()).toHaveAttribute('aria-disabled', 'true');
    // That entry starts HackDesk without the login flag, so it always opens a window.
    expect(startInBackground()).toHaveAttribute('aria-disabled', 'true');
    expect(app.setLoginItem).not.toHaveBeenCalled();
  });

  it('says when this copy cannot open at login', async () => {
    installApi({ loginItem: { supported: false } });
    render(<StartupSettingsSection active trayReady />);

    await waitFor(() => expect(screen.getByText('This copy of HackDesk cannot open at login.')).toBeInTheDocument());
    expect(openAtLogin()).toHaveAttribute('aria-disabled', 'true');
  });

  it('turns both off from the page Reset', async () => {
    const { app, settings } = installApi({ loginItem: { openAtLogin: true }, startup: { startInBackground: true } });
    const { rerender } = render(<StartupSettingsSection active trayReady />);
    await waitFor(() => expect(startInBackground()).toBeChecked());

    rerender(<StartupSettingsSection active trayReady resetSignal={1} />);

    await waitFor(() => expect(app.setLoginItem).toHaveBeenCalledWith(false));
    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ startup: defaultStartupSettings }));
    await waitFor(() => expect(openAtLogin()).not.toBeChecked());
  });
});
