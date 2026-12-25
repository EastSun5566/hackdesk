import type { PluginManifest } from './plugin-manifest';

/** A setting as a plugin's `plugin.json` declares it. */
export type PluginSetting = PluginManifest['contributes']['settings'][string];
/** A setting whose value HackDesk shows and the plugin's other files get, unlike a secret. */
export type ValueSetting = Exclude<PluginSetting, { type: 'secret' }>;
export type PluginSettingValue = ValueSetting['default'];

export const MAX_SETTING_TEXT = 1_000;
export const MAX_SECRET_TEXT = 10_000;

/** Whether the setting can have this value. One that was kept for another version of the plugin may not fit. */
export function isSettingValue(setting: ValueSetting, value: unknown): value is PluginSettingValue {
  switch (setting.type) {
    case 'boolean': return typeof value === 'boolean';
    case 'number': return Number.isFinite(value) && (value as number) >= (setting.min ?? -Infinity) && (value as number) <= (setting.max ?? Infinity);
    case 'string': return typeof value === 'string' && value.length <= MAX_SETTING_TEXT;
    case 'select': return setting.options.some((option) => option.value === value);
  }
}

/** The value a setting has: what the user chose, or its default. */
export function readSetting(setting: ValueSetting, kept: unknown): PluginSettingValue {
  return isSettingValue(setting, kept) ? kept : setting.default;
}

/** What `hd.settings.get` gives a plugin. */
export function readDeclaredSetting({ id, contributes: { settings } }: PluginManifest, name: string, kept: unknown) {
  const setting = Object.hasOwn(settings, name) ? settings[name] : null;
  if (!setting) throw new Error(`${name} is not a setting in ${id}'s plugin.json.`);
  if (setting.type === 'secret') throw new Error(`${name} is a secret. Read it in main.ts, with hd.secrets.get.`);
  return readSetting(setting, kept);
}
