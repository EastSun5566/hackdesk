import { useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { Field, FieldError } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectLabelValue, SelectTrigger } from '@/components/ui/select';
import { toast } from '@/components/ui/toast';
import { SettingsInput, SettingsRow, SettingsSecretInput, SettingsSection, SettingsSwitchRow } from '@/components/SettingsPrimitives';
import type { PluginManifest } from '@/core/plugin-manifest';
import { isSettingValue, MAX_SECRET_TEXT, MAX_SETTING_TEXT, readSetting, type PluginSettingValue, type ValueSetting } from '@/core/plugin-settings';
import { getDesktopAPI } from '@/lib/desktop-api';
import { stripIpcErrorPrefix } from '@/lib/note-errors';

import { pluginData } from './plugin-data';

function save(pluginId: string, key: string, value: PluginSettingValue | undefined) {
  pluginData.set(pluginId, 'settings', key, value).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : 'The setting could not be saved.');
  });
}

/** The settings a plugin declares in its `plugin.json`. */
export function PluginSettingsSection({ plugin: { id, title, contributes: { settings } } }: { plugin: PluginManifest }) {
  const withDefault = Object.keys(settings).filter((key) => settings[key].type !== 'secret');
  const reset = () => {
    for (const key of withDefault) save(id, key, undefined);
  };
  return (
    <SettingsSection title={title} onRevert={withDefault.length > 0 ? reset : undefined}>
      {Object.entries(settings).map(([key, setting]) => (setting.type === 'secret'
        ? <SecretRow key={key} pluginId={id} name={key} title={setting.title} description={setting.description} />
        : <PluginSettingRow key={key} pluginId={id} name={key} setting={setting} />))}
    </SettingsSection>
  );
}

function PluginSettingRow({ pluginId, name, setting }: { pluginId: string; name: string; setting: ValueSetting }) {
  const kept = useSyncExternalStore(
    (listener) => pluginData.onDidChange(pluginId, 'settings', listener),
    () => pluginData.get(pluginId, 'settings', name),
  );
  const value = readSetting(setting, kept);
  const onChange = (next: PluginSettingValue) => save(pluginId, name, next);
  const id = `plugin-setting-${pluginId}-${name}`;
  const { title, description } = setting;

  if (setting.type === 'boolean') {
    return <SettingsSwitchRow id={id} label={title} description={description} checked={value as boolean} onCheckedChange={onChange} />;
  }
  return (
    <SettingsRow label={title} description={description} htmlFor={id}>
      {setting.type === 'select' ? (
        <Select value={value as string} onValueChange={(next) => { if (isSettingValue(setting, next)) onChange(next); }}>
          <SelectTrigger id={id} aria-label={title} className="w-full">
            <SelectLabelValue value={value as string} labels={Object.fromEntries(setting.options.map((option) => [option.value, option.title]))} />
          </SelectTrigger>
          <SelectContent>
            {setting.options.map((option) => <SelectItem key={option.value} value={option.value}>{option.title}</SelectItem>)}
          </SelectContent>
        </Select>
      ) : <TypedSetting id={id} setting={setting} value={value} onChange={onChange} />}
    </SettingsRow>
  );
}

function describeRange({ min, max }: { min?: number; max?: number }) {
  if (min !== undefined && max !== undefined) return `Enter ${min} to ${max}.`;
  if (min !== undefined) return `Enter ${min} or more.`;
  return max !== undefined ? `Enter ${max} or less.` : 'Enter a number.';
}

/** A field that saves as the user types, once what they typed is a value the setting can have. */
function TypedSetting({ id, setting, value, onChange }: {
  id: string;
  setting: Extract<ValueSetting, { type: 'number' | 'string' }>;
  value: PluginSettingValue;
  onChange: (value: PluginSettingValue) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const parse = (text: string) => {
    if (setting.type === 'string') return text;
    return text.trim() ? Number(text) : NaN;
  };
  const wrong = typed !== null && !isSettingValue(setting, parse(typed));
  return (
    <Field invalid={wrong}>
      <SettingsInput
        id={id}
        type={setting.type === 'number' ? 'number' : 'text'}
        step="any"
        maxLength={MAX_SETTING_TEXT}
        value={typed ?? String(value)}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? `${id}-error` : undefined}
        autoComplete="off"
        onChange={(event) => {
          const text = event.target.value;
          setTyped(text);
          const next = parse(text);
          if (isSettingValue(setting, next)) onChange(next);
        }}
        onBlur={() => setTyped(null)}
      />
      {wrong && setting.type === 'number' ? <FieldError match id={`${id}-error`}>{describeRange(setting)}</FieldError> : null}
    </Field>
  );
}

/** A password or key. The window sends what the user types, and never gets it back. */
function SecretRow({ pluginId, name, title, description }: { pluginId: string; name: string; title: string; description?: string }) {
  const [kept, setKept] = useState(false);
  const [typed, setTyped] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `plugin-setting-${pluginId}-${name}`;

  useEffect(() => {
    let current = true;
    void getDesktopAPI()?.plugins?.listSecrets?.(pluginId).then((names) => { if (current) setKept(names.includes(name)); }, () => undefined);
    return () => { current = false; };
  }, [pluginId, name]);

  const keep = async (value: string | null) => {
    try {
      await getDesktopAPI()?.plugins?.setSecret?.({ id: pluginId, name, value });
      setKept(value !== null);
      setTyped('');
      setVisible(false);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? stripIpcErrorPrefix(failure.message) : 'It could not be saved.');
    }
  };

  return (
    <SettingsRow label={title} description={description} htmlFor={id}>
      <Field invalid={error !== null}>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SettingsSecretInput
              id={id}
              secretName={title}
              visible={visible}
              onVisibleChange={setVisible}
              value={typed}
              maxLength={MAX_SECRET_TEXT}
              placeholder={kept ? 'Saved' : undefined}
              autoComplete="off"
              aria-invalid={error !== null || undefined}
              aria-describedby={error === null ? undefined : `${id}-error`}
              onChange={(event) => { setTyped(event.target.value); setError(null); }}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && typed) void keep(typed); }}
            />
          </div>
          <Button size="sm" aria-label={`Save ${title}`} disabled={!typed} onClick={() => void keep(typed)}>Save</Button>
          {kept ? <Button size="sm" variant="ghost" aria-label={`Remove ${title}`} onClick={() => void keep(null)}>Remove</Button> : null}
        </div>
        {error === null ? null : <FieldError match id={`${id}-error`}>{error}</FieldError>}
      </Field>
    </SettingsRow>
  );
}
