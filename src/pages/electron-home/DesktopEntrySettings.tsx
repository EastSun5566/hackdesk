import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { SettingsActionRow, SettingsSection } from '@/components/SettingsPrimitives';
import { getHackDeskAPI, type DesktopEntryStatus } from '@/lib/electron-api';

const DESCRIPTIONS: Record<Exclude<DesktopEntryStatus, 'unavailable'>, string> = {
  missing: 'Open HackDesk from your launcher like other apps. On Wayland, the Quick Hack shortcut also needs it.',
  installed: 'HackDesk is in your applications menu. The entry follows this AppImage when it moves or updates.',
  external: 'Another installer added HackDesk to your applications menu.',
};

/**
 * Linux AppImage only: adds HackDesk to the applications menu, which an AppImage does not do by
 * itself. Hidden everywhere else, where the installer takes care of it.
 */
export function DesktopEntrySettings() {
  const [status, setStatus] = useState<DesktopEntryStatus>('unavailable');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getHackDeskAPI()?.app.getDesktopEntryStatus?.().then((next) => {
      if (!cancelled) setStatus(next);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (status === 'unavailable') return null;

  const install = status !== 'installed';
  const toggle = () => {
    const set = getHackDeskAPI()?.app.setDesktopEntryInstalled;
    if (!set) return;
    setBusy(true);
    set(install)
      .then(setStatus)
      .catch(() => {
        toast.error(install
          ? "Couldn't add HackDesk to the applications menu."
          : "Couldn't remove HackDesk from the applications menu.");
      })
      .finally(() => setBusy(false));
  };

  return (
    <SettingsSection title="Applications menu">
      <SettingsActionRow
        label="Show HackDesk in the applications menu"
        description={DESCRIPTIONS[status]}
        descriptionRole="status"
        action={status === 'external' ? null : (
          <Button variant="secondary" size="sm" disabled={busy} onClick={toggle}>
            {install ? 'Add to Menu' : 'Remove'}
          </Button>
        )}
      />
    </SettingsSection>
  );
}
