import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DictationStatus } from '../../../plugins/hackdesk.dictation/dictation';
import { createFakeDictation } from '@/test/fake-dictation';
import { defaultSettings, type DictationSettings } from '@/lib/settings';

import { DictationSettingsPanel } from './DictationSettingsPanel';

const confirmDialogMock = vi.hoisted(() => vi.fn());

vi.mock('@/components/ConfirmDialogHost', () => ({
  confirmDialog: confirmDialogMock,
}));

function installApi(status: DictationStatus, initial: DictationSettings = defaultSettings.dictation, confirmed = true, download?: (locale: string, onProgress: (fraction: number) => void) => Promise<boolean>) {
  confirmDialogMock.mockResolvedValue({ confirmed });
  let dictation = initial;
  const update = vi.fn(async (input: { dictation: DictationSettings }) => {
    dictation = input.dictation;
    return { dictation };
  });
  const { plugins, install, removeModel, cancel } = createFakeDictation({ status: async () => status, install: download });
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    settings: { get: vi.fn(async () => ({ dictation })), update },
    app: { confirm: vi.fn(async () => ({ confirmed })) },
    plugins,
  } as unknown as typeof window.hackdeskAPI;
  return { update, install, removeModel, cancel };
}

const ready: DictationStatus = { available: true, message: null, locales: ['en-US', 'zh-TW'], installed: ['en-US'], suggested: 'en-US' };

afterEach(() => {
  delete window.hackdeskAPI;
});

describe('DictationSettingsPanel', () => {
  it('explains why dictation is unavailable instead of offering it', async () => {
    installApi({ ...ready, available: false, message: 'Dictation needs macOS 26 or later.', locales: [] });
    render(<DictationSettingsPanel active />);
    expect(await screen.findByText('Dictation needs macOS 26 or later.')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('turns on only after consent', async () => {
    const { update } = installApi(ready, defaultSettings.dictation, false);
    render(<DictationSettingsPanel active />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Dictate into notes' }));
    await waitFor(() => expect(confirmDialogMock).toHaveBeenCalled());
    expect(update).not.toHaveBeenCalled();
  });

  it('offers a download for a language that is not installed yet', async () => {
    const { install } = installApi(ready, { enabled: true, locale: 'zh-TW' });
    render(<DictationSettingsPanel active />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(install).toHaveBeenCalledWith('zh-TW', expect.any(Function)));
  });

  it('shows how far a download is, and cancels it', async () => {
    const status = { ...ready, installed: [], model: { bytes: 850_423_456, installed: false } };
    let end!: (installed: boolean) => void;
    const { cancel } = installApi(status, { enabled: true, locale: null }, true, (_locale, onProgress) => {
      onProgress(0.5);
      return new Promise((resolve) => { end = resolve; });
    });
    render(<DictationSettingsPanel active />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    expect(await screen.findByRole('meter', { name: 'Downloading the speech model' })).toHaveAttribute('aria-valuenow', '50');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledOnce();
    end(false);
    expect(await screen.findByRole('button', { name: 'Download' })).toBeEnabled();
  });

  it('downloads and deletes the one model for every language where HackDesk brings its own', async () => {
    const status = { ...ready, installed: [], model: { bytes: 850_423_456, installed: false } };
    const { install } = installApi(status, { enabled: true, locale: 'zh-TW' });
    const { unmount } = render(<DictationSettingsPanel active />);
    expect(await screen.findByText('The speech model needs a one-time download (850 MB)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(install).toHaveBeenCalled());
    unmount();

    const { removeModel } = installApi({ ...status, installed: ready.locales, model: { ...status.model, installed: true } }, { enabled: true, locale: 'zh-TW' });
    render(<DictationSettingsPanel active />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(removeModel).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });
});
