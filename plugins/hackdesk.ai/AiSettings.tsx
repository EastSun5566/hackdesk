import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Meter } from '@base-ui/react/meter';
import {
  Button,
  confirmDialog,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectLabelValue,
  SelectTrigger,
  SettingsSection,
  Switch,
  toast,
} from '@hackdesk/plugin/ui/proposed';
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';

import {
  AI_PROVIDER_COMMANDS,
  AI_PROVIDER_IDS,
  AI_PROVIDER_TITLES,
  AI_SIGN_IN_COMMANDS,
  MAX_AI_CUSTOM_COMMANDS,
  MAX_AI_PATH_CHARACTERS,
  MAX_AI_TRANSLATE_LANGUAGE_CHARACTERS,
  isAcpAgent,
  type AcpAgentId,
  type AiProviderId,
  type AiProviderStatus,
  type AiUsageWindow,
} from './ai';
import { AiCommandDialog } from './AiCommandDialog';
import { errorMessage } from './error-message';
import { createAiCustomCommand, defaultAiSettings, type AiCustomCommand, type AiProviderSettings, type AiSettings, type AiSettingsStore } from './settings';

const DEFAULT_MODEL_VALUE = '__default__';
const PROVIDER_VENDORS: Record<Exclude<AiProviderId, AcpAgentId | 'apple'>, string> = { codex: 'OpenAI', claude: 'Anthropic' };

function describeAiProviderAccess(id: AiProviderId) {
  const title = AI_PROVIDER_TITLES[id];
  if (id === 'apple') {
    return 'Text you send with AI actions stays on this Mac: the model built into macOS works on it, with no account and no usage fees. The model is small, so it suits short text and may make more mistakes. Ask Your Notes needs another provider.';
  }
  if (isAcpAgent(id)) {
    return `Text you send with AI actions goes to ${title} and the model provider it is set up with, and counts toward your usage there. HackDesk turns off its tools and runs it in a private folder.`;
  }
  return `Text you send with AI actions goes to ${PROVIDER_VENDORS[id]} through your own ${title} account and counts toward its usage limits. HackDesk turns off its tools, never reads or stores its keys, and runs it in a private empty folder.`;
}

/** Codex and Claude are always offered; the others only once they are found on this computer. */
function isProviderListed(id: AiProviderId, settings: AiSettings, status: AiProviderStatus | undefined) {
  const { enabled, commandPath } = settings.providers[id];
  return id === 'codex' || id === 'claude' || enabled || commandPath !== null || Boolean(status?.command);
}

export function describeAiProviderStatus(status: AiProviderStatus | undefined) {
  if (!status) return 'Checking…';
  switch (status.phase) {
    case 'checking': return 'Checking…';
    case 'not-installed': return 'Not installed';
    case 'sign-in-required': return 'Sign in required';
    case 'failed': return 'Needs attention';
    // An agent without a model list still works, with the model it is set up with.
    case 'ready': return [status.plan ?? 'Ready', ...(status.models.length ? [`${status.models.length} models`] : [])].join(' · ');
    case 'idle': return status.enabled ? 'Not checked yet' : 'Off';
  }
}

function formatWindow(minutes: number | null) {
  if (!minutes) return 'Usage window';
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}-day window`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour window`;
  return `${minutes}-minute window`;
}

function formatReset(resetsAt: number | null) {
  if (!resetsAt) return null;
  const minutes = Math.max(0, Math.round((resetsAt * 1000 - Date.now()) / 60_000));
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  const parts = days ? [`${days} d`, `${hours} hr`] : hours ? [`${hours} hr`, `${minutes % 60} min`] : [`${minutes} min`];
  return `Resets in ${parts.join(' ')}`;
}

