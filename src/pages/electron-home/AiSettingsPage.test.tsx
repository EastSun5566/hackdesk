import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiProviderId, AiProviderStatus } from '@/lib/ai';
import { ConfirmDialogHost, resetConfirmDialogs } from '@/components/ConfirmDialogHost';
import type { PluginDataUpdate, PluginDataUpdateResult } from '@/lib/user-plugins';
import { aiSettingsWith, createFakeAi, receiveAiSettings } from '@/test/fake-ai';

import { describeAiProviderStatus } from '../../../plugins/hackdesk.ai/AiSettings';
import { openAiSettings, type AiSettings } from '../../../plugins/hackdesk.ai/settings';
import { pluginData } from './plugin-data';
import { plugins, usePluginContributions } from './plugins';
import { PluginSettings } from './PluginSettings';

const first = { id: '0b6a8f4e-2d64-4f0e-9a6c-3f1f2a1c9d10', name: 'First', prompt: 'One', delivery: 'replace' as const };
const second = { id: '1b6a8f4e-2d64-4f0e-9a6c-3f1f2a1c9d10', name: 'Second', prompt: 'Two', delivery: 'insert-below' as const };

/** The settings as the ⌘K menu has them. */
const aiSettings = openAiSettings({
  get: <Value,>(key: string) => pluginData.get('hackdesk.ai', 'storage', key) as Value | undefined,
  set: (key, value) => pluginData.set('hackdesk.ai', 'storage', key, value),
  onDidChange: listener => pluginData.onDidChange('hackdesk.ai', 'storage', listener),
});

function status(id: AiProviderId, overrides: Partial<AiProviderStatus> = {}): AiProviderStatus {
  return {
    id, enabled: id === 'claude', phase: 'ready', message: null, version: '1', command: `/bin/${id}`,
    plan: null, models: [], usage: null, apiKeyInEnvironment: false, ...overrides,
  };
}

type Setup = { settings?: AiSettings; installed?: AiProviderId[]; claude?: Partial<AiProviderStatus>; active?: boolean };

function Page({ active }: { active: boolean }) {
  return usePluginContributions().settings.map((entry) => <PluginSettings key={entry.key} entry={entry} active={active} />);
}

/** Shows the page. `saved` is what is kept, and `failNextSave` makes the next save fail. */
function openPage({ settings = aiSettingsWith(['claude'], { customCommands: [first, second] }), installed = ['codex', 'claude'], claude, active = true }: Setup = {}) {
  let ai = settings;
  receiveAiSettings(ai);
  const setData = vi.fn(async ({ id, kind, key, value }: PluginDataUpdate): Promise<PluginDataUpdateResult> => {
    expect({ id, kind }).toEqual({ id: 'hackdesk.ai', kind: 'storage' });
    ai = { ...ai, [key]: value };
    return { value };
  });
  const { check, plugins: { runInBackground } } = createFakeAi({
    check: async id => installed.includes(id) ? status(id, id === 'claude' ? claude : {}) : status(id, { phase: 'not-installed', command: null }),
  });
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    plugins: { runInBackground, setData },
  } as unknown as typeof window.hackdeskAPI;
  const page = (shown: boolean) => <><Page active={shown} /><ConfirmDialogHost /></>;
  const { rerender } = render(page(active));
  return {
    check,
    saved: () => ai,
    failNextSave: (message: string) => setData.mockImplementationOnce(async ({ key }) => ({ value: ai[key as keyof AiSettings], error: message })),
    show: () => rerender(page(true)),
  };
}

