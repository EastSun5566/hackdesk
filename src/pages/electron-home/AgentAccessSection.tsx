import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import type { AgentBridgeInfo, AgentSkillTarget, HackDeskCommandInfo } from '@/lib/agent-bridge';
import { getAiErrorMessage } from '@/lib/ai';
import { writeClipboardText } from '@/lib/clipboard';
import { getHackDeskAPI } from '@/lib/electron-api';
import { defaultAgentBridgeSettings } from '@/lib/settings';

import { SettingsActionRow, SettingsSection, SettingsSwitchRow } from './SettingsPrimitives';

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

function joinLabels(targets: AgentSkillTarget[]) {
  return listFormat.format(targets.map(target => target.label));
}

function describeSkills(skills: AgentSkillTarget[]) {
  const installed = skills.filter(target => target.installed);
  const conflicts = skills.filter(target => target.conflict);
  const parts = [
    installed.length ? `Installed for ${joinLabels(installed)}.` : 'Tells agents how to use HackDesk. Not installed.',
    conflicts.length ? `Another skill named hackdesk is already there for ${joinLabels(conflicts)}; HackDesk left it alone.` : '',
  ];
  return parts.filter(Boolean).join(' ');
}

function describeCommand(command: HackDeskCommandInfo) {
  if (command.method === 'path') {
    return command.installed
      ? 'hackdesk is in your PATH. Run hackdesk . in a folder to open it, or hackdesk --help.'
      : `Opens folders and notes from a terminal, and lets agents use HackDesk without curl. Add ${command.location} to your PATH to use it.`;
  }
  if (command.blocked) return command.blocked;
  if (command.installed) return `Installed at ${command.location}. Run hackdesk . in a folder to open it, or hackdesk --help. If your shell can’t find it, add ~/.local/bin to PATH.`;
  if (command.outdated) return `${command.location} belongs to another copy of HackDesk. Update it to use this one.`;
  if (command.conflict) return `Another program’s file is at ${command.location}; HackDesk left it alone.`;
  return 'Opens folders and notes from a terminal with hackdesk ., and lets agents use HackDesk without curl. Installs in ~/.local/bin; no administrator password needed.';
}

/** Whether Install would put the skill somewhere it is not yet: an agent found here without it. */
function hasMissingSkill(skills: AgentSkillTarget[]) {
  return skills.some(target => target.detected && !target.installed && !target.conflict);
}

/** Whether coding agents on this computer may use HackDesk, and the skill that shows them how. */
export function AgentAccessSection({ active, resetSignal = 0 }: { active: boolean; resetSignal?: number }) {
  const api = getHackDeskAPI();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [info, setInfo] = useState<AgentBridgeInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastResetSignal = useRef(0);

  useEffect(() => {
    if (!active || !api?.agentBridge) return;
    void api.settings.get().then(saved => setEnabled((saved.agentBridge ?? defaultAgentBridgeSettings).enabled)).catch(() => undefined);
    void api.agentBridge.getInfo().then(setInfo).catch(() => undefined);
  }, [active, api]);

  const run = useCallback(async (work: () => Promise<AgentBridgeInfo | void>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await work();
      setInfo(next ?? await api!.agentBridge!.getInfo());
    } catch (runError) {
      setError(getAiErrorMessage(runError));
    } finally {
      setBusy(false);
    }
  }, [api]);

  const setAccess = useCallback((next: boolean) => {
    if (!api) return;
    void run(async () => {
      const saved = await api.settings.update({ agentBridge: { enabled: next } });
      setEnabled((saved.agentBridge ?? { enabled: next }).enabled);
    });
  }, [api, run]);

  // The header Reset button reaches this self-saving section through the page.
  useEffect(() => {
    if (!resetSignal || resetSignal === lastResetSignal.current) return;
    lastResetSignal.current = resetSignal;
    setAccess(defaultAgentBridgeSettings.enabled);
  }, [resetSignal, setAccess]);

  if (!api?.agentBridge) return null;
  const bridge = api.agentBridge;
  const on = enabled ?? defaultAgentBridgeSettings.enabled;
  const anyInstalled = info?.skills.some(target => target.installed) ?? false;
  const missing = info ? hasMissingSkill(info.skills) : true;
  const command = info?.command ?? null;
  const { installCommand, removeCommand } = bridge;

  return (
    <SettingsSection
      title="Agent access"
      description="Coding agents on this computer, such as Claude Code or Codex."
      onRevert={() => setAccess(defaultAgentBridgeSettings.enabled)}
      revertLabel="Turn agent access off"
    >
      {error ? <p role="alert" className="text-sm text-destructive-default">{error}</p> : null}
      <SettingsSwitchRow
        id="settings-agent-access"
        label="Let coding agents use HackDesk"
        description="Agents can search and read your Local Vault notes and the HackMD notes you opened, see the note you are editing, open drafts and propose changes for you to accept. They never save a note."
        checked={on}
        disabled={busy || enabled === null}
        onCheckedChange={setAccess}
      />
      {on ? (
        <SettingsActionRow
          label="Access"
          descriptionRole="status"
          description={info?.running
            ? 'On while HackDesk is open, for programs running as you. Reset Access cuts off agents that hold the current token.'
            : 'HackDesk could not start agent access. Turn it off and on again.'}
          action={(
            <Button variant="secondary" size="sm" disabled={busy || !info?.running} onClick={() => void run(() => bridge.resetAccess())}>
              Reset Access
            </Button>
          )}
        />
      ) : null}
      <SettingsActionRow
        label="Agent skill"
        descriptionRole="status"
        description={info ? describeSkills(info.skills) : 'Checking…'}
        action={(
          <div className="flex gap-2">
            {anyInstalled ? (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => bridge.removeSkill())}>
                Remove Skill
              </Button>
            ) : null}
            {missing || anyInstalled ? (
              <Button variant="secondary" size="sm" disabled={busy || !info} onClick={() => void run(() => bridge.installSkill())}>
                {anyInstalled ? 'Update Skill' : 'Install Skill'}
              </Button>
            ) : null}
          </div>
        )}
      />
      {command && installCommand && removeCommand ? (
        <SettingsActionRow
          label="Command line"
          descriptionRole="status"
          description={describeCommand(command)}
          action={command.method === 'path' ? (
            command.installed ? null : (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => writeClipboardText(api, command.location))}>
                Copy Folder Path
              </Button>
            )
          ) : (
            <div className="flex gap-2">
              {command.installed || command.outdated ? (
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => removeCommand())}>
                  Remove Command
                </Button>
              ) : null}
              {command.conflict || command.installed || command.blocked ? null : (
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => installCommand())}>
                  {command.outdated ? 'Update Command' : 'Install Command'}
                </Button>
              )}
            </div>
          )}
        />
      ) : null}
    </SettingsSection>
  );
}
