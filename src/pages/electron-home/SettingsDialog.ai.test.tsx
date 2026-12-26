import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { PluginDataUpdate, PluginDataUpdateResult } from '@/lib/user-plugins';
import { aiSettingsWith, createFakeAi, receiveAiSettings } from '@/test/fake-ai';

import { defaultAiSettings } from '../../../plugins/hackdesk.ai/settings';
import { setBuiltInsOff } from './plugins';
import { renderSettingsDialog } from './SettingsDialog.test-utils';

const setData = vi.fn(async ({ value }: PluginDataUpdate): Promise<PluginDataUpdateResult> => ({ value }));
const fake = createFakeAi();

beforeEach(() => {
  vi.clearAllMocks();
  receiveAiSettings(aiSettingsWith(['claude'], { translateLanguage: 'Japanese' }));
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    app: { setThemeSurface: async () => undefined },
    settings: { get: async () => ({}), update: async () => ({}) },
    agentBridge: { getInfo: async () => ({ running: false, skills: [], command: null }) },
    plugins: { ...fake.plugins, setData },
  } as unknown as typeof window.hackdeskAPI;
});
afterEach(() => { delete window.hackdeskAPI; });

const openAiPage = async () => {
  fireEvent.click(screen.getByRole('tab', { name: 'AI (Experimental)' }));
  const page = document.querySelector<HTMLElement>('[data-settings-tab="ai"]')!;
  await within(page).findByLabelText('Translate into');
  return page;
};

describe('SettingsDialog: AI', () => {
  it('has the settings of the AI plugin, then agent access, and starts no provider before that page is shown', async () => {
    renderSettingsDialog();
    await waitFor(() => expect(document.querySelector('[data-settings-tab="ai"] input')).not.toBeNull());
    // Long enough for a check to begin.
    await act(() => new Promise((resolve) => { setTimeout(resolve, 100); }));
    expect(fake.check).not.toHaveBeenCalled();
    const page = await openAiPage();
    await waitFor(() => expect(fake.check).toHaveBeenCalled());
    const headings = [...page.querySelectorAll('h2, h3')].map(({ textContent }) => textContent);
    expect(headings).toEqual(['Providers', 'In the editor', 'Custom commands', 'Agent access']);
  });

  it('finds them from the search', async () => {
    renderSettingsDialog();
    await waitFor(() => expect(document.querySelector('[data-settings-tab="ai"] input')).not.toBeNull());
    fireEvent.change(screen.getByLabelText('Search settings'), { target: { value: 'translate into' } });
    fireEvent.click(screen.getByLabelText('Translate into, AI (Experimental)'));
    await waitFor(() => expect(screen.getByLabelText('Translate into', { exact: true })).toHaveFocus());
  });

  it('resets only agent access while the AI plugin is off, and says so', async () => {
    setBuiltInsOff(['hackdesk.ai']);
    try {
      renderSettingsDialog();
      fireEvent.click(screen.getByRole('tab', { name: 'AI (Experimental)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reset AI (Experimental) settings to defaults' }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog).toHaveTextContent('Turns agent access off.');
      expect(dialog).not.toHaveTextContent('Turns providers off');
    } finally {
      act(() => { setBuiltInsOff([]); });
    }
  });

  it('puts them back with the page\'s Reset, and says when that failed', async () => {
    const error = vi.spyOn(toast, 'error');
    renderSettingsDialog();
    await openAiPage();
    const reset = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset AI (Experimental) settings to defaults' }));
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Reset/ }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    };
    await reset();
    await waitFor(() => expect(Object.fromEntries(setData.mock.calls.map(([{ key, value }]) => [key, value]))).toEqual(defaultAiSettings));
    expect(error).not.toHaveBeenCalled();
    setData.mockImplementation(async () => ({ value: undefined, error: 'Disk full' }));
    await reset();
    await waitFor(() => expect(error).toHaveBeenCalledWith('Disk full'));
  });
});
