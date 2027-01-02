import { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';

import {
  canClash,
  getActionsWithShortcut,
  getElectronAction,
  getResolvedActionShortcut,
  getShortcutProblem,
  resolveWorkbenchShortcut,
  type ElectronActionCategory,
} from '@/lib/electron-actions';
import { Button } from '@/components/ui/button';
import { SettingsInput, SettingsPage, SettingsSection, SettingsSwitchRow } from '@/components/SettingsPrimitives';
import type { ElectronActionId, GlobalShortcutStatus } from '@/lib/electron-api';
import {
  displayShortcutConfig,
  getShortcutConflicts,
  isMacPlatform,
  isReservedShortcutConfig,
  isValidCustomShortcutConfig,
  recordShortcutFromEvent,
  type ShortcutOverrides,
} from '@/lib/keyboard-shortcuts';

import { usePluginContributions } from './plugins';
import { holdHintsPreference, leaderSpacePreference } from './keyboard-feature-preferences';
import { recordGlobalShortcutFromEvent, type PopupShortcutProblem } from '@/lib/popup-shortcuts';
import { defaultSettings } from '@/lib/settings';
import { cn } from '@/lib/utils';

const SHORTCUT_LIST_CLASS = 'm-0 flex list-none flex-col divide-y divide-border-subtle p-0';
const SHORTCUT_ROW_CLASS = 'flex min-w-0 items-center gap-3 py-2 pl-4 pr-2';

const GROUPS: ElectronActionCategory[] = ['create', 'navigation', 'view', 'note', 'folder', 'app'];
const GROUP_LABELS: Record<ElectronActionCategory, string> = {
  app: 'App',
  create: 'Create',
  folder: 'Folder',
  navigation: 'Navigation',
  note: 'Note',
  view: 'View',
};

/** What is wrong with a shortcut for a popup, or for one that works from any app. */
function describeProblem(problem: PopupShortcutProblem, shortcut: string, platform: string) {
  switch (problem) {
  case 'reserved':
    return 'This shortcut is reserved by the editor or operating system.';
  case 'modifier':
    return `Use a shortcut with ${isMacPlatform(platform) ? '⌘, ⌃ or ⌥' : 'Ctrl or Alt'}.`;
  case 'field':
    return `The text field already uses ${displayShortcutConfig(shortcut, platform)}.`;
  case 'key':
    return 'Use a letter, number, function key, Space or arrow key.';
  }
}

/** Whether the system gave HackDesk the keys of a shortcut that works from any app. */
function describeStatus(status: GlobalShortcutStatus | null, commandId: string, shortcut: string) {
  const known = status?.shortcuts[commandId];
  // Until a new shortcut is saved, the status is still that of the one before.
  if (!known || known.shortcut !== shortcut) return { text: 'Checking…', warns: false };
  // On Wayland the desktop holds the keys, and may still ask first, or never pass them on.
  if (status.wayland) return { text: known.registered ? 'Requested from your desktop' : 'Unavailable on this desktop', warns: !known.registered };
  return { text: known.registered ? 'Global' : 'Unavailable', warns: !known.registered };
}

/** Asks again once the main process has applied what was saved. */
function useGlobalShortcutStatus(savedShortcuts: ShortcutOverrides | undefined) {
  const [status, setStatus] = useState<GlobalShortcutStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    window.hackdeskAPI?.app.getGlobalShortcutStatus?.().then((next) => {
      if (!cancelled) setStatus(next);
    }).catch((error: unknown) => console.error('Could not read the global shortcuts.', error));
    return () => { cancelled = true; };
  }, [savedShortcuts]);
  return status;
}

