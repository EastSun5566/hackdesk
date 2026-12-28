import { useCallback, useEffect, useRef, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SettingsActionRow, SettingsSection, SettingsSwitchRow } from '@/components/SettingsPrimitives';
import type { AgentBridgeInfo, AgentHookTarget, AgentSkillTarget, HackDeskCommandInfo } from '@/lib/agent-bridge';
import { getAiErrorMessage } from '@/lib/ai';
import { writeClipboardText } from '@/lib/clipboard';
import { getHackDeskAPI } from '@/lib/electron-api';
import { defaultAgentBridgeSettings, type AgentBridgeSettings } from '@/lib/settings';

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

function joinLabels(targets: { label: string }[]) {
  return listFormat.format(targets.map(target => target.label));
}

function describeSkills(skills: AgentSkillTarget[]) {
  const installed = skills.filter(target => target.installed);
  const conflicts = skills.filter(target => target.conflict);
  const parts = [
    installed.length ? `Installed for ${joinLabels(installed)}.` : 'Skill not installed.',
    conflicts.length ? `Another skill named hackdesk is already there for ${joinLabels(conflicts)}; HackDesk left it alone.` : '',
  ];
  return parts.filter(Boolean).join(' ');
}

function describeCommand(command: HackDeskCommandInfo) {
  if (command.method === 'path') {
    return command.installed
      ? 'hackdesk is on your PATH.'
      : `Add ${command.location} to your PATH.`;
  }
  if (command.blocked) return command.blocked;
  if (command.installed) return `Installed at ${command.location}.`;
  if (command.outdated) return `${command.location} belongs to another copy of HackDesk. Update it to use this one.`;
  if (command.conflict) return `Another program’s file is at ${command.location}; HackDesk left it alone.`;
  return 'Open folders and notes from your terminal.';
}

/** What the hook does, or why it can't be added yet. */
function describeHooks(hooks: AgentHookTarget[], command: HackDeskCommandInfo | null) {
  const installed = hooks.filter(target => target.installed);
  if (installed.length) {
    return `Added for ${joinLabels(installed)}.${installed.some(({ id }) => id === 'codex') ? ' Codex uses it once you allow it there with /hooks.' : ''}`;
  }
  if (!hooks.length) return 'Needs Claude Code or Codex on this computer.';
  if (!canAddHooks(hooks, command)) return 'Needs the hackdesk command. Install it below.';
  return 'Adds the active note’s name and up to 2,000 characters of your selection to each message, so the agent’s provider gets them every time.';
}

function canAddHooks(hooks: AgentHookTarget[], command: HackDeskCommandInfo | null) {
  return hooks.length > 0 && command !== null && (command.method === 'path' || command.installed);
}

/** Whether Install would put the skill somewhere it is not yet: an agent found here without it. */
function hasMissingSkill(skills: AgentSkillTarget[]) {
  return skills.some(target => target.detected && !target.installed && !target.conflict);
}

function canInstallCommand(command: HackDeskCommandInfo | null) {
  return command?.method === 'link' && !command.installed && !command.conflict && !command.blocked;
}

