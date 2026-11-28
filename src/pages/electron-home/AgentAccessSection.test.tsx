import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentBridgeInfo, AgentSkillTarget, HackDeskCommandInfo } from '@/lib/agent-bridge';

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

function installApi({ enabled = false, info = { running: false, skills: [skill('claude'), skill('agents')], command: null } }: { enabled?: boolean; info?: AgentBridgeInfo } = {}) {
  let current = info;
  const settings = {
    get: vi.fn(async () => ({ agentBridge: { enabled } })),
    update: vi.fn(async (update: { agentBridge: { enabled: boolean } }) => {
      current = { ...current, running: update.agentBridge.enabled };
      return { agentBridge: update.agentBridge };
    }),
  };
  const installed = { running: true, skills: [skill('claude', { installed: true }), skill('agents', { installed: true })], command: null };
  const agentBridge = {
    getInfo: vi.fn(async () => current),
    installSkill: vi.fn(async () => (current = { ...current, skills: installed.skills })),
    removeSkill: vi.fn(async () => (current = { ...current, skills: info.skills })),
    resetAccess: vi.fn(async () => current),
    installCommand: vi.fn(async () => (current = { ...current, command: { ...current.command!, installed: true, outdated: false } })),
    removeCommand: vi.fn(async () => (current = { ...current, command: { ...current.command!, installed: false, outdated: false } })),
  };
  const app = { writeClipboardText: vi.fn(async () => undefined) };
  window.hackdeskAPI = { settings, agentBridge, app } as never;
  return { settings, agentBridge, app };
}

const command = (state: Partial<HackDeskCommandInfo> = {}): HackDeskCommandInfo => ({
  method: 'link', location: '/Users/me/.local/bin/hackdesk', installed: false, outdated: false, conflict: false, blocked: null, ...state,
});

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
    const { agentBridge } = installApi({ enabled: true, info: { running: true, skills: [skill('claude'), skill('agents')], command: null } });
    render(<AgentAccessSection active />);
    const reset = await screen.findByRole('button', { name: 'Reset Access' });
    await waitFor(() => expect(reset).not.toBeDisabled());

    fireEvent.click(reset);

    await waitFor(() => expect(agentBridge.resetAccess).toHaveBeenCalledOnce());
  });

  it('says when access is on but could not start', async () => {
    installApi({ enabled: true, info: { running: false, skills: [skill('claude'), skill('agents')], command: null } });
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
    ], command: null } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText('Installed for Claude Code, Cursor, and Codex and other agents.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update Skill' })).toBeTruthy();
  });

  it('offers Install only while an agent found here lacks the skill', async () => {
    installApi({ info: { running: false, skills: [skill('claude', { conflict: true }), skill('cursor', { detected: false })], command: null } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(/Not installed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Install Skill' })).toBeNull();
  });

  it('says when another skill named hackdesk is in the way', async () => {
    installApi({ info: { running: false, skills: [skill('claude', { conflict: true }), skill('agents', { installed: true })], command: null } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(
      'Installed for Codex and other agents. Another skill named hackdesk is already there for Claude Code; HackDesk left it alone.',
    )).toBeTruthy();
  });

  it('turns access off from the page Reset', async () => {
    const { settings } = installApi({ enabled: true, info: { running: true, skills: [skill('claude'), skill('agents')], command: null } });
    const { rerender } = render(<AgentAccessSection active />);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Let coding agents use HackDesk' })).toBeChecked());

    rerender(<AgentAccessSection active resetSignal={1} />);

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ agentBridge: { enabled: false } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Let coding agents use HackDesk' })).not.toBeChecked());
  });

  it('installs and removes the hackdesk command', async () => {
    const { agentBridge } = installApi({ info: { running: false, skills: [skill('agents')], command: command() } });
    render(<AgentAccessSection active />);
    fireEvent.click(await screen.findByRole('button', { name: 'Install Command' }));
    await waitFor(() => expect(agentBridge.installCommand).toHaveBeenCalledOnce());
    expect(await screen.findByText(/^Installed at \/Users\/me\/\.local\/bin\/hackdesk\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Install Command' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Command' }));
    await waitFor(() => expect(agentBridge.removeCommand).toHaveBeenCalledOnce());
    expect(await screen.findByRole('button', { name: 'Install Command' })).toBeTruthy();
  });

  it('updates another HackDesk’s command, and leaves another program’s file alone', async () => {
    installApi({ info: { running: false, skills: [skill('agents')], command: command({ outdated: true }) } });
    const { unmount } = render(<AgentAccessSection active />);
    expect(await screen.findByRole('button', { name: 'Update Command' })).toBeTruthy();
    unmount();

    installApi({ info: { running: false, skills: [skill('agents')], command: command({ conflict: true }) } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(/Another program’s file is at/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Command$/ })).toBeNull();
  });

  it('says to move HackDesk before installing a command that would break', async () => {
    const blocked = 'HackDesk is running from a temporary copy macOS made. Move HackDesk to your Applications folder and open it from there, then install the command.';
    installApi({ info: { running: false, skills: [skill('agents')], command: command({ blocked }) } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(blocked)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Install Command' })).toBeNull();
  });

  it('on Windows, gives the folder to add to PATH instead of changing it', async () => {
    const folder = 'C:\\Users\\me\\AppData\\Local\\Programs\\HackDesk\\resources\\bin';
    const { app } = installApi({ info: { running: false, skills: [skill('agents')], command: command({ method: 'path', location: folder }) } });
    render(<AgentAccessSection active />);
    expect(await screen.findByText(new RegExp(`Add ${folder.replaceAll('\\', '\\\\')} to your PATH`))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy Folder Path' }));
    await waitFor(() => expect(app.writeClipboardText).toHaveBeenCalledWith(folder));
  });
});
