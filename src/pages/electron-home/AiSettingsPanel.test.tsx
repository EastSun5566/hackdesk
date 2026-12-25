import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiProviderId, AiProviderStatus } from '@/lib/ai';
import { ConfirmDialogHost } from '@/components/ConfirmDialogHost';
import { defaultSettings, type AiSettings } from '@/lib/settings';

import { AiSettingsPanel, describeAiProviderStatus } from './AiSettingsPanel';

const first = { id: '0b6a8f4e-2d64-4f0e-9a6c-3f1f2a1c9d10', name: 'First', prompt: 'One', delivery: 'replace' as const };
const second = { id: '1b6a8f4e-2d64-4f0e-9a6c-3f1f2a1c9d10', name: 'Second', prompt: 'Two', delivery: 'insert-below' as const };

function status(id: AiProviderId, overrides: Partial<AiProviderStatus> = {}): AiProviderStatus {
  return {
    id, enabled: id === 'claude', phase: 'ready', message: null, version: '1', command: `/bin/${id}`,
    plan: null, models: [], usage: null, apiKeyInEnvironment: false, ...overrides,
  };
}

function installApi({ apiKeyInEnvironment = false, installed = ['codex', 'claude'] as AiProviderId[] } = {}) {
  let ai: AiSettings = {
    ...defaultSettings.ai,
    providers: { ...defaultSettings.ai.providers, claude: { ...defaultSettings.ai.providers.claude, enabled: true } },
    customCommands: [first, second],
  };
  const update = vi.fn(async (input: { ai: AiSettings }) => {
    ai = input.ai;
    return { ai };
  });
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    settings: { get: vi.fn(async () => ({ ai })), update },
    app: { confirm: vi.fn(async () => ({ confirmed: true })) },
    ai: {
      listProviders: vi.fn(async () => [status('codex'), status('claude', { apiKeyInEnvironment })]),
      refreshProvider: vi.fn(async (id: AiProviderId) => installed.includes(id)
        ? status(id, { apiKeyInEnvironment: id === 'claude' && apiKeyInEnvironment })
        : status(id, { phase: 'not-installed', command: null })),
      runTurn: vi.fn(),
      cancelTurn: vi.fn(),
    },
  } as unknown as typeof window.hackdeskAPI;
  return { update };
}

afterEach(() => {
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

describe('AiSettingsPanel', () => {
  it('lists an ACP agent only when it is installed, and always lists Codex and Claude', async () => {
    installApi({ installed: ['opencode'] });
    render(<AiSettingsPanel active />);
    expect(await screen.findByRole('switch', { name: 'OpenCode' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Codex/ })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Claude/ })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Gemini CLI' })).not.toBeInTheDocument();
  });

  it('says where the text goes before turning an ACP agent on', async () => {
    const { update } = installApi({ installed: ['opencode'] });
    render(<><AiSettingsPanel active /><ConfirmDialogHost /></>);
    fireEvent.click(await screen.findByRole('switch', { name: 'OpenCode' }));
    expect(await screen.findByText(/goes to OpenCode and the model provider it is set up with.*turns off its tools/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn On' }));
    await waitFor(() => expect(update.mock.calls.at(-1)?.[0].ai.providers.opencode.enabled).toBe(true));
  });

  it('offers Apple Intelligence where it is supported, with no command or model to choose', async () => {
    const { update } = installApi({ installed: ['apple'] });
    render(<><AiSettingsPanel active /><ConfirmDialogHost /></>);
    fireEvent.click(await screen.findByRole('switch', { name: 'Apple Intelligence' }));
    expect(await screen.findByText(/stays on this Mac/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn On' }));
    await waitFor(() => expect(update.mock.calls.at(-1)?.[0].ai.providers.apple.enabled).toBe(true));
    const card = screen.getByRole('switch', { name: 'Apple Intelligence' }).closest('[data-settings-flush]') as HTMLElement;
    await within(card).findByRole('button', { name: 'Refresh' });
    expect(within(card).queryByLabelText('Command path')).not.toBeInTheDocument();
    expect(within(card).queryByLabelText('Model')).not.toBeInTheDocument();
  });

  it('does not list Apple Intelligence on a computer without it', async () => {
    installApi({ installed: ['codex', 'claude', 'opencode'] });
    render(<AiSettingsPanel active />);
    await screen.findByRole('switch', { name: 'OpenCode' });
    expect(screen.queryByRole('switch', { name: 'Apple Intelligence' })).not.toBeInTheDocument();
  });

  it('shows an agent that was found but cannot run, with its reason and command path', async () => {
    installApi({ installed: [] });
    vi.mocked(window.hackdeskAPI!.ai!.refreshProvider).mockImplementation(async id => id === 'gemini'
      ? status(id, { phase: 'failed', message: 'Set the command path.', command: 'C:\\bin\\gemini.cmd' })
      : status(id, { phase: 'not-installed', command: null }));
    render(<AiSettingsPanel active />);
    expect(await screen.findByRole('switch', { name: 'Gemini CLI' })).not.toBeChecked();
    expect(screen.getByText('Set the command path.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('C:\\bin\\gemini.cmd')).toBeEnabled();
    expect(screen.queryByRole('switch', { name: 'GitHub Copilot' })).not.toBeInTheDocument();
  });

  it('offers the subscription switch only when an ANTHROPIC_API_KEY is exported', async () => {
    const { update } = installApi({ apiKeyInEnvironment: true });
    render(<AiSettingsPanel active />);
    const toggle = await screen.findByRole('switch', { name: 'Use Claude subscription' });
    fireEvent.click(toggle);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls.at(-1)![0].ai.providers.claude.ignoreApiKey).toBe(true);
  });

  it('hides the subscription switch without an exported key', async () => {
    installApi();
    render(<AiSettingsPanel active />);
    await screen.findByText('First');
    expect(screen.queryByRole('switch', { name: 'Use Claude subscription' })).not.toBeInTheDocument();
  });

  it('reorders custom commands, with the ends unable to move further', async () => {
    const { update } = installApi();
    render(<AiSettingsPanel active />);
    await screen.findByText('First');
    expect(screen.getByRole('button', { name: 'Move First up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Second down' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Move Second up' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls.at(-1)![0].ai.customCommands.map(command => command.name)).toEqual(['Second', 'First']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Second up' })).toBeDisabled());
  });
});