async function choose(select: string, option: string) {
  for (const [role, name] of [['combobox', select], ['option', option]] as const) {
    const element = await screen.findByRole(role, { name });
    fireEvent.pointerDown(element);
    fireEvent.click(element);
  }
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const answer = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
function type(label: string, value: string) {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

afterEach(() => {
  act(() => resetConfirmDialogs());
  delete window.hackdeskAPI;
});

describe('describeAiProviderStatus', () => {
  it('describes each phase, including an idle provider by whether it is on', () => {
    expect(describeAiProviderStatus(undefined)).toBe('Checking…');
    expect(describeAiProviderStatus(status('claude', { phase: 'idle', enabled: true }))).toBe('Not checked yet');
    expect(describeAiProviderStatus(status('claude', { phase: 'idle', enabled: false }))).toBe('Off');
    expect(describeAiProviderStatus(status('claude', { phase: 'checking' }))).toBe('Checking…');
    expect(describeAiProviderStatus(status('claude', { phase: 'not-installed' }))).toBe('Not installed');
    expect(describeAiProviderStatus(status('claude', { phase: 'sign-in-required' }))).toBe('Sign in required');
    expect(describeAiProviderStatus(status('claude', { phase: 'failed' }))).toBe('Needs attention');
    expect(describeAiProviderStatus(status('claude', { plan: 'Pro', models: [{ id: 'm', label: 'M', isDefault: true }] }))).toBe('Pro · 1 models');
    expect(describeAiProviderStatus(status('opencode'))).toBe('Ready');
  });
});

describe('the AI page in Settings', () => {
  it('lists an ACP agent only when it is installed, and always lists Codex and Claude', async () => {
    openPage({ installed: ['opencode'] });
    expect(await screen.findByRole('switch', { name: 'OpenCode' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Codex/ })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Claude/ })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Gemini CLI' })).not.toBeInTheDocument();
  });

  it('checks the providers only once the page is shown, as that starts them', async () => {
    const { check, show } = openPage({ active: false });
    await act(async () => undefined);
    expect(check).not.toHaveBeenCalled();
    show();
    await screen.findByRole('switch', { name: /^Claude/ });
    expect(check.mock.calls.flat().sort()).toEqual(['apple', 'claude', 'codex', 'copilot', 'gemini', 'opencode']);
    await answer('Refresh');
    expect(check).toHaveBeenCalledTimes(7);
    expect(check).toHaveBeenLastCalledWith('claude');
  });

  it('says where the text goes before turning an ACP agent on', async () => {
    const { check, saved } = openPage({ installed: ['opencode'] });
    const toggle = await screen.findByRole('switch', { name: 'OpenCode' });
    fireEvent.click(toggle);
    expect(await screen.findByText(/goes to OpenCode and the model provider it is set up with.*turns off its tools/)).toBeInTheDocument();
    await answer('Cancel');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(toggle).not.toBeChecked();
    expect(saved().providers.opencode.enabled).toBe(false);

    fireEvent.click(toggle);
    await answer('Turn On');
    await waitFor(() => expect(saved().providers.opencode.enabled).toBe(true));
    await waitFor(() => expect(check).toHaveBeenCalledTimes(7));
    expect(check).toHaveBeenLastCalledWith('opencode');
  });

  it('offers Apple Intelligence where it is supported, with no command or model to choose', async () => {
    const { saved } = openPage({ installed: ['apple'] });
    fireEvent.click(await screen.findByRole('switch', { name: 'Apple Intelligence' }));
    expect(await screen.findByText(/stays on this Mac/)).toBeInTheDocument();
    await answer('Turn On');
    await waitFor(() => expect(saved().providers.apple.enabled).toBe(true));
    const card = screen.getByRole('switch', { name: 'Apple Intelligence' }).closest('[data-settings-flush]') as HTMLElement;
    await within(card).findByRole('button', { name: 'Refresh' });
    expect(within(card).queryByLabelText('Command path')).not.toBeInTheDocument();
    expect(within(card).queryByLabelText('Model')).not.toBeInTheDocument();
  });

  it('does not list Apple Intelligence on a computer without it', async () => {
    openPage({ installed: ['codex', 'claude', 'opencode'] });
    await screen.findByRole('switch', { name: 'OpenCode' });
    expect(screen.queryByRole('switch', { name: 'Apple Intelligence' })).not.toBeInTheDocument();
  });

  it('shows an agent that was found but cannot run, with its reason and command path', async () => {
    const { check, show } = openPage({ active: false });
    check.mockImplementation(async id => id === 'gemini'
      ? status(id, { phase: 'failed', message: 'Set the command path.', command: 'C:\\bin\\gemini.cmd' })
      : status(id, { phase: 'not-installed', command: null }));
    show();
    expect(await screen.findByRole('switch', { name: 'Gemini CLI' })).not.toBeChecked();
    expect(screen.getByText('Set the command path.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('C:\\bin\\gemini.cmd')).toBeEnabled();
    expect(screen.queryByRole('switch', { name: 'GitHub Copilot' })).not.toBeInTheDocument();
  });

  it('shows how to sign in, and what is left of the plan', async () => {
    openPage({ claude: { phase: 'sign-in-required', usage: { primary: { usedPercent: 30, windowMinutes: 300, resetsAt: null }, secondary: null } } });
    expect(await screen.findByText('Run `claude auth login` in a terminal, then refresh.')).toBeInTheDocument();
    expect(screen.getByText('5-hour window')).toBeInTheDocument();
    expect(screen.getByText('70% left')).toBeInTheDocument();
  });

  it('keeps a model and a command path, and looks for the command again', async () => {
    const { check, saved } = openPage({ claude: { models: [{ id: 'opus', label: 'Opus', isDefault: true }] } });
    await screen.findByLabelText('Model');
    await choose('Model', 'Opus');
    await waitFor(() => expect(saved().providers.claude.model).toBe('opus'));
    await choose('Model', 'Default');
    await waitFor(() => expect(saved().providers.claude.model).toBeNull());
    expect(check).toHaveBeenCalledTimes(6);

    await waitFor(() => expect(screen.getByLabelText('Command path')).toBeEnabled());
    type('Command path', ' /opt/claude ');
    await waitFor(() => expect(saved().providers.claude.commandPath).toBe('/opt/claude'));
    expect(screen.getByLabelText('Command path')).toHaveValue('/opt/claude');
    await waitFor(() => expect(check).toHaveBeenCalledTimes(7));
    await waitFor(() => expect(screen.getByLabelText('Command path')).toBeEnabled());
    type('Command path', ' ');
    await waitFor(() => expect(saved().providers.claude.commandPath).toBeNull());
  });

  it('offers the subscription switch only when an ANTHROPIC_API_KEY is exported', async () => {
    const { saved } = openPage({ claude: { apiKeyInEnvironment: true } });
    fireEvent.click(await screen.findByRole('switch', { name: 'Use Claude subscription' }));
    await waitFor(() => expect(saved().providers.claude.ignoreApiKey).toBe(true));
  });

  it('hides the subscription switch without an exported key', async () => {
    openPage();
    await screen.findByText('First');
    expect(screen.queryByRole('switch', { name: 'Use Claude subscription' })).not.toBeInTheDocument();
  });

  it('has a default provider while several are on, and moves it when that one is turned off', async () => {
    const { saved } = openPage({ settings: aiSettingsWith(['codex', 'claude']) });
    await screen.findByRole('combobox', { name: 'Default AI provider' });
    await choose('Default AI provider', 'Claude');
    await waitFor(() => expect(saved().defaultProvider).toBe('claude'));
    press('Clear the default provider');
    await waitFor(() => expect(saved().defaultProvider).toBeNull());
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Claude/ })).toBeEnabled());
    await choose('Default AI provider', 'Claude');
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Claude ?Default/ })).toBeEnabled());

    fireEvent.click(screen.getByRole('switch', { name: /^Claude ?Default/ }));
    await waitFor(() => expect(saved()).toMatchObject({ defaultProvider: 'codex', providers: { claude: { enabled: false }, codex: { enabled: true } } }));
    expect(screen.queryByRole('combobox', { name: 'Default AI provider' })).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('switch', { name: /^Codex/ })).toBeEnabled());
    press('Turn providers off and clear the default');
    await waitFor(() => expect(saved()).toEqual(aiSettingsWith([])));
  });

  it('keeps what the editor does with a selection', async () => {
    const { saved } = openPage();
    fireEvent.click(await screen.findByRole('switch', { name: 'Show AI button on selection' }));
    await waitFor(() => expect(saved().selectionChip).toBe(false));
    await waitFor(() => expect(screen.getByLabelText('Translate into')).toBeEnabled());
    type('Translate into', ' Japanese ');
    await waitFor(() => expect(saved().translateLanguage).toBe('Japanese'));
    type('Translate into', ' ');
    expect(screen.getByLabelText('Translate into')).toHaveValue('Japanese');
    await waitFor(() => expect(screen.getByLabelText('Translate into')).toBeEnabled());
    press('Restore editor AI options');
    await waitFor(() => expect(saved()).toEqual(aiSettingsWith(['claude'], { customCommands: [first, second] })));
  });

  it('hides the editor options while no provider is on', async () => {
    openPage({ settings: aiSettingsWith([]) });
    expect(await screen.findByText('Enable an AI provider to run commands.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Translate into')).not.toBeInTheDocument();
  });

  it('reorders custom commands, with the ends unable to move further', async () => {
    const { saved } = openPage();
    await screen.findByText('First');
    expect(screen.getByRole('button', { name: 'Move First up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Second down' })).toBeDisabled();
    press('Move Second up');
    await waitFor(() => expect(saved().customCommands.map(command => command.name)).toEqual(['Second', 'First']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Second up' })).toBeDisabled());
    press('Move Second down');
    await waitFor(() => expect(saved().customCommands).toEqual([first, second]));
  });

  it('makes, changes and deletes custom commands', async () => {
    const { saved } = openPage();
    await screen.findByText('First');
    press('New command');
    type('Name', 'Third');
    type('Prompt', 'Three');
    press('Create');
    await waitFor(() => expect(saved().customCommands).toEqual([first, second, { id: expect.any(String), name: 'Third', prompt: 'Three', delivery: 'replace' }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    press('Edit Second');
    expect(screen.getByLabelText('Prompt')).toHaveValue('Two');
    type('Name', 'Changed');
    press('Save');
    await waitFor(() => expect(saved().customCommands[1]).toEqual({ ...second, name: 'Changed' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    press('Delete First');
    await answer('Cancel');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(saved().customCommands).toHaveLength(3);
    press('Delete First');
    await answer('Delete');
    await waitFor(() => expect(saved().customCommands.map(command => command.name)).toEqual(['Changed', 'Third']));
    expect(screen.queryByText('First')).not.toBeInTheDocument();
  });

  it('has room for 50 custom commands', async () => {
    const commands = Array.from({ length: 50 }, (_, index) => ({ ...first, id: crypto.randomUUID(), name: `Command ${index}` }));
    openPage({ settings: aiSettingsWith(['claude'], { customCommands: commands }) });
    expect(await screen.findByText('You can save up to 50 commands.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New command' })).toBeDisabled();
    await expect(aiSettings.changeCommands(current => [...current, first])).rejects.toThrow('You can save up to 50 AI commands.');
  });

  it('shows a command saved from the ⌘K menu meanwhile', async () => {
    openPage();
    await screen.findByText('First');
    await act(async () => { await aiSettings.changeCommands(current => [...current, { ...first, id: crypto.randomUUID(), name: 'From the menu' }]); });
    expect(await screen.findByText('From the menu')).toBeInTheDocument();
  });

  it('says why a change could not be saved', async () => {
    const { failNextSave } = openPage();
    const chip = await screen.findByRole('switch', { name: 'Show AI button on selection' });
    failNextSave('Disk full');
    fireEvent.click(chip);
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full');
    await waitFor(() => expect(chip).toBeEnabled());
  });

  it.each([
    ['Command path', '/opt/claude'],
    ['Translate into', 'Japanese'],
  ])('keeps what was typed in %s while it is saved, and when that fails', async (label, value) => {
    const { failNextSave, saved } = openPage();
    const field = await screen.findByLabelText(label);
    await waitFor(() => expect(field).toBeEnabled());
    failNextSave('Disk full');
    type(label, value);
    expect(field).toHaveValue(value);
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full');
    await waitFor(() => expect(field).toBeEnabled());
    expect(field).toHaveValue(value);

    // Leaving the field again tries again.
    fireEvent.blur(field);
    await waitFor(() => expect(JSON.stringify(saved())).toContain(value));
    expect(field).toHaveValue(value);
  });

  it('puts everything back with the page\'s Reset, custom commands too', async () => {
    const { saved } = openPage({ settings: aiSettingsWith(['claude'], { customCommands: [first], translateLanguage: 'Japanese', selectionChip: false }) });
    await screen.findByText('First');
    await act(async () => (await plugins.settings()[0].load()).reset());
    await waitFor(() => expect(saved()).toEqual(aiSettingsWith([])));
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Claude/ })).not.toBeChecked());
    expect(screen.queryByText('First')).not.toBeInTheDocument();
  });
});
