import { useState, useSyncExternalStore } from 'react';

import { Field, FieldError } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectLabelValue, SelectTrigger } from '@/components/ui/select';
import { toast } from '@/components/ui/toast';
import type { PluginManifest } from '@/core/plugin-manifest';
import { isSettingValue, MAX_SETTING_TEXT, readSetting, type PluginSetting, type PluginSettingValue } from '@/core/plugin-settings';

import { pluginData } from './plugin-data';
import { SettingsInput, SettingsRow, SettingsSection, SettingsSwitchRow } from './SettingsPrimitives';

function save(pluginId: string, key: string, value: PluginSettingValue | undefined) {
  pluginData.set(pluginId, 'settings', key, value).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : 'The setting could not be saved.');
  });
}

/** The settings a plugin declares in its `plugin.json`. */
export function PluginSettingsSection({ plugin: { id, title, contributes: { settings } } }: { plugin: PluginManifest }) {
  const reset = () => {
    for (const key of Object.keys(settings)) save(id, key, undefined);
  };
  return (
    <SettingsSection title={title} onRevert={reset}>
      {Object.entries(settings).map(([key, setting]) => <PluginSettingRow key={key} pluginId={id} name={key} setting={setting} />)}
    </SettingsSection>
  );
}

function PluginSettingRow({ pluginId, name, setting }: { pluginId: string; name: string; setting: PluginSetting }) {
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
  setting: Extract<PluginSetting, { type: 'number' | 'string' }>;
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
