import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmDialog } from '@/components/ConfirmDialogHost';
import { Meter } from '@base-ui/react/meter';
import { Download, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectLabelValue, SelectTrigger } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { SettingsPage, SettingsSection } from '@/components/SettingsPrimitives';
import { getAiErrorMessage } from '@/lib/ai';
import { notifyDictationSettingsChanged, type DictationStatus } from '@/lib/dictation';
import { getHackDeskAPI } from '@/lib/electron-api';
import { defaultDictationSettings, type DictationSettings } from '@/lib/settings';

const SYSTEM_LOCALE_VALUE = '__system__';

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

export function describeDictationLocale(locale: string) {
  try {
    return languageNames.of(locale) ?? locale;
  } catch {
    return locale;
  }
}

function formatMegabytes(bytes: number) {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

type PendingDownload = { locale: string; requestId: string; fraction: number };

export function DictationSettingsPanel({ active, resetSignal = 0 }: { active: boolean; resetSignal?: number }) {
  const api = getHackDeskAPI();
  const [settings, setSettings] = useState<DictationSettings | null>(null);
  const [status, setStatus] = useState<DictationStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [download, setDownload] = useState<PendingDownload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const downloadRef = useRef<PendingDownload | null>(null);
  const lastResetSignal = useRef(0);

  const loadStatus = useCallback(async () => {
    if (!api?.dictation) return;
    try {
      setStatus(await api.dictation.status());
    } catch (statusError) {
      setStatus({ available: false, message: getAiErrorMessage(statusError), locales: [], installed: [], suggested: null });
    }
  }, [api]);

  // Checked each time the tab opens: a language may have been downloaded by another app meanwhile.
  useEffect(() => {
    if (!active || !api?.dictation) return;
    void api.settings.get().then(saved => setSettings(saved.dictation ?? defaultDictationSettings)).catch(() => undefined);
    void loadStatus();
  }, [active, api, loadStatus]);

  // A download left running when Settings closes is cancelled; macOS keeps what it finished.
  useEffect(() => () => {
    const pending = downloadRef.current;
    if (pending) void api?.dictation?.cancel(pending.requestId).catch(() => undefined);
  }, [api]);

  const revertSection = useCallback(() => {
    if (!api) return;
    void (async () => {
      try {
        const saved = await api.settings.update({ dictation: { ...defaultDictationSettings } });
        setSettings(saved.dictation ?? { ...defaultDictationSettings });
        notifyDictationSettingsChanged();
      } catch (saveError) {
        setError(getAiErrorMessage(saveError));
      }
    })();
  }, [api]);

  // The header Reset button reaches this self-saving page through its tab.
  useEffect(() => {
    if (!resetSignal || resetSignal === lastResetSignal.current) return;
    lastResetSignal.current = resetSignal;
    revertSection();
  }, [resetSignal, revertSection]);

  const save = async (next: DictationSettings) => {
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.settings.update({ dictation: next });
      setSettings(saved.dictation ?? next);
      notifyDictationSettingsChanged();
    } catch (saveError) {
      setError(getAiErrorMessage(saveError));
    } finally {
      setBusy(false);
    }
  };

  const handleEnabledChange = async (enabled: boolean) => {
    if (!settings || !api) return;
    if (enabled) {
      const { confirmed } = await confirmDialog({
        title: 'Turn on dictation?',
        message: status?.model
          ? 'HackDesk will use your microphone while you dictate.'
          : 'HackDesk will ask macOS for microphone access the first time you dictate.',
        detail: 'HackDesk listens only while you dictate. Speech is turned into text on this computer; the audio is never saved or sent anywhere.',
        confirmLabel: 'Turn On',
        cancelLabel: 'Cancel',
      });
      if (!confirmed) return;
    }
    void save({ ...settings, enabled });
  };

  const startDownload = async (locale: string) => {
    if (!api?.dictation) return;
    const next = { locale, requestId: crypto.randomUUID(), fraction: 0 };
    downloadRef.current = next;
    setDownload(next);
    setError(null);
    try {
      await api.dictation.install({ requestId: next.requestId, locale }, (event) => {
        if (event.type === 'progress' && downloadRef.current?.requestId === next.requestId) {
          setDownload(current => (current?.requestId === next.requestId ? { ...current, fraction: event.fraction } : current));
        }
      });
      await loadStatus();
    } catch (downloadError) {
      setError(getAiErrorMessage(downloadError));
    } finally {
      if (downloadRef.current?.requestId === next.requestId) {
        downloadRef.current = null;
        setDownload(null);
      }
    }
  };

  const removeModel = async () => {
    setBusy(true);
    setError(null);
    try {
      await api?.dictation?.removeModel();
      await loadStatus();
    } catch (removeError) {
      setError(getAiErrorMessage(removeError));
    } finally {
      setBusy(false);
    }
  };

  if (!api?.dictation) {
    return <p className="text-sm text-text-subtle">Dictation is available in the HackDesk desktop app.</p>;
  }

  const locale = settings?.locale ?? status?.suggested ?? null;
  const localeLabels: Record<string, string> = {
    [SYSTEM_LOCALE_VALUE]: status?.suggested ? `System language (${describeDictationLocale(status.suggested)})` : 'System language',
    ...Object.fromEntries((status?.locales ?? []).map(id => [id, describeDictationLocale(id)])),
  };
  const sortedLocales = [...(status?.locales ?? [])].sort((a, b) => localeLabels[a]!.localeCompare(localeLabels[b]!));
  const model = status?.model;
  const needsDownload = Boolean(status?.available && locale && (model ? !model.installed : !status.installed.includes(locale)));
  const downloadTitle = model ? `The speech model needs a one-time download (${formatMegabytes(model.bytes)})` : `${describeDictationLocale(locale ?? '')} needs a one-time download`;
  const downloading = download && (model || download.locale === locale) ? download : null;

  return (
    <SettingsPage>
      <SettingsSection
        title="Speech to text"
        description="Speech stays on this computer. Audio is not saved."
        onRevert={revertSection}
        revertLabel="Turn dictation off and follow the system language"
      >
        {error ? <p role="alert" className="text-sm text-destructive-default">{error}</p> : null}
        {!status || !settings ? (
          <p role="status" className="text-sm text-text-subtle">Checking…</p>
        ) : !status.available ? (
          <p className="text-sm text-text-subtle">{status.message}</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 text-sm">
              <label htmlFor="settings-dictation-enabled" className="font-medium">Dictate into notes</label>
              <Switch
                id="settings-dictation-enabled"
                checked={settings.enabled}
                disabled={busy}
                onCheckedChange={checked => void handleEnabledChange(checked)}
              />
            </div>

            {settings.enabled ? (
              <div className="grid gap-2 text-sm">
                <label htmlFor="settings-dictation-locale" className="font-medium">Language</label>
                <Select
                  name="settings-dictation-locale"
                  value={settings.locale ?? SYSTEM_LOCALE_VALUE}
                  onValueChange={(value) => {
                    if (typeof value === 'string') void save({ ...settings, locale: value === SYSTEM_LOCALE_VALUE ? null : value });
                  }}
                  items={Object.entries(localeLabels).map(([value, label]) => ({ value, label }))}
                >
                  <SelectTrigger id="settings-dictation-locale" className="w-full">
                    <SelectLabelValue value={settings.locale ?? SYSTEM_LOCALE_VALUE} labels={localeLabels} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={SYSTEM_LOCALE_VALUE}>{localeLabels[SYSTEM_LOCALE_VALUE]}</SelectItem>
                    {sortedLocales.map(id => <SelectItem key={id} value={id}>{localeLabels[id]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            {settings.enabled && needsDownload && locale ? (
              <div className="flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">{downloadTitle}</p>
                  {model ? <p className="text-text-subtle">It comes from Hugging Face and recognizes every language in the list.</p> : null}
                </div>
                {downloading ? (
                  <div className="flex items-center gap-3">
                    <Meter.Root value={Math.round(downloading.fraction * 100)} aria-label={`Downloading ${model ? 'the speech model' : describeDictationLocale(locale)}`} className="flex items-center gap-3">
                      <Meter.Track className="h-1.5 w-24 overflow-hidden rounded-full bg-background-selected">
                        <Meter.Indicator className="h-full rounded-full bg-primary-solid" />
                      </Meter.Track>
                      <span className="w-10 text-right text-xs tabular-nums text-text-subtle">{Math.round(downloading.fraction * 100)}%</span>
                    </Meter.Root>
                    {model ? <Button variant="secondary" size="sm" onClick={() => void api.dictation?.cancel(downloading.requestId)}>Cancel</Button> : null}
                  </div>
                ) : (
                  <Button variant="secondary" size="sm" disabled={Boolean(download)} onClick={() => void startDownload(locale)}>
                    {download
                      ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                      : <Download aria-hidden="true" className="h-3.5 w-3.5" />}
                    Download
                  </Button>
                )}
              </div>
            ) : null}

            {model?.installed ? (
              <div className="flex items-center justify-between gap-3 text-sm">
                <p className="font-medium">Speech model ({formatMegabytes(model.bytes)})</p>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void removeModel()}>Delete</Button>
              </div>
            ) : null}
          </>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
