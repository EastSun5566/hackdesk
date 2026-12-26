import { useCallback, useEffect, useRef, useState } from 'react';

import { SettingsSection, SettingsSwitchRow } from '@/components/SettingsPrimitives';
import { getAiErrorMessage } from '@/lib/ai';
import { getHackDeskAPI } from '@/lib/electron-api';
import { defaultQuickCaptureSettings, type QuickCaptureSettings } from '@/lib/settings';

const TRAY_DESCRIPTION = 'Closing the last window leaves HackDesk in the tray, with Quick Hack ready. Quit from the tray icon\'s menu.';
const NO_TRAY_DESCRIPTION = 'Your desktop shows no tray icons, so HackDesk quits when its last window closes. '
  + 'On GNOME, turn on the AppIndicator extension, then reopen Settings.';

/**
 * Whether Quick Hack starts pinned, staying open after each capture for the next one, and on
 * Windows and Linux, whether HackDesk keeps running in the tray once its windows close.
 */
export function QuickCaptureSettingsSection({
  active,
  resetSignal = 0,
  onTrayReadyChange,
}: {
  active: boolean;
  resetSignal?: number;
  /** Windows and Linux: whether Keep running in the tray is on and a tray is there. */
  onTrayReadyChange?: (ready: boolean) => void;
}) {
  const hackdesk = getHackDeskAPI();
  // Only an Electron window with settings access shows this section.
  const api = hackdesk?.settings ? hackdesk : undefined;
  const [settings, setSettings] = useState<QuickCaptureSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // macOS keeps running without a window anyway, in the menu bar.
  const offersTray = Boolean(api && api.platform !== 'darwin');
  const [trayAvailable, setTrayAvailable] = useState(true);
  const lastResetSignal = useRef(0);

  useEffect(() => {
    if (!active || !api) return;
    void api.settings.get()
      .then(saved => setSettings(saved.quickCapture ?? defaultQuickCaptureSettings))
      .catch(() => undefined);
    if (offersTray) {
      void api.app.getTrayAvailable?.().then(setTrayAvailable).catch(() => undefined);
    }
  }, [active, api, offersTray]);

  const trayReady = offersTray && trayAvailable && Boolean(settings?.keepRunningInTray);
  useEffect(() => {
    onTrayReadyChange?.(trayReady);
  }, [onTrayReadyChange, trayReady]);

  const save = useCallback(async (next: Partial<QuickCaptureSettings>) => {
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.settings.update({ quickCapture: next });
      setSettings(current => saved.quickCapture ?? { ...defaultQuickCaptureSettings, ...current, ...next });
    } catch (saveError) {
      setError(getAiErrorMessage(saveError));
    } finally {
      setBusy(false);
    }
  }, [api]);

  // The pin shortcut lives on the Shortcuts tab and resets there.
  const revertSection = useCallback(() => {
    void save({
      keepOpen: defaultQuickCaptureSettings.keepOpen,
      keepRunningInTray: defaultQuickCaptureSettings.keepRunningInTray,
    });
  }, [save]);

  // The header Reset button reaches this self-saving section through the page.
  useEffect(() => {
    if (!resetSignal || resetSignal === lastResetSignal.current) return;
    lastResetSignal.current = resetSignal;
    revertSection();
  }, [resetSignal, revertSection]);

  if (!api) return null;

  return (
    <SettingsSection
      title="Quick Hack"
      onRevert={revertSection}
      revertLabel="Reset Quick Hack and tray to defaults"
    >
      {error ? <p role="alert" className="text-sm text-destructive-default">{error}</p> : null}
      <SettingsSwitchRow
        id="settings-quick-capture-keep-open"
        label="Keep open after capture"
        description="Start Quick Hack pinned. Use the pin to change it for this session."
        checked={settings?.keepOpen ?? defaultQuickCaptureSettings.keepOpen}
        disabled={busy || !settings}
        onCheckedChange={checked => void save({ keepOpen: checked })}
      />
      {offersTray ? (
        <SettingsSwitchRow
          id="settings-keep-running-in-tray"
          label="Keep running in the tray"
          description={trayAvailable ? TRAY_DESCRIPTION : NO_TRAY_DESCRIPTION}
          checked={trayAvailable && (settings?.keepRunningInTray ?? defaultQuickCaptureSettings.keepRunningInTray)}
          disabled={busy || !settings || !trayAvailable}
          onCheckedChange={checked => void save({ keepRunningInTray: checked })}
        />
      ) : null}
    </SettingsSection>
  );
}
