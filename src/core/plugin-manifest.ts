import { z } from 'zod';

import { isValidCustomShortcutConfig } from '@/lib/keyboard-shortcuts';

import { isSettingValue } from './plugin-settings';
import { isPluginScheme } from './resource-uri';

/**
 * `plugin.json`, as RFC 0001 describes it. Only the parts HackDesk can act on are accepted: a field
 * from the RFC that isn't supported yet (themes, menus, …) is an error, not silently
 * ignored, so a plugin never seems to declare something that does nothing.
 */

const NAME = '[a-z0-9]+(?:-[a-z0-9]+)*';
const PLUGIN_ID = new RegExp(`^${NAME}\\.${NAME}$`);
const CONTRIBUTION_NAME = new RegExp(`^${NAME}$`);
const SETTING_NAME = /^[a-z][a-zA-Z0-9]{0,63}$/;
/** The version of the plugin API this HackDesk has. The second number grows when something is added. */
const API_VERSION = '1.0';
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const pluginIdSchema = z.string().regex(PLUGIN_ID, 'Use <publisher>.<name> in lowercase kebab-case, like acme.word-count.');

/** The icons HackDesk has for plugins. A new one is added when a plugin needs it. */
const PLUGIN_ICONS = ['download', 'mic', 'outline', 'search', 'slides', 'sparkles', 'zap'] as const;
export type PluginIconName = (typeof PLUGIN_ICONS)[number];

/** What a plugin can say it uses, as HackDesk shows it before the plugin first runs. One with a `main.ts` must say `background`. */
export const PLUGIN_PERMISSIONS = ['notes.read', 'notes.write', 'network', 'files', 'secrets', 'shell', 'background'] as const;
export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

/** What the palette and Settings show of a command or a view. */
const listed = {
  id: z.string(),
  title: z.string().trim().min(1).max(80),
  /** What it does, in a sentence. The palette and Settings search it, and `keywords`, too. */
  description: z.string().trim().max(200).default(''),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  icon: z.enum(PLUGIN_ICONS).optional(),
};

const description = z.string().trim().min(1).max(200).optional();

/** An argument, in the part of JSON Schema that a command line can give as `--name value`. */
const argSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('string'), description, enum: z.array(z.string().min(1).max(100)).min(1).max(50).optional() }),
  z.strictObject({ type: z.literal('number'), description }),
  z.strictObject({ type: z.literal('integer'), description }),
  z.strictObject({ type: z.literal('boolean'), description }),
]);

/**
 * What running a command does. One that does several counts as the last of them here:
 *
 * - `read` only gives something back.
 * - `view` changes only what HackDesk shows.
 * - `edit` changes a note's text or starts a note, unsaved, so undo takes it back.
 * - `save` writes to where the notes are kept.
 * - `confirm` can't be undone, or reaches outside HackDesk: the clipboard, the microphone, an AI provider or another app.
 */
const COMMAND_EFFECTS = ['read', 'view', 'edit', 'save', 'confirm'] as const;
export type CommandEffect = (typeof COMMAND_EFFECTS)[number];

const commandSchema = z.strictObject({
  ...listed,
  /**
   * What the command needs. Without it, the command is dimmed and says why. `editor` also takes a draft, and HackDesk
   * puts the focus in the note's editor before the command runs, in place of a view that shows the note. `popup` runs
   * only in the plugin's popup, with its keys: the palette, menus, agents and other plugins don't have it.
   */
  when: z.enum(['note', 'editor', 'popup']).optional(),
  /**
   * Where Settings lists the command. Without it, that is with the app's commands, or the note's when
   * it needs one. More of HackDesk's categories are added when a plugin needs them.
   */
  category: z.literal('navigation').optional(),
  /** What it does at most, which decides whether an agent may run it without asking (RFC 0002). */
  effect: z.enum(COMMAND_EFFECTS).default('edit'),
  /**
   * What an agent can give the command, as JSON Schema. One with a `required` argument is for agents and other
   * plugins only: the palette, keys and menus have no place to ask for it.
   */
  args: z.strictObject({
    type: z.literal('object'),
    properties: z.record(z.string(), argSchema),
    required: z.array(z.string()).default([]),
  }).optional(),
  /** Only the plugin itself runs it. No list has it, and agents and other plugins can't run it. */
  private: z.literal(true).optional(),
});
export type PluginCommand = z.infer<typeof commandSchema>;

