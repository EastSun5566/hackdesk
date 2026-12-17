import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { DesktopEntryStatus } from '@/lib/electron-api';

import { DesktopEntrySettings } from './DesktopEntrySettings';

vi.mock('@/components/ui/toast', () => ({ toast: { error: vi.fn() } }));

function installApi(status: DesktopEntryStatus, set = vi.fn(async (installed: boolean) => (installed ? 'installed' : 'missing'))) {
  window.hackdeskAPI = {
    app: { getDesktopEntryStatus: vi.fn(async () => status), setDesktopEntryInstalled: set },
  } as never;
  return set;
}

describe('DesktopEntrySettings', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
    vi.clearAllMocks();
  });

  it('adds HackDesk to the applications menu, then removes it', async () => {
    const set = installApi('missing');
    render(<DesktopEntrySettings />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add to Menu' }));

    expect(set).toHaveBeenCalledWith(true);
    expect(await screen.findByText(/HackDesk is in your applications menu/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(set).toHaveBeenLastCalledWith(false);
    expect(await screen.findByRole('button', { name: 'Add to Menu' })).toBeInTheDocument();
  });

  it('shows nothing outside a Linux AppImage', async () => {
    installApi('unavailable');
    const { container } = render(<DesktopEntrySettings />);

    await waitFor(() => expect(window.hackdeskAPI?.app.getDesktopEntryStatus).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('offers no button for an entry another installer wrote', async () => {
    installApi('external');
    render(<DesktopEntrySettings />);

    expect(await screen.findByText('Another installer added HackDesk to your applications menu.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says so when the entry cannot be written', async () => {
    installApi('missing', vi.fn(async () => {
      throw new Error('EACCES');
    }));
    render(<DesktopEntrySettings />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add to Menu' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't add HackDesk to the applications menu."));
    expect(screen.getByRole('button', { name: 'Add to Menu' })).not.toBeDisabled();
  });
});
