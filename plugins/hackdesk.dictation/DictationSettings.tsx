import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Meter } from '@base-ui/react/meter';
import {
  Button,
  confirmDialog,
  Select,
  SelectContent,
  SelectItem,
  SelectLabelValue,
  SelectTrigger,
  SettingsSection,
  Switch,
} from '@hackdesk/plugin/ui/proposed';
import { Download, Loader2 } from 'lucide-react';

import type { DictationStatus } from './dictation';
import type { DictationSettings as Settings, DictationSettingsStore } from './settings';

const SYSTEM_LOCALE_VALUE = '__system__';

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

function describeDictationLocale(locale: string) {
  try {
    return languageNames.of(locale) ?? locale;
  } catch {
    return locale;
  }
}

function formatMegabytes(bytes: number) {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The plugin's `main.ts`, as far as Settings needs it. */
export type Recognizer = {
  status: () => Promise<DictationStatus>;
  /** Fails when cancelled. */
  install: (locale: string, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => Promise<void>;
  /** Deletes the model that `install` downloaded, on Windows and Linux. */
  removeModel: () => Promise<void>;
};

type PendingDownload = { locale: string; cancel: () => void; fraction: number };

/** What Settings › Dictation shows. */
export function DictationSettings({ active, settings: store, recognizer }: { active: boolean; settings: DictationSettingsStore; recognizer: Recognizer }) {
  const settings = useSyncExternalStore(store.onDidChange, store.get);
  const [status, setStatus] = useState<DictationStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [download, setDownload] = useState<PendingDownload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const downloadRef = useRef<PendingDownload | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await recognizer.status());
    } catch (statusError) {
      setStatus({ available: false, message: errorMessage(statusError), locales: [], installed: [], suggested: null });
    }
  }, [recognizer]);

  // Checked each time the tab opens: a language may have been downloaded by another app meanwhile.
  useEffect(() => {
    if (active) void loadStatus();
  }, [active, loadStatus]);

  // A download left running when Settings closes is cancelled; macOS keeps what it finished.
  useEffect(() => () => downloadRef.current?.cancel(), []);

  const run = async (change: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await change();
    } catch (changeError) {
      setError(errorMessage(changeError));
    } finally {
      setBusy(false);
    }
  };
  const save = (changes: Partial<Settings>) => run(() => store.set(changes));

  const handleEnabledChange = async (enabled: boolean) => {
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
    void save({ enabled });
  };

  const startDownload = async (locale: string) => {
    const cancelled = new AbortController();
    const next = { locale, cancel: () => cancelled.abort(), fraction: 0 };
    downloadRef.current = next;
    setDownload(next);
    setError(null);
    try {
      await recognizer.install(locale, {
        signal: cancelled.signal,
        onProgress: (fraction) => {
          if (downloadRef.current === next) setDownload({ ...next, fraction });
        },
      });
      await loadStatus();
    } catch (downloadError) {
      if (!cancelled.signal.aborted) setError(errorMessage(downloadError));
    } finally {
      if (downloadRef.current === next) {
        downloadRef.current = null;
        setDownload(null);
      }
    }
  };

  const removeModel = () => run(async () => {
    await recognizer.removeModel();
    await loadStatus();
  });

  const locale = settings.locale ?? status?.suggested ?? null;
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
    <SettingsSection
      title="Speech to text"
      description="Speech stays on this computer. Audio is not saved."
      onRevert={() => void run(store.reset)}
      revertLabel="Turn dictation off and follow the system language"
    >
      {error ? <p role="alert" className="text-sm text-destructive-default">{error}</p> : null}
      {!status ? (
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
                  if (typeof value === 'string') void save({ locale: value === SYSTEM_LOCALE_VALUE ? null : value });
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
                  {model ? <Button variant="secondary" size="sm" onClick={downloading.cancel}>Cancel</Button> : null}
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
  );
}