const keybindingSchema = z.strictObject({
  command: z.string(),
  key: z.string().trim().refine(isValidCustomShortcutConfig, {
    message: 'Use a shortcut with a modifier, like mod+shift+w, that the editor and the system do not reserve.',
  }),
  /** Works from any app. For the command of a popup, which it also closes. */
  global: z.literal(true).optional(),
});

const slotEntry = { id: z.string(), title: z.string().trim().min(1).max(80) };

const slotEntrySchema = z.discriminatedUnion('slot', [
  /** A section in Note Details, the panel beside the note. */
  z.strictObject({ slot: z.literal('details'), ...slotEntry }),
  /** An item in the line at the bottom of the window. A click runs `command`, one of the plugin's own. */
  z.strictObject({ slot: z.literal('statusLine'), ...slotEntry, command: z.string().min(1).optional() }),
  /** An item in the menu of the tray icon (the menu bar on macOS), with the title of `command`, one of the plugin's own or a popup's. */
  z.strictObject({ slot: z.literal('menu.tray'), command: z.string().min(1) }),
  /**
   * Settings that need more than a form, drawn by the plugin (`hd.proposed.settings`). `page` is where Settings shows
   * them. More of its pages are added when a plugin needs them.
   */
  z.strictObject({ slot: z.literal('settings'), ...slotEntry, page: z.enum(['ai', 'dictation']) }),
]);

/** A way to show a note in its tab. HackDesk gives each view a command, "Show <title>". */
const viewSchema = z.strictObject({
  ...listed,
  /** What it can show. */
  match: z.strictObject({ language: z.literal('markdown') }),
  /** Which notes have a button for the view in their header: those with `type: slide`, or any note. */
  noteType: z.enum(['slide', 'any']).optional(),
});

/** A code fence the plugin shows as something else, such as a diagram. */
const fenceSchema = z.strictObject({
  /** The word after the fence's backticks. HackDesk ignores its case. */
  language: z.string().max(40).regex(/^[a-z0-9_-]+$/, 'Use lowercase letters, digits, - and _.'),
  /** What it shows, as in "Rendering Mermaid…". */
  title: z.string().trim().min(1).max(80),
});

/** A place with notes of its own. The plugin's `main.ts` reads and writes them (`hd.providers.register`). */
const providerSchema = z.strictObject({
  /** What the addresses of its notes start with, as in `gist://note/<id>`. */
  scheme: z.string(),
  /** What people see, such as "GitHub Gist". */
  title: z.string().trim().min(1).max(80),
});

/** What HackDesk shows of a setting. */
const settingText = {
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).optional(),
};

/** A setting HackDesk shows on the Plugins page. The plugin reads it with `hd.settings.get`. */
const settingSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('boolean'), ...settingText, default: z.boolean() }),
  z.strictObject({ type: z.literal('number'), ...settingText, default: z.number(), min: z.number().optional(), max: z.number().optional() }),
  z.strictObject({ type: z.literal('string'), ...settingText, default: z.string() }),
  z.strictObject({
    type: z.literal('select'),
    ...settingText,
    default: z.string(),
    options: z.array(z.strictObject({ value: z.string().min(1).max(100), title: z.string().trim().min(1).max(80) })).min(1).max(50),
  }),
  /** A password or key, which HackDesk keeps encrypted. Only `main.ts` can read it, with `hd.secrets.get`. */
  z.strictObject({ type: z.literal('secret'), ...settingText }),
]);

/**
 * A small window of its own, in front of other apps. The plugin draws it with `hd.proposed.popups`. HackDesk gives
 * each popup a command that opens it, with the popup's id and title.
 */
const popupSchema = z.strictObject({
  ...listed,
  width: z.number().int().min(200).max(1200),
  height: z.number().int().min(120).max(900),
});
export type PluginPopup = z.infer<typeof popupSchema>;

/** An editor for notes. HackDesk uses the first one it has. */
const editorSchema = z.strictObject({
  id: z.string(),
  title: z.string().trim().min(1).max(80),
});

