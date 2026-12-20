import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { defaultQuickCaptureSettings, type QuickCaptureSettings } from '@/lib/settings';

import { QuickCaptureSettingsSection } from './QuickCaptureSettingsSection';

function installApi(
  saved: Partial<QuickCaptureSettings>,
  { platform = 'linux', trayAvailable = true }: { platform?: string; trayAvailable?: boolean } = {},
) {
  let stored = { ...defaultQuickCaptureSettings, ...saved };
  const settings = {
    get: vi.fn(async () => ({ quickCapture: stored })),
    update: vi.fn(async (update: { quickCapture: Partial<QuickCaptureSettings> }) => {
      stored = { ...stored, ...update.quickCapture };
      return { quickCapture: stored };
    }),
  };
  const app = { getTrayAvailable: vi.fn(async () => trayAvailable) };
  window.hackdeskAPI = { platform, settings, app } as never;
  return { settings, app };
}

describe('QuickCaptureSettingsSection', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
  });

  it('shows and saves whether Quick Hack stays open after capture', async () => {
    const { settings } = installApi({ keepOpen: false });
    render(<QuickCaptureSettingsSection active />);
    const toggle = screen.getByRole('switch', { name: 'Keep open after capture' });

    await waitFor(() => expect(toggle).not.toHaveAttribute('aria-disabled', 'true'));
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ quickCapture: { keepOpen: true } }));
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it.each(['linux', 'win32'])('saves whether HackDesk keeps running in the tray on %s', async (platform) => {
    const { settings } = installApi({}, { platform });
    render(<QuickCaptureSettingsSection active />);
    const toggle = screen.getByRole('switch', { name: 'Keep running in the tray' });

    await waitFor(() => expect(toggle).not.toHaveAttribute('aria-disabled', 'true'));
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ quickCapture: { keepRunningInTray: true } }));
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it('turns the tray setting off and says why on a Linux desktop without a tray', async () => {
    const { app } = installApi({ keepRunningInTray: true }, { trayAvailable: false });
    render(<QuickCaptureSettingsSection active />);
    const toggle = screen.getByRole('switch', { name: 'Keep running in the tray' });

    await waitFor(() => expect(app.getTrayAvailable).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(/Your desktop shows no tray icons/)).toBeInTheDocument());
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(toggle).not.toBeChecked();
  });

  it('tells the Startup section whether there is a tray to start in', async () => {
    installApi({ keepRunningInTray: false });
    const onTrayReadyChange = vi.fn();
    render(<QuickCaptureSettingsSection active onTrayReadyChange={onTrayReadyChange} />);
    const toggle = screen.getByRole('switch', { name: 'Keep running in the tray' });

    await waitFor(() => expect(toggle).not.toHaveAttribute('aria-disabled', 'true'));
    expect(onTrayReadyChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(toggle);

    await waitFor(() => expect(onTrayReadyChange).toHaveBeenLastCalledWith(true));
  });

  it('leaves the tray setting out on macOS, which keeps running in the menu bar', async () => {
    const { app, settings } = installApi({}, { platform: 'darwin' });
    render(<QuickCaptureSettingsSection active />);

    await waitFor(() => expect(settings.get).toHaveBeenCalled());
    expect(screen.queryByRole('switch', { name: 'Keep running in the tray' })).not.toBeInTheDocument();
    expect(app.getTrayAvailable).not.toHaveBeenCalled();
  });

  it('resets Quick Hack and the tray from the page Reset', async () => {
    const { settings } = installApi({ keepOpen: true, keepRunningInTray: true });
    const { rerender } = render(<QuickCaptureSettingsSection active />);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Keep open after capture' })).toBeChecked());

    rerender(<QuickCaptureSettingsSection active resetSignal={1} />);

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({
      quickCapture: { keepOpen: false, keepRunningInTray: false },
    }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Keep open after capture' })).not.toBeChecked());
    expect(screen.getByRole('switch', { name: 'Keep running in the tray' })).not.toBeChecked();
  });
});
