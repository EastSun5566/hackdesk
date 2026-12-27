import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialogHost, resetConfirmDialogs } from '@/components/ConfirmDialogHost';
import { toast } from '@/components/ui/toast';
import type { PluginDataUpdate, PluginDataUpdateResult } from '@/lib/user-plugins';
import { createFakeDictation, receiveDictationSettings } from '@/test/fake-dictation';

import type { DictationStatus } from '../../../plugins/hackdesk.dictation/dictation';
import type { DictationSettings } from '../../../plugins/hackdesk.dictation/settings';
import { setBuiltInsOff, usePluginContributions } from './plugins';
import { PluginSettings } from './PluginSettings';
import { renderSettingsDialog } from './SettingsDialog.test-utils';

const setData = vi.fn<(update: PluginDataUpdate) => Promise<PluginDataUpdateResult>>();
const saved = () => setData.mock.calls.map(([{ id, key, value }]) => [id, key, value]);

function Page({ active }: { active: boolean }) {
  return usePluginContributions().settings.filter(({ page }) => page === 'dictation').map((entry) => <PluginSettings key={entry.key} entry={entry} active={active} />);
}

const ready: DictationStatus = { available: true, message: null, locales: ['en-US', 'zh-TW'], installed: ['en-US'], suggested: 'en-US' };
const withModel = (installed: boolean): DictationStatus => ({ ...ready, installed: installed ? ready.locales : [], model: { bytes: 850_423_456, installed } });

function setup(status: DictationStatus, settings: DictationSettings = { enabled: false, locale: null }, install?: (locale: string, onProgress: (fraction: number) => void) => Promise<boolean>) {
  receiveDictationSettings(settings);
  const fake = createFakeDictation({ status: async () => status, install });
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    app: { setThemeSurface: async () => undefined },
    settings: { get: async () => ({}), update: async () => ({}) },
    agentBridge: { getInfo: async () => ({ running: false, skills: [], command: null }) },
    plugins: { ...fake.plugins, setData },
  } as unknown as typeof window.hackdeskAPI;
  return fake;
}

function openPage(...given: Parameters<typeof setup>) {
  const fake = setup(...given);
  return { ...fake, ...render(<><Page active /><ConfirmDialogHost /></>) };
}

const turnOn = async (answer: 'Turn On' | 'Cancel') => {
  fireEvent.click(await screen.findByRole('switch', { name: 'Dictate into notes' }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: answer }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
};

beforeEach(() => { setData.mockReset().mockImplementation(async ({ value }) => ({ value })); });
afterEach(() => {
  resetConfirmDialogs();
  delete window.hackdeskAPI;
});

describe('the settings of the dictation plugin', () => {
  it('explain why dictation is unavailable instead of offering it', async () => {
    openPage({ ...ready, available: false, message: 'Dictation needs macOS 26 or later.', locales: [] });
    expect(await screen.findByText('Dictation needs macOS 26 or later.')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('turn it on only after consent', async () => {
    openPage(ready);
    await turnOn('Cancel');
    expect(setData).not.toHaveBeenCalled();
    await turnOn('Turn On');
    expect(saved()).toEqual([['hackdesk.dictation', 'enabled', true]]);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Dictate into notes' })).toBeChecked());
  });

  it('follow what another window changes', async () => {
    openPage(ready);
    expect(await screen.findByRole('switch', { name: 'Dictate into notes' })).not.toBeChecked();
    receiveDictationSettings({ enabled: true, locale: 'zh-TW' });
    expect(await screen.findByRole('combobox', { name: 'Language' })).toHaveTextContent('Chinese (Taiwan)');
  });

  it('say when a change could not be saved', async () => {
    openPage(ready, { enabled: true, locale: null });
    setData.mockResolvedValue({ value: undefined, error: 'Disk full' });
    fireEvent.click(await screen.findByRole('switch', { name: 'Dictate into notes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full');
  });

  it('offer a download for a language that is not installed yet', async () => {
    const { install } = openPage(ready, { enabled: true, locale: 'zh-TW' });
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(install).toHaveBeenCalledWith('zh-TW', expect.any(Function)));
  });

  it('show how far a download is, and cancel it', async () => {
    const { cancel } = openPage(withModel(false), { enabled: true, locale: null }, (_locale, onProgress) => {
      onProgress(0.5);
      return new Promise(() => undefined);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    expect(await screen.findByRole('meter', { name: 'Downloading the speech model' })).toHaveAttribute('aria-valuenow', '50');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Download' })).toBeEnabled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('cancel a download when Settings closes', async () => {
    const { cancel, install, unmount } = openPage(withModel(false), { enabled: true, locale: null }, () => new Promise(() => undefined));
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(install).toHaveBeenCalled());
    unmount();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('download and delete the one model for every language where HackDesk brings its own', async () => {
    const { install, unmount } = openPage(withModel(false), { enabled: true, locale: 'zh-TW' });
    expect(await screen.findByText('The speech model needs a one-time download (850 MB)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(install).toHaveBeenCalled());
    unmount();

    const { removeModel } = openPage(withModel(true), { enabled: true, locale: 'zh-TW' });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(removeModel).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('take their page with them when the plugin is turned off', async () => {
    setup(ready);
    renderSettingsDialog();
    const page = () => screen.queryByRole('tab', { name: 'Dictation (Experimental)' });
    const heading = () => document.querySelector('header h2');
    fireEvent.click(page()!);
    expect(heading()).toHaveTextContent('Dictation');
    try {
      act(() => setBuiltInsOff(['hackdesk.dictation']));
      expect(page()).toBeNull();
      expect(heading()).toHaveTextContent('General');
      fireEvent.change(screen.getByRole('combobox', { name: 'Search settings' }), { target: { value: 'dictation' } });
      // Its switch on the Plugins page is still found.
      expect(screen.queryAllByRole('option').map(option => option.getAttribute('aria-label')).filter(label => !label?.endsWith(', Plugins'))).toEqual([]);
      fireEvent.change(screen.getByRole('combobox', { name: 'Search settings' }), { target: { value: '' } });
      act(() => setBuiltInsOff([]));
      expect(page()).not.toBeNull();
    } finally {
      act(() => setBuiltInsOff([]));
    }
  });

  it('are on their page in Settings, which checks nothing before it is shown and resets them', async () => {
    const error = vi.spyOn(toast, 'error');
    const { status } = setup(ready, { enabled: true, locale: 'zh-TW' });
    renderSettingsDialog();
    await waitFor(() => expect(document.querySelector('[data-settings-tab="dictation"] h3')).toHaveTextContent('Speech to text'));
    expect(status).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Dictation (Experimental)' }));
    await waitFor(() => expect(status).toHaveBeenCalled());
    const reset = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset Dictation (Experimental) settings to defaults' }));
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reset Dictation' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    };
    await reset();
    expect(saved()).toEqual([['hackdesk.dictation', 'enabled', false], ['hackdesk.dictation', 'locale', null]]);
    expect(error).not.toHaveBeenCalled();
    setData.mockResolvedValue({ value: undefined, error: 'Disk full' });
    await reset();
    await waitFor(() => expect(error).toHaveBeenCalledWith('Disk full'));
  });
});
