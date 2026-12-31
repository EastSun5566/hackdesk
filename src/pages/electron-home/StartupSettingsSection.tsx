import { useCallback, useEffect, useRef, useState } from 'react';

import { SettingsSection, SettingsSwitchRow } from '@/components/SettingsPrimitives';
import { getAiErrorMessage } from '@/lib/ai';
import { getHackDeskAPI, type LoginItemState } from '@/lib/electron-api';
import { defaultStartupSettings, defaultTraySettings, type StartupSettings, type TraySettings } from '@/lib/settings';

const OPEN_AT_LOGIN_DESCRIPTION = 'Open HackDesk when you log in to your computer.';
const REQUIRES_APPROVAL_DESCRIPTION = 'To finish, allow HackDesk in System Settings, General, Login Items.';
const MANAGED_ELSEWHERE_DESCRIPTION = 'A startup entry you added yourself opens HackDesk. Change it in your desktop\'s startup settings.';
const UNSUPPORTED_DESCRIPTION = 'This copy of HackDesk cannot open at login.';
const TRAY_DESCRIPTION = 'HackDesk stays in the tray when you close its last window.';
const NO_TRAY_DESCRIPTION = 'Your desktop shows no tray icons. On GNOME, turn on the AppIndicator extension, then reopen Settings.';

function openAtLoginDescription(loginItem: LoginItemState | null) {
  if (!loginItem) return OPEN_AT_LOGIN_DESCRIPTION;
  if (!loginItem.supported) return UNSUPPORTED_DESCRIPTION;
  if (loginItem.managedElsewhere) return MANAGED_ELSEWHERE_DESCRIPTION;
  if (loginItem.requiresApproval) return REQUIRES_APPROVAL_DESCRIPTION;
  return OPEN_AT_LOGIN_DESCRIPTION;
}

/**
 * Whether the system opens HackDesk at login, whether it then opens a window, and on Windows and
 * Linux, whether it keeps running in the tray once its windows close. The first is the system's own
 * login item, read each time the tab opens, since the user can also change it in the system's
 * settings. Starting in the background needs somewhere to come back from: the menu bar on macOS,
 * elsewhere a tray that HackDesk keeps running in.
 */
export function StartupSettingsSection({
  active,
  resetSignal = 0,
}: {
  active: boolean;
  resetSignal?: number;
}) {
  const hackdesk = getHackDeskAPI();
  const api = hackdesk?.settings && hackdesk.app.getLoginItem ? hackdesk : undefined;
  const [loginItem, setLoginItem] = useState<LoginItemState | null>(null);
  const [settings, setSettings] = useState<StartupSettings | null>(null);
  const [tray, setTray] = useState<TraySettings | null>(null);
  const [trayAvailable, setTrayAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastResetSignal = useRef(0);
  // It keeps running without a window anyway, in the menu bar.
  const isMac = api?.platform === 'darwin';

  useEffect(() => {
    if (!active || !api) return;
    void api.settings.get()
      .then((saved) => {
        setSettings(saved.startup ?? defaultStartupSettings);
        setTray(saved.tray ?? defaultTraySettings);
      })
      .catch(() => undefined);
    void api.app.getLoginItem?.().then(setLoginItem).catch(() => undefined);
    if (!isMac) void api.app.getTrayAvailable?.().then(setTrayAvailable).catch(() => undefined);
  }, [active, api, isMac]);

  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (saveError) {
      setError(getAiErrorMessage(saveError));
    } finally {
      setBusy(false);
    }
  }, []);

  const changeOpenAtLogin = useCallback((openAtLogin: boolean) => run(async () => {
    const next = await api?.app.setLoginItem?.(openAtLogin);
    if (next) setLoginItem(next);
  }), [api, run]);

  const saveStartup = useCallback((next: Partial<StartupSettings>) => run(async () => {
    const saved = await api?.settings.update({ startup: { ...defaultStartupSettings, ...settings, ...next } });
    if (saved) setSettings(saved.startup ?? defaultStartupSettings);
  }), [api, run, settings]);

  const saveKeepRunning = useCallback((keepRunning: boolean) => run(async () => {
    const saved = await api?.settings.update({ tray: { keepRunning } });
    if (saved) setTray(saved.tray ?? defaultTraySettings);
  }), [api, run]);

  const revertSection = useCallback(() => {
    void run(async () => {
      if (loginItem?.openAtLogin && !loginItem.managedElsewhere) {
        const next = await api?.app.setLoginItem?.(false);
        if (next) setLoginItem(next);
      }
      const saved = await api?.settings.update({
        startup: defaultStartupSettings,
        ...(isMac ? {} : { tray: { keepRunning: defaultTraySettings.keepRunning } }),
      });
      if (saved) {
        setSettings(saved.startup ?? defaultStartupSettings);
        setTray(saved.tray ?? defaultTraySettings);
      }
    });
  }, [api, isMac, loginItem, run]);

  useEffect(() => {
    if (!resetSignal || resetSignal === lastResetSignal.current) return;
    lastResetSignal.current = resetSignal;
    revertSection();
  }, [resetSignal, revertSection]);

  if (!api) return null;

  const loginItemChangeable = Boolean(loginItem?.supported && !loginItem.managedElsewhere);
  // A login item the user wrote starts HackDesk without the login flag, so it always opens a window.
  const opensAtLogin = Boolean(loginItem?.openAtLogin && !loginItem.managedElsewhere);
  const keepsRunning = trayAvailable && (tray?.keepRunning ?? defaultTraySettings.keepRunning);
  const canWaitInBackground = isMac || keepsRunning;
  const startInBackground = settings?.startInBackground ?? defaultStartupSettings.startInBackground;
  const backgroundDescription = isMac
    ? 'When HackDesk opens at login, it waits in the menu bar without opening a window.'
    : canWaitInBackground
      ? 'When HackDesk opens at login, it waits in the tray without opening a window.'
      : 'Needs Keep running in the tray, so HackDesk has somewhere to wait.';

  return (
    <SettingsSection
      title={isMac ? 'Startup' : 'Startup and tray'}
      onRevert={revertSection}
      revertLabel={isMac ? 'Reset startup to defaults' : 'Reset startup and tray to defaults'}
    >
      {error ? <p role="alert" className="text-sm text-destructive-default">{error}</p> : null}
      <SettingsSwitchRow
        id="settings-open-at-login"
        label="Open at login"
        description={openAtLoginDescription(loginItem)}
        checked={loginItem?.openAtLogin ?? false}
        disabled={busy || !loginItemChangeable}
        onCheckedChange={checked => void changeOpenAtLogin(checked)}
      />
      {isMac ? null : (
        <SettingsSwitchRow
          id="settings-keep-running-in-tray"
          label="Keep running in the tray"
          description={trayAvailable ? TRAY_DESCRIPTION : NO_TRAY_DESCRIPTION}
          checked={keepsRunning}
          disabled={busy || !tray || !trayAvailable}
          onCheckedChange={checked => void saveKeepRunning(checked)}
        />
      )}
      <SettingsSwitchRow
        id="settings-start-in-background"
        label="Start in background"
        description={backgroundDescription}
        checked={canWaitInBackground && startInBackground}
        disabled={busy || !settings || !opensAtLogin || !canWaitInBackground}
        onCheckedChange={checked => void saveStartup({ startInBackground: checked })}
      />
    </SettingsSection>
  );
}
