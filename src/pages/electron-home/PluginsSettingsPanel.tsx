import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, Blocks, Copy, FolderOpen, Loader2, RefreshCw, Trash2, Undo2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { SettingsPage, SettingsSection, SettingsSwitchRow } from '@/components/SettingsPrimitives';
import { BUILT_IN_MANIFESTS, canBeOff } from '@/core/built-in-manifests';
import { getHackDeskAPI } from '@/lib/electron-api';
import { mustAsk, type UserPlugin, type UserPlugins } from '@/lib/user-plugins';
import { cn } from '@/lib/utils';

import { PluginQuestionDialog, type AskedAboutPlugin } from './PluginQuestionDialog';
import { PluginSettingsSection } from './PluginSettingsSection';
import { plugins as windowPlugins, usePluginContributions } from './plugins';
import { SAFE_MODE_TEXT } from './user-plugins';

/** What is wrong with a plugin: a sentence, and the lines someone fixing it needs. */
function findProblem({ on, version, allowed, error, problem }: UserPlugin, failure = problem) {
  if (error) {
    if (!allowed) return { summary: 'Fix this error to turn it on.', detail: error };
    return { summary: `The new files have an error.${on ? ` ${version} keeps running.` : ''}`, detail: error };
  }
  return on && failure ? { summary: 'It doesn’t work.', detail: failure } : null;
}

/** The Plugins page of Settings: the user's plugins, and what comes with HackDesk. */
export function PluginsSettingsPanel({ active }: { active: boolean }) {
  const api = getHackDeskAPI()?.plugins;
  const { failures } = usePluginContributions();
  const [list, setList] = useState<UserPlugins | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The plugin the user is asked about, before it runs or before it goes. */
  const [asked, setAsked] = useState<AskedAboutPlugin | null>(null);

  // Its files are looked at when the page opens, not watched.
  useEffect(() => {
    if (!active || !api) return;
    let left = false;
    const load = () => {
      api.list().then((next) => { if (!left) setList(next); }, (error: unknown) => {
        console.error('The plugins could not be listed.', error);
      });
    };
    load();
    // Another window may have changed them.
    const stop = api.onDidChange(load);
    return () => {
      left = true;
      stop();
    };
  }, [active, api]);

  const run = async (id: string, work: () => Promise<UserPlugins | void>) => {
    setBusy(id);
    try {
      const next = await work();
      if (next) setList(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That didn’t work.');
    } finally {
      setBusy(null);
    }
  };

  if (!api) return null;

  /** Runs a plugin from its files, after asking when they use more than the user allowed. */
  const build = (id: string, about: 'turn-on' | 'reload') => run(id, async () => {
    // Someone may have changed the files since the page opened.
    const fresh = await api.list();
    const plugin = fresh.plugins.find((candidate) => candidate.id === id);
    if (plugin && mustAsk(plugin)) {
      setAsked({ plugin, about });
      return fresh;
    }
    return about === 'reload' ? api.reload(id) : api.turnOn(id);
  });
  const confirm = () => {
    if (!asked) return;
    const { plugin: { id, files }, about } = asked;
    setAsked(null);
    if (about === 'remove') void run(id, () => api.remove(id));
    else if (about === 'reload') void run(id, () => api.reload(id, files?.permissions));
    else void run(id, () => api.turnOn(id, files?.permissions));
  };

  const withSettings = windowPlugins.manifests().filter(({ contributes }) => Object.keys(contributes.settings).length > 0);
  const alwaysOn = BUILT_IN_MANIFESTS.filter(({ id }) => !canBeOff(id)).map(({ title }) => title).sort();

  return (
    <SettingsPage>
      {list?.safeMode ? (
        <div role="status" className="flex items-center gap-3 rounded-lg border border-border-default bg-background-muted px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium leading-5 text-text-default">Your plugins are not running</p>
            <p className="text-xs leading-5 text-text-subtle">
              {SAFE_MODE_TEXT[list.safeMode]} Turn off the one you suspect, then start the others.
            </p>
          </div>
          <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => { void run('', () => api.start()); }}>Start Plugins</Button>
        </div>
      ) : null}

      <SettingsSection
        title="Your plugins"
        action={(
          <Button variant="secondary" size="sm" onClick={() => { void run('', () => api.openFolder()); }}>
            <FolderOpen aria-hidden="true" className="h-3.5 w-3.5" />
            Open Folder
          </Button>
        )}
      >
        {list && list.plugins.length > 0 ? (
          <ul data-settings-flush className="divide-y divide-border-subtle" aria-label="Your plugins">
            {list.plugins.map((plugin) => (
              <PluginRow
                key={plugin.id}
                plugin={plugin}
                running={plugin.on && !list.safeMode}
                problem={findProblem(plugin, list.safeMode ? undefined : failures.get(plugin.id))}
                busy={busy === plugin.id}
                disabled={busy !== null}
                onTurnOn={() => { void (plugin.allowed ? run(plugin.id, () => api.turnOn(plugin.id)) : build(plugin.id, 'turn-on')); }}
                onTurnOff={() => { void run(plugin.id, () => api.turnOff(plugin.id)); }}
                onReload={() => { void build(plugin.id, 'reload'); }}
                onGoBack={() => { void run(plugin.id, async () => api.goBack?.(plugin.id)); }}
                onRemove={() => setAsked({ plugin, about: 'remove' })}
              />
            ))}
          </ul>
        ) : null}
        {list?.plugins.length === 0 ? (
          <div data-settings-flush className="flex flex-col items-center gap-2 px-6 py-8 text-center">
            <Blocks aria-hidden="true" className="size-6 text-icon-subtle" />
            <p className="text-sm font-medium leading-5 text-text-default">No plugins yet</p>
            <p className="max-w-sm text-xs leading-5 text-text-subtle">
              Add one to <code className="font-mono">~/.hackdesk/plugins</code>, or ask a coding agent.
            </p>
          </div>
        ) : null}
      </SettingsSection>

      {withSettings.map((manifest) => <PluginSettingsSection key={manifest.id} plugin={manifest} />)}

      <SettingsSection title="Comes with HackDesk">
        {BUILT_IN_MANIFESTS.filter(({ id }) => canBeOff(id)).map(({ id, title }) => (
          <SettingsSwitchRow
            key={id}
            id={`plugin-${id}`}
            label={title}
            checked={!list?.off.includes(id)}
            disabled={!list || busy !== null}
            onCheckedChange={(on) => { void run(id, () => (on ? api.turnOn(id) : api.turnOff(id))); }}
          />
        ))}
        <p className="text-xs leading-5 text-text-subtle">
          {alwaysOn.join(', ')}
        </p>
      </SettingsSection>

      <PluginQuestionDialog asked={asked} onCancel={() => setAsked(null)} onConfirm={confirm} />
    </SettingsPage>
  );
}

