import type { PluginManifest } from './plugin-manifest';

/** A setting as a plugin's `plugin.json` declares it. */
export type PluginSetting = PluginManifest['contributes']['settings'][string];
export type PluginSettingValue = PluginSetting['default'];

export const MAX_SETTING_TEXT = 1_000;

/** Whether the setting can have this value. One that was kept for another version of the plugin may not fit. */
export function isSettingValue(setting: PluginSetting, value: unknown): value is PluginSettingValue {
  switch (setting.type) {
    case 'boolean': return typeof value === 'boolean';
    case 'number': return Number.isFinite(value) && (value as number) >= (setting.min ?? -Infinity) && (value as number) <= (setting.max ?? Infinity);
    case 'string': return typeof value === 'string' && value.length <= MAX_SETTING_TEXT;
    case 'select': return setting.options.some((option) => option.value === value);
  }
}

/** The value a setting has: what the user chose, or its default. */
export function readSetting(setting: PluginSetting, kept: unknown): PluginSettingValue {
  return isSettingValue(setting, kept) ? kept : setting.default;
}
