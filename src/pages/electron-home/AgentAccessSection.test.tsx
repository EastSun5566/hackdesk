import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  let saved = { enabled, save: false, unopenedNotes: false };
  const settings = {
    get: vi.fn(async () => ({ agentBridge: saved })),
    update: vi.fn(async ({ agentBridge: change }: { agentBridge: Partial<typeof saved> }) => {
      saved = { ...saved, ...change };
      current = { ...current, running: saved.enabled };
      return { agentBridge: saved };
    }),
  };
  const installed = { running: true, skills: [skill('claude', { installed: true }), skill('agents', { installed: true })], command: null };
  const agentBridge = {
    getInfo: vi.fn(async () => current),
    installSkill: vi.fn(async () => (current = { ...current, skills: installed.skills })),
    removeSkill: vi.fn(async () => (current = { ...current, skills: info.skills })),
    installHooks: vi.fn(async () => (current = { ...current, hooks: current.hooks?.map((hook) => ({ ...hook, installed: true })) })),
    removeHooks: vi.fn(async () => (current = { ...current, hooks: current.hooks?.map((hook) => ({ ...hook, installed: false })) })),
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

  async function openSetup() {
    const button = await screen.findByRole('button', { name: 'Set Up Agent Access…' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    return within(await screen.findByRole('alertdialog', { name: 'Set Up Agent Access' }));
  }

  it('enables access before installing both suggested tools', async () => {
    const { settings, agentBridge } = installApi({ info: { running: false, skills: [skill('agents')], command: command() } });
    render(<AgentAccessSection active />);
    const setup = await openSetup();
    expect(setup.getByRole('checkbox', { name: 'Install Agent Skill' })).toBeChecked();
    expect(setup.getByRole('checkbox', { name: 'Install hackdesk Command' })).toBeChecked();
    expect(settings.update).not.toHaveBeenCalled();

    fireEvent.click(setup.getByRole('button', { name: 'Enable Agent Access' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(settings.update).toHaveBeenCalledExactlyOnceWith({ agentBridge: { enabled: true } });
    expect(settings.update).toHaveBeenCalledBefore(agentBridge.installSkill);
    expect(agentBridge.installSkill).toHaveBeenCalledOnce();
    expect(agentBridge.installCommand).toHaveBeenCalledOnce();
  });

  it('leaves settings and files alone on cancellation and can enable the API by itself', async () => {
    const { settings, agentBridge } = installApi({ info: { running: false, skills: [skill('agents')], command: command() } });
    render(<AgentAccessSection active />);
    const setup = await openSetup();
    fireEvent.click(setup.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(settings.update).not.toHaveBeenCalled();

    const retry = await openSetup();
    fireEvent.click(retry.getByRole('checkbox', { name: 'Install Agent Skill' }));
    fireEvent.click(retry.getByRole('checkbox', { name: 'Install hackdesk Command' }));
    fireEvent.click(retry.getByRole('button', { name: 'Enable Agent Access' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(settings.update).toHaveBeenCalledExactlyOnceWith({ agentBridge: { enabled: true } });
    expect(agentBridge.installSkill).not.toHaveBeenCalled();
    expect(agentBridge.installCommand).not.toHaveBeenCalled();
  });

  it('keeps successful work and retries only the failed installation', async () => {
    const { settings, agentBridge } = installApi({ info: { running: false, skills: [skill('agents')], command: command() } });
    agentBridge.installSkill.mockRejectedValueOnce(new Error('Could not write skill'));
    render(<AgentAccessSection active />);
    const setup = await openSetup();
    fireEvent.click(setup.getByRole('button', { name: 'Enable Agent Access' }));

    expect(await setup.findByRole('alert')).toHaveTextContent(/Could not install the Agent Skill.*Agent access is on/);
    expect(setup.getByRole('checkbox', { name: 'Install hackdesk Command' })).toHaveAttribute('aria-disabled', 'true');
    expect(agentBridge.installCommand).toHaveBeenCalledOnce();
    fireEvent.click(setup.getByRole('button', { name: 'Enable Agent Access' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(settings.update).toHaveBeenCalledOnce();
    expect(agentBridge.installSkill).toHaveBeenCalledTimes(2);
    expect(agentBridge.installCommand).toHaveBeenCalledOnce();
  });

  it('waits for the bridge to start before installing tools', async () => {
    const { settings, agentBridge } = installApi();
    settings.update.mockResolvedValueOnce({ agentBridge: { enabled: true, save: false, unopenedNotes: false } });
    render(<AgentAccessSection active />);
    const setup = await openSetup();
    fireEvent.click(setup.getByRole('button', { name: 'Enable Agent Access' }));

    expect(await setup.findByRole('alert')).toHaveTextContent(/Could not start agent access.*enabled but could not start/);
    expect(agentBridge.installSkill).not.toHaveBeenCalled();
    fireEvent.click(setup.getByRole('button', { name: 'Enable Agent Access' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(settings.update).toHaveBeenCalledTimes(2);
    expect(agentBridge.installSkill).toHaveBeenCalledOnce();
  });

  describe('telling agents what the user looks at', () => {
    const HOOKS = 'Tell Claude Code and Codex what you’re looking at';
    const hooks = [{ id: 'claude', label: 'Claude Code', installed: false }, { id: 'codex', label: 'Codex', installed: false }];
    const setUp = (info: Partial<AgentBridgeInfo> = {}, enabled = true) => {
      const api = installApi({ enabled, info: { running: enabled, skills: [skill('agents')], command: command({ installed: true }), hooks, ...info } });
      return { ...api, view: render(<AgentAccessSection active />) };
    };

    it('is off at first, says what is sent, and that Codex wants it allowed', async () => {
      const { agentBridge } = setUp();
      const toggle = await screen.findByRole('switch', { name: HOOKS });
      expect(toggle).not.toBeChecked();
      expect(screen.getByText(/2,000 characters of your selection.*provider gets them every time/)).toBeInTheDocument();
      fireEvent.click(toggle);
      expect(await screen.findByText('Added for Claude Code and Codex. Codex uses it once you allow it there with /hooks.')).toBeInTheDocument();
      expect(toggle).toBeChecked();
      await waitFor(() => expect(toggle).toBeEnabled());
      fireEvent.click(toggle);
      await waitFor(() => expect(agentBridge.removeHooks).toHaveBeenCalledOnce());
      await waitFor(() => expect(toggle).not.toBeChecked());
    });

    it.each([
      ['an agent', { hooks: [] }, 'Needs Claude Code or Codex on this computer.'],
      ['the hackdesk command', { command: command() }, 'Needs the hackdesk command. Install it below.'],
    ])('needs %s', async (_name, info, reason) => {
      setUp(info);
      expect(await screen.findByText(reason)).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: HOOKS })).toHaveAttribute('aria-disabled', 'true');
    });

    it('shows without access only to turn it off, which a reset does too', async () => {
      const { view } = setUp({}, false);
      await screen.findByText('Agent skill');
      expect(screen.queryByRole('switch', { name: HOOKS })).not.toBeInTheDocument();
      view.unmount();
      const { agentBridge } = setUp({ hooks: [{ ...hooks[0], installed: true }] }, false);
      expect(await screen.findByRole('switch', { name: HOOKS })).toBeChecked();
      expect(screen.getByText('Added for Claude Code.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Turn agent access off' }));
      await waitFor(() => expect(agentBridge.removeHooks).toHaveBeenCalledOnce());
    });
  });

  it('explains installed and unavailable items in setup', async () => {
    const { app, agentBridge, settings } = installApi({ info: {
      running: false,
      skills: [skill('agents', { installed: true })],
      command: command({ method: 'path', location: '/command-folder' }),
    } });
    render(<AgentAccessSection active />);
    const setup = await openSetup();
    expect(setup.getByRole('checkbox', { name: 'Install Agent Skill' })).toHaveAttribute('aria-disabled', 'true');
    expect(setup.getByRole('checkbox', { name: 'Install hackdesk Command' })).toHaveAttribute('aria-disabled', 'true');
    expect(setup.getByText('Installed for Codex and other agents.')).toBeVisible();
    expect(setup.getByText(/Add \/command-folder to your PATH/)).toBeVisible();
    const copy = setup.getByRole('button', { name: 'Copy Folder Path' });
    app.writeClipboardText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    fireEvent.click(copy);
    expect(await setup.findByRole('alert')).toHaveTextContent(/Clipboard unavailable.*Agent access is off/);
    expect(setup.getByRole('button', { name: 'Enable Agent Access' })).toBeEnabled();
    fireEvent.click(copy);
    await waitFor(() => expect(app.writeClipboardText).toHaveBeenCalledWith('/command-folder'));
    expect(app.writeClipboardText).toHaveBeenCalledTimes(2);
    expect(settings.update).not.toHaveBeenCalled();
    expect(agentBridge.installCommand).not.toHaveBeenCalled();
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
    expect(await screen.findByText(/Active while HackDesk is open/)).toBeTruthy();
  });

  it.each([['Let agents save', 'save'], ['Let agents use HackMD notes you haven’t opened', 'unopenedNotes']])('has “%s”, off at first, while access is on', async (name, field) => {
    const { settings } = installApi();
    render(<AgentAccessSection active />);
    const access = screen.getByRole('switch', { name: 'Let coding agents use HackDesk' });
    await waitFor(() => expect(access).not.toBeDisabled());
    expect(screen.queryByRole('switch', { name })).toBeNull();
    fireEvent.click(access);
    const toggle = await screen.findByRole('switch', { name });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(settings.update).toHaveBeenLastCalledWith({ agentBridge: { [field]: true } });
    expect(access).toBeChecked();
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
    expect(await screen.findByText(/Could not start access/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset Access' })).toBeDisabled();
  });

  it('installs, updates and removes the skill', async () => {
    const { agentBridge } = installApi();
    render(<AgentAccessSection active />);
    expect(await screen.findByText(/Skill not installed/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Install Skill' }));
    await waitFor(() => expect(agentBridge.installSkill).toHaveBeenCalledOnce());
    expect(await screen.findByText('Installed for Claude Code and Codex and other agents.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update Skill' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Skill' }));
    await waitFor(() => expect(agentBridge.removeSkill).toHaveBeenCalledOnce());
    expect(await screen.findByText(/Skill not installed/)).toBeTruthy();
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
    expect(await screen.findByText(/Skill not installed/)).toBeTruthy();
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

    await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ agentBridge: { enabled: false, save: false, unopenedNotes: false } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Let coding agents use HackDesk' })).not.toBeChecked());
  });

  it('installs and removes the hackdesk command', async () => {
    const { agentBridge, settings } = installApi({ info: { running: false, skills: [skill('agents')], command: command() } });
    render(<AgentAccessSection active />);
    fireEvent.click(await screen.findByRole('button', { name: 'Install Command' }));
    await waitFor(() => expect(agentBridge.installCommand).toHaveBeenCalledOnce());
    expect(settings.update).not.toHaveBeenCalled();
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