const manifestSchema = z.strictObject({
  id: pluginIdSchema,
  version: z.string().regex(SEMVER, 'Use a semantic version, like 0.1.0.'),
  /** The first version of the API that has all the plugin uses. `1` is `1.0`. */
  api: z.string().regex(/^1(?:\.\d+)?$/, 'Use "1".'),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  /** `startup` runs the plugin's code when HackDesk starts, for one that must answer its first key at once, or that waits for a time. */
  activation: z.array(z.literal('startup')).max(1).default([]),
  /** Plugins this one uses through `hd.plugins.get`. They start first; without one of them, this one is turned off. */
  requires: z.array(pluginIdSchema).max(20).default([]),
  contributes: z.strictObject({
    commands: z.array(commandSchema).max(200).default([]),
    keybindings: z.array(keybindingSchema).max(200).default([]),
    slots: z.array(slotEntrySchema).max(50).default([]),
    views: z.array(viewSchema).max(50).default([]),
    fences: z.array(fenceSchema).max(50).default([]),
    editors: z.array(editorSchema).max(1).default([]),
    popups: z.array(popupSchema).max(10).default([]),
    providers: z.array(providerSchema).max(10).default([]),
    /** By the name the plugin reads each with. */
    settings: z.record(z.string(), settingSchema).default({}),
  }).default({ commands: [], keybindings: [], slots: [], views: [], fences: [], editors: [], popups: [], providers: [], settings: {} }),
  // Disclosures only: plugins are trusted code (RFC 0001, Trust).
  permissions: z.array(z.enum(PLUGIN_PERMISSIONS)).default([]),
});

export type PluginManifest = z.infer<typeof manifestSchema>;

/** Whether only the plugin itself can run a command. */
export const isOwnCommand = ({ private: isPrivate, when }: PluginCommand) => Boolean(isPrivate) || when === 'popup';

/** A plugin and those it needs, each once. */
export function listNeeded(pluginId: string, getRequires: (id: string) => readonly string[], needed = new Set<string>()) {
  if (needed.has(pluginId)) return needed;
  needed.add(pluginId);
  for (const id of getRequires(pluginId)) listNeeded(id, getRequires, needed);
  return needed;
}

export const isPluginId = (id: string) => PLUGIN_ID.test(id);

function issue(path: (string | number)[], message: string) {
  return new Error(`${path.join('.')}: ${message}`);
}

/** Goes before the other checks: what a later version added must not read as a mistake in `plugin.json`. */
function checkApi(api: string) {
  const [major, minor = 0] = api.split('.').map(Number);
  const [ownMajor, ownMinor] = API_VERSION.split('.').map(Number);
  if (major > ownMajor || (major === ownMajor && minor > ownMinor)) {
    throw issue(['api'], `Update HackDesk. This plugin needs API ${api}, and HackDesk has ${API_VERSION}.`);
  }
}

/**
 * Validates a parsed `plugin.json`. Throws an error naming the first field that is wrong, so the
 * Plugins page and `hackdesk plugin check` can say what to fix.
 */
