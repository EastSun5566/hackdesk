import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { defaultQuickCaptureSettings, type QuickCaptureSettings } from '@/lib/settings';

import { QuickCaptureSettingsSection } from './QuickCaptureSettingsSection';

function installApi(saved: Partial<QuickCaptureSettings>) {
  let stored = { ...defaultQuickCaptureSettings, ...saved };
  const settings = {
    get: vi.fn(async () => ({ quickCapture: stored })),
    update: vi.fn(async (update: { quickCapture: Partial<QuickCaptureSettings> }) => {
      stored = { ...stored, ...update.quickCapture };
      return { quickCapture: stored };
    }),
  };
  window.hackdeskAPI = { platform: 'linux', settings } as never;
  return { settings };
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

  it('resets Quick Hack from the page Reset', async () => {
    const { settings } = installApi({ keepOpen: true });
    const { rerender } = render(<QuickCaptureSettingsSection active />);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Keep open after capture' })).toBeChecked());

    rerender(<QuickCaptureSettingsSection active resetSignal={1} />);

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ quickCapture: { keepOpen: false } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Keep open after capture' })).not.toBeChecked());
  });
});
