import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentBridgeInfo, AgentSkillTarget } from '@/lib/agent-bridge';

import { AgentAccessSection } from './AgentAccessSection';

const LABELS: Record<string, string> = { claude: 'Claude Code', cursor: 'Cursor', agents: 'Codex and other agents' };
const skill = (id: string, state: Partial<AgentSkillTarget> = {}): AgentSkillTarget => ({
  id,
  label: LABELS[id] ?? id,
  detected: true,
  installed: false,
  conflict: false,
  ...state,
});

function installApi({ enabled = false, info = { running: false, skills: [skill('claude'), skill('agents')] } }: { enabled?: boolean; info?: AgentBridgeInfo } = {}) {
  let current = info;
  const settings = {
    get: vi.fn(async () => ({ agentBridge: { enabled } })),
    update: vi.fn(async (update: { agentBridge: { enabled: boolean } }) => {
      current = { ...current, running: update.agentBridge.enabled };
      return { agentBridge: update.agentBridge };
    }),
  };
  const installed = { running: true, skills: [skill('claude', { installed: true }), skill('agents', { installed: true })] };
  const agentBridge = {
    getInfo: vi.fn(async () => current),
    installSkill: vi.fn(async () => (current = { ...current, skills: installed.skills })),
    removeSkill: vi.fn(async () => (current = { ...current, skills: info.skills })),
    resetAccess: vi.fn(async () => current),
  };
  window.hackdeskAPI = { settings, agentBridge } as never;
  return { settings, agentBridge };
}

describe('AgentAccessSection', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
  });

  it('turns agent access on and shows that it is running', async () => {
    const { settings } = installApi();
    render(<AgentAccessSection active />);
    const toggle = screen.getByRole('switch', { name: 'Let coding agents use HackDesk' });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Reset Access' })).toBeNull();

    fireEvent.click(toggle);

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ agentBridge: { enabled: true } }));
    await waitFor(() => expect(toggle).toBeChecked());
    expect(await screen.findByText(/On while HackDesk is open/)).toBeTruthy();
  });

  it('resets access with a new token while it runs', async () => {
    const { agentBridge } = installApi({ enabled: true, info: { running: true, skills: [skill('claude'), skill('agents')] } });
    render(<AgentAccessSection active />);
    const reset = await screen.findByRole('button', { name: 'Reset Access' });
    await waitFor(() => expect(reset).not.toBeDisabled());

    fireEvent.click(reset);

    await waitFor(() => expect(agentBridge.resetAccess).toHaveBeenCalledOnce());
  });

  it('says when access is on but could not start', async () => {
    installApi({ enabled: true, info: { running: false, skills: [skill('claude'), skill('agents')] } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(/could not start agent access/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset Access' })).toBeDisabled();
  });

  it('installs, updates and removes the skill', async () => {
    const { agentBridge } = installApi();
    render(<AgentAccessSection active />);
    expect(await screen.findByText(/Not installed/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Install Skill' }));
    await waitFor(() => expect(agentBridge.installSkill).toHaveBeenCalledOnce());
    expect(await screen.findByText('Installed for Claude Code and Codex and other agents.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update Skill' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Skill' }));
    await waitFor(() => expect(agentBridge.removeSkill).toHaveBeenCalledOnce());
    expect(await screen.findByText(/Not installed/)).toBeTruthy();
  });

  it('lists every agent it installed for, and offers no install with nothing left to install', async () => {
    installApi({ info: { running: false, skills: [
      skill('claude', { installed: true }),
      skill('cursor', { installed: true }),
      skill('gemini', { detected: false }),
      skill('agents', { installed: true }),
    ] } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText('Installed for Claude Code, Cursor, and Codex and other agents.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update Skill' })).toBeTruthy();
  });

  it('offers Install only while an agent found here lacks the skill', async () => {
    installApi({ info: { running: false, skills: [skill('claude', { conflict: true }), skill('cursor', { detected: false })] } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(/Not installed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Install Skill' })).toBeNull();
  });

  it('says when another skill named hackdesk is in the way', async () => {
    installApi({ info: { running: false, skills: [skill('claude', { conflict: true }), skill('agents', { installed: true })] } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(
      'Installed for Codex and other agents. Another skill named hackdesk is already there for Claude Code; HackDesk left it alone.',
    )).toBeTruthy();
  });

  it('turns access off from the page Reset', async () => {
    const { settings } = installApi({ enabled: true, info: { running: true, skills: [skill('claude'), skill('agents')] } });
    const { rerender } = render(<AgentAccessSection active />);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Let coding agents use HackDesk' })).toBeChecked());

    rerender(<AgentAccessSection active resetSignal={1} />);

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ agentBridge: { enabled: false } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Let coding agents use HackDesk' })).not.toBeChecked());
  });
});