export function parsePluginManifest(value: unknown, { builtIn }: { builtIn: boolean }): PluginManifest {
  const given = z.object({ api: z.string() }).safeParse(value);
  if (given.success) checkApi(given.data.api);
  const result = manifestSchema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    throw issue(first?.path.map(String) ?? [], first?.message ?? 'Invalid plugin.json');
  }

  const manifest = result.data;
  if (manifest.id.startsWith('hackdesk.') && !builtIn) {
    throw issue(['id'], 'hackdesk. is reserved for built-in plugins.');
  }
  // How HackDesk tells a built-in plugin's command from its own actions.
  if (builtIn && !manifest.id.startsWith('hackdesk.')) {
    throw issue(['id'], 'A built-in plugin is named hackdesk.<name>.');
  }

  if (manifest.contributes.editors.length > 0 && !builtIn) {
    throw issue(['contributes', 'editors'], 'Only built-in plugins can have an editor for now.');
  }

  if (manifest.contributes.popups.length > 0 && !builtIn) {
    throw issue(['contributes', 'popups'], 'Only built-in plugins can have a popup for now.');
  }

  const settingsSlot = manifest.contributes.slots.findIndex(({ slot }) => slot === 'settings');
  if (settingsSlot >= 0 && !builtIn) {
    throw issue(['contributes', 'slots', settingsSlot, 'slot'], 'Only built-in plugins can draw their own settings for now.');
  }

  const isGlobal = manifest.contributes.keybindings.findIndex((binding) => binding.global);
  if (isGlobal >= 0 && !manifest.contributes.popups.some(({ id }) => id === manifest.contributes.keybindings[isGlobal].command)) {
    throw issue(['contributes', 'keybindings', isGlobal, 'global'], 'Only the command of a popup can have a global shortcut for now.');
  }

  const forPopup = manifest.contributes.commands.findIndex(({ when }) => when === 'popup');
  if (forPopup >= 0 && manifest.contributes.popups.length === 0) {
    throw issue(['contributes', 'commands', forPopup, 'when'], 'This plugin has no popup.');
  }

  const forEditor = manifest.contributes.commands.findIndex(({ when }) => when === 'editor');
  if (forEditor >= 0 && !builtIn) {
    throw issue(['contributes', 'commands', forEditor, 'when'], 'Only built-in plugins can have a command for the editor for now.');
  }

  const privateCommand = manifest.contributes.commands.findIndex((command) => command.private);
  if (privateCommand >= 0 && !builtIn) {
    throw issue(['contributes', 'commands', privateCommand, 'private'], 'Only built-in plugins can have a private command for now.');
  }

  const ids = new Set<string>();
  for (const kind of ['commands', 'slots', 'views', 'editors', 'popups'] as const) {
    manifest.contributes[kind].forEach((entry, index) => {
      if (!('id' in entry)) return;
      const { id } = entry;
      const name = id.startsWith(`${manifest.id}.`) ? id.slice(manifest.id.length + 1) : null;
      if (name === null || !CONTRIBUTION_NAME.test(name)) {
        throw issue(['contributes', kind, index, 'id'], `Name it ${manifest.id}.<name>, in lowercase kebab-case.`);
      }
      if (ids.has(id)) throw issue(['contributes', kind, index, 'id'], `${id} is declared twice.`);
      ids.add(id);
    });
  }

  manifest.contributes.providers.forEach(({ scheme }, index) => {
    if (builtIn || isPluginScheme(scheme)) return;
    throw issue(['contributes', 'providers', index, 'scheme'], 'Use 2 to 20 lowercase letters, and not a name that means something else, like https.');
  });

  const checkOnce = (kind: 'fences' | 'providers', field: string, names: string[]) => names.forEach((name, index) => {
    if (names.indexOf(name) < index) throw issue(['contributes', kind, index, field], `${name} is declared twice.`);
  });
  checkOnce('fences', 'language', manifest.contributes.fences.map(({ language }) => language));
  checkOnce('providers', 'scheme', manifest.contributes.providers.map(({ scheme }) => scheme));

  for (const [name, setting] of Object.entries(manifest.contributes.settings)) {
    const path = ['contributes', 'settings', name];
    if (!SETTING_NAME.test(name)) throw issue(path, 'Name it in camelCase, like showSeconds.');
    if (setting.type === 'select') {
      const values = setting.options.map(({ value: option }) => option);
      const twice = values.find((option, index) => values.indexOf(option) < index);
      if (twice !== undefined) throw issue([...path, 'options'], `${twice} is declared twice.`);
    }
    if (setting.type === 'secret') {
      if (!manifest.permissions.includes('secrets')) throw issue(['permissions'], `add "secrets", which the setting ${name} needs.`);
      continue;
    }
    if (!isSettingValue(setting, setting.default)) throw issue([...path, 'default'], 'It must be a value the setting can have.');
  }

  manifest.contributes.commands.forEach(({ args }, index) => {
    const path = ['contributes', 'commands', index, 'args'];
    const names = Object.keys(args?.properties ?? {});
    const wrong = names.find((name) => !SETTING_NAME.test(name));
    if (wrong !== undefined) throw issue([...path, 'properties', wrong], 'Name it in camelCase, like dueDate.');
    const missing = args?.required.find((name) => !names.includes(name));
    if (missing !== undefined) throw issue([...path, 'required'], `${missing} is not in properties.`);
  });

  const checkCommand = (commandId: string, path: (string | number)[]) => {
    if (manifest.contributes.popups.some(({ id }) => id === commandId)) return null;
    const command = manifest.contributes.commands.find(({ id }) => id === commandId);
    if (!command) throw issue([...path, 'command'], `${commandId} is not one of this plugin's commands.`);
    if (command.args?.required.length) throw issue([...path, 'command'], `${commandId} has a required argument, which nothing gives it here.`);
    return command;
  };
  manifest.contributes.keybindings.forEach(({ command }, index) => checkCommand(command, ['contributes', 'keybindings', index]));
  const inTray = new Set<string>();
  manifest.contributes.slots.forEach((entry, index) => {
    if (!('command' in entry) || !entry.command) return;
    const command = checkCommand(entry.command, ['contributes', 'slots', index]);
    if (entry.slot !== 'menu.tray') return;
    if (command?.when) {
      throw issue(['contributes', 'slots', index, 'command'], `${command.id} needs an open ${command.when === 'popup' ? 'popup' : 'note'}, which the tray doesn't have.`);
    }
    if (inTray.has(entry.command)) throw issue(['contributes', 'slots', index, 'command'], `${entry.command} is in the tray twice.`);
    inTray.add(entry.command);
  });

  return manifest;
}