/** Whether coding agents on this computer may use HackDesk, and the skill that shows them how. */
export function AgentAccessSection({ active, resetSignal = 0 }: { active: boolean; resetSignal?: number }) {
  const api = getHackDeskAPI();
  const [settings, setSettings] = useState<AgentBridgeSettings | null>(null);
  const [info, setInfo] = useState<AgentBridgeInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ skill: boolean; command: boolean } | null>(null);
  const setupButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const lastResetSignal = useRef(0);

  useEffect(() => {
    if (!active || !api?.agentBridge) return;
    void api.settings.get().then(saved => setSettings(saved.agentBridge ?? defaultAgentBridgeSettings)).catch(() => undefined);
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

  const save = useCallback(async (change: Partial<AgentBridgeSettings>) => {
    const { agentBridge } = await api!.settings.update({ agentBridge: change });
    setSettings(agentBridge ?? { ...defaultAgentBridgeSettings, ...change });
  }, [api]);

  const change = useCallback((next: Partial<AgentBridgeSettings>) => {
    if (api) void run(() => save(next));
  }, [api, run, save]);

  const hasHooks = info?.hooks?.some(target => target.installed) ?? false;
  const reset = useCallback(() => {
    if (!api) return;
    void run(async () => {
      await save(defaultAgentBridgeSettings);
      if (hasHooks) await api.agentBridge?.removeHooks?.();
    });
  }, [api, hasHooks, run, save]);

  // The header Reset button reaches this self-saving section through the page.
  useEffect(() => {
    if (!resetSignal || resetSignal === lastResetSignal.current) return;
    lastResetSignal.current = resetSignal;
    reset();
  }, [reset, resetSignal]);

  if (!api?.agentBridge) return null;
  const bridge = api.agentBridge;
  const { enabled: on, save: canSave, unopenedNotes } = settings ?? defaultAgentBridgeSettings;
  const isLoading = settings === null;
  const anyInstalled = info?.skills.some(target => target.installed) ?? false;
  const missing = info ? hasMissingSkill(info.skills) : true;
  const command = info?.command ?? null;
  const { installCommand, removeCommand, installHooks, removeHooks } = bridge;
  const skillAvailable = !!info && missing;
  const commandAvailable = !!installCommand && canInstallCommand(command);
  const accessStatus = info?.running
    ? 'Agent access is on.'
    : on ? 'Agent access is enabled but could not start.' : 'Agent access is off.';

  const completeSetup = () => {
    if (!setup || busy) return;
    void run(async () => {
      let current = await bridge.getInfo();
      if (!current.running) {
        try {
          await save({ enabled: true });
          current = await bridge.getInfo();
          setInfo(current);
        } catch (cause) {
          throw new Error(`Could not enable agent access. ${getAiErrorMessage(cause)}`);
        }
        if (!current.running) throw new Error('Could not start agent access.');
      }

      const installs = [
        { label: 'Agent Skill', install: setup.skill && hasMissingSkill(current.skills) ? bridge.installSkill : undefined },
        { label: 'hackdesk command', install: setup.command && canInstallCommand(current.command ?? null) ? installCommand : undefined },
      ];
      const failures = (await Promise.all(installs.map(async ({ label, install }) => {
        if (!install) return null;
        try {
          await install();
          return null;
        } catch (cause) {
          return `Could not install the ${label}. ${getAiErrorMessage(cause)}`;
        }
      }))).filter(Boolean);
      if (failures.length) {
        setInfo(await bridge.getInfo().catch(() => current));
        throw new Error(failures.join(' '));
      }
      const next = await bridge.getInfo();
      setSetup(null);
      return next;
    });
  };

  return (
    <SettingsSection
      title="Agent access"
      onRevert={reset}
      revertLabel="Turn agent access off"
    >
      {error && !setup ? <p role="alert" className="text-sm text-destructive-default">{error}</p> : null}
      <SettingsActionRow
        label="Setup"
        action={(
          <Button
            ref={setupButton}
            variant="primary"
            size="sm"
            disabled={busy || isLoading || !info}
            onClick={() => {
              setError(null);
              setSetup({ skill: skillAvailable, command: commandAvailable });
            }}
          >
            Set Up Agent Access…
          </Button>
        )}
      />
      <SettingsSwitchRow
        id="settings-agent-access"
        label="Let coding agents use HackDesk"
        description="Coding agents and other programs can read and edit your notes, run commands and write plugins. HackDesk asks you before they delete a note or add a plugin."
        checked={on}
        disabled={busy || isLoading}
        onCheckedChange={enabled => change({ enabled })}
      />
      {on ? (
        <>
          <SettingsSwitchRow
            id="settings-agent-save"
            label="Let agents save"
            description="Agents can also save, rename and move notes, and make folders."
            checked={canSave}
            disabled={busy}
            onCheckedChange={next => change({ save: next })}
          />
          <SettingsSwitchRow
            id="settings-agent-unopened-notes"
            label="Let agents use HackMD notes you haven’t opened"
            description="Without this, they only get those you opened in HackDesk."
            checked={unopenedNotes}
            disabled={busy}
            onCheckedChange={next => change({ unopenedNotes: next })}
          />
          <SettingsActionRow
            label="Access"
            descriptionRole="status"
            description={info?.running
              ? 'Active while HackDesk is open. Reset Access replaces the token.'
              : 'Could not start access. Turn it off and on again.'}
            action={(
              <Button variant="secondary" size="sm" disabled={busy || !info?.running} onClick={() => void run(() => bridge.resetAccess())}>
                Reset Access
              </Button>
            )}
          />
        </>
      ) : null}
      {info?.hooks && installHooks && removeHooks && (on || hasHooks) ? (
        <SettingsSwitchRow
          id="settings-agent-hooks"
          label="Tell Claude Code and Codex what you’re looking at"
          description={describeHooks(info.hooks, command)}
          checked={hasHooks}
          disabled={busy || (!hasHooks && !canAddHooks(info.hooks, command))}
          onCheckedChange={next => void run(() => (next ? installHooks() : removeHooks()))}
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
      <AlertDialog
        open={setup !== null}
        onOpenChange={open => {
          if (open || busy) return;
          setSetup(null);
          setError(null);
        }}
      >
        {setup ? (
          <AlertDialogContent initialFocus={cancelButton} finalFocus={setupButton} aria-busy={busy}>
            <AlertDialogHeader>
              <AlertDialogTitle>Set Up Agent Access</AlertDialogTitle>
              <AlertDialogDescription>
                Coding agents and other programs can read and edit your notes, run commands and write plugins.
                HackDesk asks you before they delete a note or add a plugin.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-3 text-sm">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={setup.skill && skillAvailable}
                  disabled={busy || !skillAvailable}
                  onCheckedChange={skill => setSetup({ ...setup, skill })}
                />
                Install Agent Skill
              </label>
              {!skillAvailable && info ? <p className="text-text-subtle">{describeSkills(info.skills)}</p> : null}
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={setup.command && commandAvailable}
                  disabled={busy || !commandAvailable}
                  onCheckedChange={command => setSetup({ ...setup, command })}
                />
                Install hackdesk Command
              </label>
              {!commandAvailable ? (
                <p className="text-text-subtle">{command ? describeCommand(command) : 'The hackdesk command is unavailable in this build.'}</p>
              ) : null}
              {command?.method === 'path' && !command.installed ? (
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => writeClipboardText(api, command.location))}>
                  Copy Folder Path
                </Button>
              ) : null}
            </div>
            {error ? <p role="alert" className="text-sm text-destructive-default">{error} {accessStatus}</p> : null}
            <AlertDialogFooter>
              <AlertDialogCancel ref={cancelButton} disabled={busy}>Cancel</AlertDialogCancel>
              <AlertDialogAction disabled={busy} onClick={completeSetup}>
                {busy ? 'Setting Up…' : 'Enable Agent Access'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </SettingsSection>
  );
}