function PluginRow({ plugin, running, problem, busy, disabled, onTurnOn, onTurnOff, onReload, onGoBack, onRemove }: {
  plugin: UserPlugin;
  running: boolean;
  problem: ReturnType<typeof findProblem>;
  busy: boolean;
  disabled: boolean;
  onTurnOn: () => void;
  onTurnOff: () => void;
  onReload: () => void;
  onGoBack: () => void;
  onRemove: () => void;
}) {
  const { id, title, version, description, on, allowed, canGoBack, changed } = plugin;
  const reloadIcon = busy
    ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
    : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />;
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-3">
        <Blocks aria-hidden="true" className={cn('size-4 shrink-0', running ? 'text-primary-default' : 'text-icon-subtle')} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm leading-5">
            <span className="truncate font-medium text-text-default">{title}</span>
            {version ? <span className="text-xs tabular-nums text-text-subtle">{version}</span> : null}
            {allowed ? null : (
              <span className="rounded-full bg-background-selected px-2 text-xs leading-5 text-text-emphasize">New</span>
            )}
          </p>
          {description ? <p className="text-xs leading-5 text-text-subtle">{description}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {changed ? (
            <>
              <span className="pr-1.5 text-xs text-text-subtle">Files changed</span>
              <Button variant="secondary" size="sm" aria-label={`Reload ${title}`} disabled={disabled} onClick={onReload}>
                {reloadIcon}
                Reload
              </Button>
            </>
          ) : null}
          {running && !changed ? (
            <IconAction label={`Reload ${title}`} disabled={disabled} onClick={onReload}>{reloadIcon}</IconAction>
          ) : null}
          {canGoBack ? (
            <IconAction label={`Go back to the last version of ${title}`} tooltip="Go Back" disabled={disabled} onClick={onGoBack}>
              <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
            </IconAction>
          ) : null}
          <IconAction label={`Remove ${title}`} disabled={disabled} onClick={onRemove}>
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </IconAction>
          <Switch
            id={`plugin-${id}`}
            className="ml-2"
            aria-label={title}
            checked={on}
            disabled={disabled}
            onCheckedChange={(checked) => (checked ? onTurnOn() : onTurnOff())}
          />
        </div>
      </div>
      {problem ? (
        <div role="alert" className="ml-7 flex items-start gap-2 rounded border border-state-danger-border bg-state-danger-bg-light py-2 pl-2.5 pr-2 text-xs leading-5 text-text-default">
          <AlertCircle aria-hidden="true" className="mt-0.75 h-3.5 w-3.5 shrink-0 text-state-danger-text" />
          <div className="min-w-0 flex-1">
            <p>{problem.summary}</p>
            <p className="whitespace-pre-wrap break-words font-mono">{problem.detail}</p>
          </div>
          <CopyButton text={`${id}: ${problem.detail}`} />
        </div>
      ) : null}
    </li>
  );
}

function CopyButton({ text }: { text: string }) {
  const copy = () => {
    getHackDeskAPI()?.app.writeClipboardText?.(text).then(
      () => toast.success('Copied the error'),
      () => toast.error('The error could not be copied.'),
    );
  };
  return (
    <Button variant="secondary" size="sm" onClick={copy}>
      <Copy aria-hidden="true" className="h-3.5 w-3.5" />
      Copy
    </Button>
  );
}

function IconAction({ label, tooltip = label, disabled, onClick, children }: { label: string; tooltip?: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip content={tooltip}>
      <Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}