export function ShortcutsSettingsPanel({
  platform,
  shortcuts,
  onShortcutsChange,
  characterShortcutsEnabled,
  onCharacterShortcutsChange,
  keyHintsVisible,
  onKeyHintsVisibleChange,
  savedShortcuts,
}: {
  characterShortcutsEnabled: boolean;
  onCharacterShortcutsChange: (enabled: boolean) => void;
  keyHintsVisible: boolean;
  onKeyHintsVisibleChange: (visible: boolean) => void;
  platform: string;
  shortcuts: ShortcutOverrides;
  onShortcutsChange: (shortcuts: ShortcutOverrides) => void;
  /** Those the main process has. */
  savedShortcuts: ShortcutOverrides | undefined;
}) {
  // Draws again when plugins come or go.
  usePluginContributions();
  const actions = getActionsWithShortcut();
  const globalStatus = useGlobalShortcutStatus(savedShortcuts);
  const leaderSpaceEnabled = leaderSpacePreference.use();
  const holdHintsEnabled = holdHintsPreference.use();
  const [filter, setFilter] = useState('');
  const [activeActionId, setActiveActionId] = useState<ElectronActionId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeButtonRef = useRef<HTMLButtonElement | null>(null);

  const labels = useMemo(() => Object.fromEntries(
    actions.map((action) => [action.id, action.label]),
  ) as Partial<Record<ElectronActionId, string>>, [actions]);

  const resolvedShortcuts = useMemo(() => Object.fromEntries(
    actions.map((action) => [
      action.id,
      resolveWorkbenchShortcut(action.id, shortcuts),
    ]),
  ) as Partial<Record<ElectronActionId, string>>, [actions, shortcuts]);

  const normalizedFilter = filter.trim().toLowerCase();
  const filteredActions = useMemo(() => (
    actions.filter((action) => {
      if (!normalizedFilter) {
        return true;
      }

      const displayShortcut = getResolvedActionShortcut(action.id, shortcuts, platform, characterShortcutsEnabled) ?? '';
      return [
        action.label,
        action.description,
        action.category,
        action.keywords.join(' '),
        displayShortcut,
      ].join(' ').toLowerCase().includes(normalizedFilter);
    })
  ), [actions, normalizedFilter, platform, shortcuts, characterShortcutsEnabled]);

  const updateShortcut = (actionId: ElectronActionId, value: string | undefined) => {
    setError(null);
    onShortcutsChange({
      ...shortcuts,
      [actionId]: value,
    });
  };

  const resetShortcut = (actionId: ElectronActionId) => {
    setError(null);
    const next = { ...shortcuts };
    delete next[actionId];
    onShortcutsChange(next);
  };

  const revertKeyboardSection = () => {
    setError(null);
    onCharacterShortcutsChange(defaultSettings.keyboardNavigation.characterShortcutsEnabled);
    onKeyHintsVisibleChange(defaultSettings.keyboardNavigation.keyHintsVisible);
    leaderSpacePreference.set(true);
    holdHintsPreference.set(true);
  };

  const revertGroup = (group: ElectronActionCategory) => {
    setError(null);
    const ids = new Set(actions.filter((action) => action.category === group).map((action) => action.id));
    const next = Object.fromEntries(Object.entries(shortcuts).filter(([id]) => !ids.has(id as ElectronActionId)));
    onShortcutsChange(next);
  };

  const handleCaptureKeyDown = (actionId: ElectronActionId, event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (activeActionId !== actionId) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (event.key === 'Escape') {
      setActiveActionId(null);
      setError(null);
      return;
    }

    if (event.key === 'Backspace' || event.key === 'Delete') {
      updateShortcut(actionId, 'none');
      setActiveActionId(null);
      return;
    }

    const action = getElectronAction(actionId);
    const nextShortcut = (action.global ? recordGlobalShortcutFromEvent : recordShortcutFromEvent)(event.nativeEvent, platform);
    if (!nextShortcut) {
      return;
    }

    const problem = getShortcutProblem(actionId, nextShortcut);
    if (problem) {
      setError(describeProblem(problem, nextShortcut, platform));
      return;
    }

    if (!isValidCustomShortcutConfig(nextShortcut)) {
      setError(isReservedShortcutConfig(nextShortcut)
        ? 'This shortcut is reserved by the editor or operating system.'
        : 'Use a shortcut with a modifier key.');
      return;
    }

    const conflicts = getShortcutConflicts(
      actionId,
      nextShortcut,
      Object.fromEntries(actions.filter((other) => canClash(action, other)).map(({ id }) => [id, resolvedShortcuts[id]])),
      labels,
      platform,
    );
    if (conflicts.length > 0) {
      setError(`${displayShortcutConfig(nextShortcut, platform)} is already assigned to ${conflicts.join(', ')}.`);
      return;
    }

    updateShortcut(actionId, nextShortcut);
    setActiveActionId(null);
  };

  return (
    <SettingsPage>
      <SettingsSection
        title="Keyboard"
        onRevert={revertKeyboardSection}
        revertLabel="Reset keyboard options to defaults"
      >
        <SettingsSwitchRow
          id="settings-character-shortcuts"
          label="Enable ?, / and Space outside text editing"
          checked={characterShortcutsEnabled}
          onCheckedChange={onCharacterShortcutsChange}
        />
        <SettingsSwitchRow
          id="settings-key-hints"
          label="Show key hints"
          checked={keyHintsVisible}
          onCheckedChange={onKeyHintsVisibleChange}
        />
        {/* Kept on this computer, like every other setting on this page. */}
        <SettingsSwitchRow
          id="settings-leader-space"
          label="Space opens the leader menu"
          checked={leaderSpaceEnabled}
          onCheckedChange={leaderSpacePreference.set}
        />
        <SettingsSwitchRow
          id="settings-hold-hints"
          label={`Hold ${isMacPlatform(platform) ? '⌘' : 'Ctrl'} to show navigation hints`}
          checked={holdHintsEnabled}
          onCheckedChange={holdHintsPreference.set}
        />
      </SettingsSection>

      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-icon-default" />
        <SettingsInput
          aria-label="Search shortcuts"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Search shortcuts"
          variant="leading-icon"
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-md border border-destructive-default/60 bg-destructive-default/10 px-3 py-2 text-sm text-destructive-default">
          {error}
        </p>
      ) : null}

      {GROUPS.map((group) => {
        const actions = filteredActions.filter((action) => action.category === group);
        if (actions.length === 0) {
          return null;
        }

        return (
          <SettingsSection
            key={group}
            title={GROUP_LABELS[group]}
            onRevert={() => revertGroup(group)}
            revertLabel={`Clear custom ${GROUP_LABELS[group].toLowerCase()} shortcuts`}
          >
            <ul data-settings-flush className={SHORTCUT_LIST_CLASS}>
              {actions.map((action) => {
                const isActive = activeActionId === action.id;
                const displayShortcut = getResolvedActionShortcut(action.id, shortcuts, platform, characterShortcutsEnabled) || (resolveWorkbenchShortcut(action.id, shortcuts, characterShortcutsEnabled) === 'none' ? 'Disabled' : 'Unassigned');
                const resolved = resolvedShortcuts[action.id];
                const status = action.global && resolved && resolved !== 'none' ? describeStatus(globalStatus, action.id, resolved) : null;
                const hasOverride = Object.prototype.hasOwnProperty.call(shortcuts, action.id);

                return (
                  <li key={action.id} className={SHORTCUT_ROW_CLASS}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-text-default">{action.label}</p>
                      {status ? (
                        <p className={cn('truncate text-xs', status.warns ? 'text-warning-default' : 'text-text-subtle')}>{status.text}</p>
                      ) : null}
                    </div>
                    <Button
                      ref={isActive ? activeButtonRef : undefined}
                      size="sm"
                      data-shortcut-action={action.id}
                      data-shortcut-recording={isActive || undefined}
                      aria-label={`Set shortcut for ${action.label}`}
                      onClick={() => {
                        setError(null);
                        setActiveActionId(action.id);
                      }}
                      onKeyDown={(event) => handleCaptureKeyDown(action.id, event)}
                      variant="shortcut-recorder"
                      className="min-w-28"
                    >
                      {isActive ? 'Press keys…' : displayShortcut}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Reset shortcut for ${action.label}`}
                      disabled={!hasOverride}
                      onClick={() => resetShortcut(action.id)}
                    >
                      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          </SettingsSection>
        );
      })}
    </SettingsPage>
  );
}
