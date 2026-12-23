import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, Blocks, Copy, FolderOpen, Loader2, RefreshCw, Trash2 } from 'lucide-react';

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
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import type { PluginPermission } from '@/core/plugin-manifest';
import { getHackDeskAPI } from '@/lib/electron-api';
import { newPermissions, type UserPlugin, type UserPlugins } from '@/lib/user-plugins';
import { cn } from '@/lib/utils';

import { plugins as windowPlugins, usePluginContributions } from './plugins';
import { SettingsPage, SettingsSection } from './SettingsPrimitives';
import { SAFE_MODE_TEXT } from './user-plugins';

const PERMISSION_LABELS: Record<PluginPermission, string> = {
  'notes.read': 'Your notes (read)',
  'notes.write': 'Your notes (change)',
  network: 'The network',
  files: 'Files on this computer',
  secrets: 'Passwords and keys you give it',
  shell: 'Other programs on this computer',
};

function describePermissions(permissions: PluginPermission[]) {
  const both = permissions.includes('notes.read') && permissions.includes('notes.write');
  const labels = permissions.map((permission) => PERMISSION_LABELS[permission]);
  if (!both) return labels.length > 0 ? labels : ['Nothing in particular'];
  return ['Your notes (read and change)', ...labels.filter((label) => !label.startsWith('Your notes'))];
}

/** What is wrong with a plugin: a sentence, and the lines someone fixing it needs. */
function findProblem({ on, version, allowed, error }: UserPlugin, failure: string | undefined) {
  if (error) {
    if (!allowed) return { summary: 'Its files have an error, so it can’t be turned on.', detail: error };
    return { summary: `The files on disk have an error${on ? `, so ${version} keeps running` : ''}.`, detail: error };
  }
  return on && failure ? { summary: 'It is on, but it doesn’t work.', detail: failure } : null;
}

/** The Plugins page of Settings: the user's plugins, and what comes with HackDesk. */
export function PluginsSettingsPanel({ active }: { active: boolean }) {
  const api = getHackDeskAPI()?.plugins;
  const { failures } = usePluginContributions();
  const [list, setList] = useState<UserPlugins | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The plugin the user is asked about, before it runs or before it goes. */
  const [asked, setAsked] = useState<{ plugin: UserPlugin; about: 'turn-on' | 'reload' | 'remove' } | null>(null);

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
    const mustAsk = plugin?.files && (!plugin.allowed || newPermissions(plugin).length > 0);
    if (mustAsk) {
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

  const builtIns = windowPlugins.manifests().filter(({ id }) => id.startsWith('hackdesk.')).map(({ title }) => title).sort();

  return (
    <SettingsPage>
      {list?.safeMode ? (
        <div role="status" className="flex items-center gap-3 rounded-lg border border-border-default bg-background-muted px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium leading-5 text-text-default">Your plugins are not running</p>
            <p className="text-xs leading-5 text-text-subtle">
              {SAFE_MODE_TEXT[list.safeMode]} Turn off the one you suspect, then start the rest.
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
              Put a plugin’s folder in <code className="font-mono">~/.hackdesk/plugins</code>, then turn it on here.
              A coding agent can write one for you.
            </p>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection title="Comes with HackDesk">
        <p className="text-xs leading-5 text-text-subtle">
          {new Intl.ListFormat('en-GB').format(builtIns)} are plugins too, always on.
        </p>
      </SettingsSection>

      <AskDialog asked={asked} onCancel={() => setAsked(null)} onConfirm={confirm} />
    </SettingsPage>
  );
}

function PluginRow({ plugin, running, problem, busy, disabled, onTurnOn, onTurnOff, onReload, onRemove }: {
  plugin: UserPlugin;
  running: boolean;
  problem: ReturnType<typeof findProblem>;
  busy: boolean;
  disabled: boolean;
  onTurnOn: () => void;
  onTurnOff: () => void;
  onReload: () => void;
  onRemove: () => void;
}) {
  const { id, title, version, description, on, allowed, changed } = plugin;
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

function IconAction({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}

function AskDialog({ asked, onCancel, onConfirm }: {
  asked: { plugin: UserPlugin; about: 'turn-on' | 'reload' | 'remove' } | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={asked !== null} onOpenChange={(open) => { if (!open) onCancel(); }}>
      {asked ? (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {{ 'turn-on': 'Turn on', reload: 'Reload', remove: 'Remove' }[asked.about]} “{asked.plugin.title}”?
            </AlertDialogTitle>
            <AlertDialogDescription>{describeQuestion(asked)}</AlertDialogDescription>
          </AlertDialogHeader>
          {asked.about === 'remove' ? null : (
            <dl className="grid grid-cols-4 gap-x-4 gap-y-1 text-xs leading-5">
              <dt className="text-text-subtle">{asked.about === 'reload' ? 'Now also uses' : 'Says it uses'}</dt>
              <dd className="col-span-3 text-text-default">
                {describePermissions(asked.about === 'reload' ? newPermissions(asked.plugin) : asked.plugin.files?.permissions ?? []).join(', ')}
              </dd>
              <dt className="text-text-subtle">Folder</dt>
              <dd className="col-span-3 break-all font-mono text-text-default">{asked.plugin.path}</dd>
            </dl>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={asked.about === 'remove' ? 'destructive-solid' : 'primary'} onClick={onConfirm}>
              {{ 'turn-on': 'Turn On', reload: 'Reload', remove: 'Remove' }[asked.about]}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}

function describeQuestion({ plugin: { on, version, files }, about }: { plugin: UserPlugin; about: 'turn-on' | 'reload' | 'remove' }) {
  if (about === 'remove') return 'Its folder moves to the Trash.';
  if (about === 'reload') {
    return `Version ${files?.version} says it uses more than ${version} did.${on ? ` Until you reload it, ${version} keeps running.` : ''}`;
  }
  return 'A plugin can do anything HackDesk can, such as read and change your notes. Turn it on only if you trust where it came from, as with an app you install.';
}