function UsageRow({ window }: { window: AiUsageWindow }) {
  const left = Math.round(100 - window.usedPercent);
  const reset = formatReset(window.resetsAt);
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <div>
        <p className="font-medium">{formatWindow(window.windowMinutes)}</p>
        {reset ? <p className="text-xs text-text-subtle">{reset}</p> : null}
      </div>
      <Meter.Root value={left} aria-label={`${formatWindow(window.windowMinutes)} remaining`} className="flex items-center gap-3">
        <Meter.Track className="h-1.5 w-32 overflow-hidden rounded-full bg-background-selected">
          <Meter.Indicator className="h-full rounded-full bg-primary-solid" />
        </Meter.Track>
        <span className="w-16 text-right text-xs tabular-nums text-text-subtle">{left}% left</span>
      </Meter.Root>
    </div>
  );
}

function ProviderCard({
  id,
  status,
  settings,
  isDefault,
  busy,
  onEnabledChange,
  onModelChange,
  onCommandPathChange,
  onIgnoreApiKeyChange,
  onRefresh,
}: {
  id: AiProviderId;
  status: AiProviderStatus | undefined;
  settings: AiProviderSettings;
  isDefault: boolean;
  busy: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onModelChange: (model: string | null) => void;
  /** Gives whether it was saved. */
  onCommandPathChange: (path: string | null) => Promise<boolean>;
  onIgnoreApiKeyChange: (ignore: boolean) => void;
  onRefresh: () => void;
}) {
  const title = AI_PROVIDER_TITLES[id];
  const switchId = `settings-ai-${id}-enabled`;
  const modelId = `settings-ai-${id}-model`;
  const pathId = `settings-ai-${id}-command`;
  const ignoreKeyId = `settings-ai-${id}-ignore-api-key`;
  // Only Claude reads ANTHROPIC_API_KEY, and the choice only matters once a key is exported.
  const showApiKeyChoice = id === 'claude' && (status?.apiKeyInEnvironment || settings.ignoreApiKey);
  const [typedPath, setTypedPath] = useState<string | null>(null);
  const saveTypedPath = async () => {
    if (typedPath === null) return;
    const next = typedPath.trim() || null;
    if (next === settings.commandPath || await onCommandPathChange(next)) setTypedPath(null);
  };
  const checking = status?.phase === 'checking';
  const modelLabels: Record<string, string> = {
    [DEFAULT_MODEL_VALUE]: 'Default',
    ...Object.fromEntries((status?.models ?? []).map(model => [model.id, model.label])),
  };
  if (settings.model && !modelLabels[settings.model]) modelLabels[settings.model] = settings.model;

  return (
    // A row of the Providers card, with its options under a rule of their own.
    <div data-settings-flush>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <label htmlFor={switchId} className="text-sm font-semibold">
            {title}
            {isDefault ? <span className="ml-2 rounded-full bg-background-selected px-1.5 py-0.5 text-2xs font-medium text-text-subtle">Default</span> : null}
          </label>
          <p className="truncate text-xs text-text-subtle">
            {describeAiProviderStatus(status)}
          </p>
        </div>
        <Switch
          id={switchId}
          checked={settings.enabled}
          disabled={busy}
          onCheckedChange={checked => onEnabledChange(checked)}
        />
      </div>

      {settings.enabled || status?.phase === 'not-installed' || status?.phase === 'failed' ? (
        <div className="space-y-3 border-t border-border-subtle px-4 py-3">
          <div className="flex items-start justify-between gap-3 text-sm">
            <div className="min-w-0">
              <p className="text-xs leading-5 text-text-subtle" role={status?.phase === 'failed' ? 'alert' : undefined}>
                {status?.phase === 'sign-in-required' && id !== 'apple'
                  ? `Run \`${AI_SIGN_IN_COMMANDS[id]}\` in a terminal, then refresh.`
                  : status?.message ?? (status?.version ? `${title} ${status.version}` : null)}
              </p>
            </div>
            <Button variant="secondary" size="sm" disabled={busy || checking} onClick={onRefresh}>
              {checking
                ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
              Refresh
            </Button>
          </div>

          {settings.enabled && status?.phase === 'ready' && id !== 'apple' ? (
            <div className="grid gap-2 text-sm">
              <label htmlFor={modelId} className="font-medium">Model</label>
              <Select
                name={modelId}
                value={settings.model ?? DEFAULT_MODEL_VALUE}
                onValueChange={(value) => {
                  if (typeof value === 'string') onModelChange(value === DEFAULT_MODEL_VALUE ? null : value);
                }}
                items={Object.entries(modelLabels).map(([value, label]) => ({ value, label }))}
              >
                <SelectTrigger id={modelId} className="w-full">
                  <SelectLabelValue value={settings.model ?? DEFAULT_MODEL_VALUE} labels={modelLabels} />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(modelLabels).map(([value, label]) => (
                    <SelectItem key={value} value={value}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {settings.enabled && status?.usage?.primary ? <UsageRow window={status.usage.primary} /> : null}
          {settings.enabled && status?.usage?.secondary ? <UsageRow window={status.usage.secondary} /> : null}

          {showApiKeyChoice ? (
            <div className="flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <label htmlFor={ignoreKeyId} className="font-medium">Use Claude subscription</label>
                <p className="text-xs leading-5 text-text-subtle">
                  Use your claude.ai plan instead of ANTHROPIC_API_KEY billing.
                </p>
              </div>
              <Switch
                id={ignoreKeyId}
                checked={settings.ignoreApiKey}
                disabled={busy}
                onCheckedChange={checked => onIgnoreApiKeyChange(checked)}
              />
            </div>
          ) : null}

          {id === 'apple' ? null : (
            <div className="grid gap-2 text-sm">
              <label htmlFor={pathId} className="font-medium">Command path</label>
              <Input
                id={pathId}
                value={typedPath ?? settings.commandPath ?? ''}
                maxLength={MAX_AI_PATH_CHARACTERS}
                placeholder={status?.command ?? 'Automatic'}
                spellCheck={false}
                disabled={busy}
                onChange={event => setTypedPath(event.target.value)}
                onBlur={() => void saveTypedPath()}
              />
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

type Check = (id: AiProviderId) => Promise<AiProviderStatus>;

/** The AI settings. `check` finds a provider, and starts it when it is on. */
export function AiSettingsSections({ active, settings, check }: { active: boolean; settings: AiSettingsStore; check: Check }) {
  const aiSettings = useSyncExternalStore(settings.onDidChange, settings.get);
  const [statuses, setStatuses] = useState<Partial<Record<AiProviderId, AiProviderStatus>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checkedRef = useRef(false);

  const refresh = useCallback(async (id: AiProviderId) => {
    setStatuses(current => ({ ...current, [id]: { ...(current[id] ?? { id, enabled: false, message: null, version: null, command: null, plan: null, models: [], usage: null, apiKeyInEnvironment: false }), phase: 'checking' } }));
    try {
      const status = await check(id);
      setStatuses(current => ({ ...current, [id]: status }));
    } catch (refreshError) {
      setError(errorMessage(refreshError));
    }
  }, [check]);

  // Checked only once the page is on screen: an enabled provider's check starts its CLI.
  useEffect(() => {
    if (!active || checkedRef.current) return;
    checkedRef.current = true;
    for (const id of AI_PROVIDER_IDS) void refresh(id);
  }, [active, refresh]);

  /** Gives whether it was saved, so that a field can keep what was typed when it was not. */
  const save = async (changes: Partial<AiSettings>, refreshId?: AiProviderId) => {
    setBusy(true);
    setError(null);
    try {
      await settings.set(changes);
      if (refreshId) await refresh(refreshId);
      return true;
    } catch (saveError) {
      setError(errorMessage(saveError));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const updateProvider = (id: AiProviderId, patch: Partial<AiProviderSettings>, refreshAfter = false) => {
    // As they are now: the user may have thought about a question meanwhile.
    const current = settings.get();
    const providers = { ...current.providers, [id]: { ...current.providers[id], ...patch } };
    const defaultProvider = current.defaultProvider && providers[current.defaultProvider].enabled
      ? current.defaultProvider
      : AI_PROVIDER_IDS.find(providerId => providers[providerId].enabled) ?? null;
    return save({ providers, defaultProvider }, refreshAfter ? id : undefined);
  };

  const handleEnabledChange = async (id: AiProviderId, enabled: boolean) => {
    if (enabled) {
      const title = AI_PROVIDER_TITLES[id];
      const { confirmed } = await confirmDialog({
        title: `Turn on ${title}?`,
        message: id === 'apple'
          ? 'Let HackDesk use the AI model built into macOS?'
          : `Let HackDesk run the ${AI_PROVIDER_COMMANDS[id]} command signed in on this computer?`,
        detail: describeAiProviderAccess(id),
        confirmLabel: 'Turn On',
        cancelLabel: 'Cancel',
      });
      if (!confirmed) return;
    }
    void updateProvider(id, { enabled }, true);
  };

  const enabledIds = AI_PROVIDER_IDS.filter(id => aiSettings.providers[id].enabled);
  const providerLabels = Object.fromEntries(enabledIds.map(id => [id, AI_PROVIDER_TITLES[id]]));

  return (
    <>
      <SettingsSection
        title="Providers"
        description="Uses the AI tools set up on this computer."
        onRevert={() => void save({ providers: defaultAiSettings.providers, defaultProvider: null })}
        revertLabel="Turn providers off and clear the default"
      >
        {error ? <p role="alert" className="text-sm text-destructive-default">{error}</p> : null}
        {AI_PROVIDER_IDS.filter(id => isProviderListed(id, aiSettings, statuses[id])).map(id => (
          <ProviderCard
            key={id}
            id={id}
            status={statuses[id]}
            settings={aiSettings.providers[id]}
            isDefault={aiSettings.defaultProvider === id && enabledIds.length > 1}
            busy={busy}
            onEnabledChange={enabled => void handleEnabledChange(id, enabled)}
            onModelChange={model => void updateProvider(id, { model })}
            onCommandPathChange={commandPath => updateProvider(id, { commandPath }, true)}
            onIgnoreApiKeyChange={ignoreApiKey => void updateProvider(id, { ignoreApiKey }, true)}
            onRefresh={() => void refresh(id)}
          />
        ))}
      </SettingsSection>

      {enabledIds.length > 1 ? (
        <SettingsSection
          title="Default provider"
          onRevert={() => void save({ defaultProvider: null })}
          revertLabel="Clear the default provider"
        >
          <Select
            name="settings-ai-default-provider"
            value={aiSettings.defaultProvider ?? enabledIds[0]}
            onValueChange={(value) => {
              if (typeof value === 'string' && enabledIds.includes(value as AiProviderId)) {
                void save({ defaultProvider: value as AiProviderId });
              }
            }}
            items={enabledIds.map(id => ({ value: id, label: AI_PROVIDER_TITLES[id] }))}
          >
            <SelectTrigger aria-label="Default AI provider" className="w-full">
              <SelectLabelValue value={aiSettings.defaultProvider ?? enabledIds[0]} labels={providerLabels} />
            </SelectTrigger>
            <SelectContent>
              {enabledIds.map(id => <SelectItem key={id} value={id}>{AI_PROVIDER_TITLES[id]}</SelectItem>)}
            </SelectContent>
          </Select>
        </SettingsSection>
      ) : null}

      {enabledIds.length > 0 ? (
        <SettingsSection
          title="In the editor"
          onRevert={() => void save({ selectionChip: defaultAiSettings.selectionChip, translateLanguage: defaultAiSettings.translateLanguage })}
          revertLabel="Restore editor AI options"
        >
          <div className="flex items-center justify-between gap-3 text-sm">
            <label htmlFor="settings-ai-selection-chip" className="font-medium">Show AI button on selection</label>
            <Switch
              id="settings-ai-selection-chip"
              checked={aiSettings.selectionChip}
              disabled={busy}
              onCheckedChange={checked => void save({ selectionChip: checked })}
            />
          </div>
          <TranslateLanguageField
            value={aiSettings.translateLanguage}
            disabled={busy}
            onCommit={translateLanguage => save({ translateLanguage })}
          />
        </SettingsSection>
      ) : null}

      <CustomCommandsSection commands={aiSettings.customCommands} hasProvider={enabledIds.length > 0} onChange={settings.changeCommands} />
    </>
  );
}

type CommandEditor = { mode: 'new' } | { mode: 'edit'; command: AiCustomCommand };

function CustomCommandsSection({
  commands,
  hasProvider,
  onChange,
}: {
  commands: AiCustomCommand[];
  hasProvider: boolean;
  onChange: AiSettingsStore['changeCommands'];
}) {
  const [editor, setEditor] = useState<CommandEditor | null>(null);
  const full = commands.length >= MAX_AI_CUSTOM_COMMANDS;

  // The ⌘K menu lists commands in this order.
  const move = async (index: number, offset: -1 | 1) => {
    const id = commands[index]?.id;
    try {
      await onChange((current) => {
        const from = current.findIndex(item => item.id === id);
        const to = from + offset;
        if (from < 0 || to < 0 || to >= current.length) return current;
        const next = [...current];
        [next[from], next[to]] = [next[to]!, next[from]!];
        return next;
      });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const remove = async (command: AiCustomCommand) => {
    const { confirmed } = await confirmDialog({
      title: `Delete "${command.name}"?`,
      message: 'This removes the command from the ⌘K menu.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await onChange(current => current.filter(item => item.id !== command.id));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <SettingsSection
      title="Custom commands"
      description={hasProvider ? undefined : 'Enable an AI provider to run commands.'}
    >
      {commands.length > 0 ? (
        <ul data-settings-flush className="m-0 flex list-none flex-col divide-y divide-border-subtle p-0">
          {commands.map((command, index) => (
            <li key={command.id} className="flex items-start gap-1 py-2.5 pl-4 pr-2">
              <div className="mr-2 min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{command.name}</p>
                <p className="truncate text-xs text-text-subtle">
                  {command.delivery === 'replace' ? 'Replaces the selection' : 'Adds below'}
                  {' · '}
                  {command.prompt}
                </p>
              </div>
              <Button size="icon-sm" variant="ghost" aria-label={`Move ${command.name} up`} disabled={index === 0} onClick={() => void move(index, -1)}>
                <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={`Move ${command.name} down`} disabled={index === commands.length - 1} onClick={() => void move(index, 1)}>
                <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${command.name}`} onClick={() => setEditor({ mode: 'edit', command })}>
                <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={`Delete ${command.name}`} onClick={() => void remove(command)}>
                <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <Button variant="secondary" size="sm" disabled={full} onClick={() => setEditor({ mode: 'new' })}>
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          New command
        </Button>
        {full ? <p className="mt-1 text-xs text-text-subtle">You can save up to {MAX_AI_CUSTOM_COMMANDS} commands.</p> : null}
      </div>
      {editor ? (
        <AiCommandDialog
          open
          title={editor.mode === 'new' ? 'New AI command' : 'Edit AI command'}
          description="Uses the selection, or the whole note if nothing is selected."
          submitLabel={editor.mode === 'new' ? 'Create' : 'Save'}
          initial={editor.mode === 'new'
            ? { name: '', prompt: '', delivery: 'replace' }
            : { name: editor.command.name, prompt: editor.command.prompt, delivery: editor.command.delivery }}
          onOpenChange={(open) => {
            if (!open) setEditor(null);
          }}
          onSubmit={async (draft) => {
            await onChange(current => (editor.mode === 'new'
              ? [...current, createAiCustomCommand(draft)]
              : current.map(item => (item.id === editor.command.id ? { ...item, ...draft } : item))));
          }}
        />
      ) : null}
    </SettingsSection>
  );
}

function TranslateLanguageField({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (value: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const saveDraft = async () => {
    const next = draft?.trim();
    if (!next || next === value || await onCommit(next)) setDraft(null);
  };
  return (
    <div className="grid gap-2 text-sm">
      <label htmlFor="settings-ai-translate-language" className="font-medium">Translate into</label>
      <Input
        id="settings-ai-translate-language"
        value={draft ?? value}
        maxLength={MAX_AI_TRANSLATE_LANGUAGE_CHARACTERS}
        disabled={disabled}
        onChange={event => setDraft(event.target.value)}
        onBlur={() => void saveDraft()}
      />
    </div>
  );
}
