import type { PluginManifest, PluginPermission } from '@/core/plugin-manifest';

/**
 * The packages HackDesk gives a user plugin, so that it shares HackDesk's React and editor and does not
 * bring its own. Any other package is bundled from the plugin's own `node_modules`.
 */
export const PROVIDED_PACKAGES = [
  '@hackdesk/plugin',
  'react',
  'react/jsx-runtime',
  'react-dom',
  '@codemirror/autocomplete',
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/highlight',
] as const;
export type ProvidedPackage = (typeof PROVIDED_PACKAGES)[number];

/** Where a window puts those packages for the plugins it runs: `globalThis[PROVIDED_PACKAGES_KEY][name]`. */
export const PROVIDED_PACKAGES_KEY = '__hackdeskPackages';

/** Where a window has what makes a plugin's console, by the plugin's id. */
export const PLUGIN_CONSOLES_KEY = '__hackdeskConsole';

/**
 * A place in the code of a plugin's build, as a stack has it: the plugin's id, the build, the file, the line and
 * the column. A window loads the file from HackDesk's address, the background from the disk.
 */
export const PLUGIN_POSITION = /[a-z]+:\/\/\S*?\/plugin(?:s|-builds)\/([a-z0-9-]+\.[a-z0-9-]+)\/([0-9a-f-]{36})\/(ui\.js|main\.mjs):(\d+):(\d+)/;

export const MAX_PLUGIN_LOG_TEXT = 2_000;

/** `settings`: what the user chose. `storage`: what the plugin stored. */
export type PluginDataKind = 'settings' | 'storage';
export type PluginData = Record<PluginDataKind, Record<string, unknown>>;
/** A value to keep, or to forget when it is undefined. */
export type PluginDataUpdate = { id: string; kind: PluginDataKind; key: string; value: unknown };
/** The value there is after an update, and what went wrong with it. */
export type PluginDataUpdateResult = { value: unknown; error?: string };
/** An update, or only an id: that plugin was removed, and all it kept. */
export type PluginDataChange = PluginDataUpdate | { id: string };

/** A secret to keep, or to forget when it is null. */
export type PluginSecretUpdate = { id: string; name: string; value: string | null };

/** A line in a plugin's log. */
export type PluginLogEntry = {
  id: string;
  level: 'log' | 'warn' | 'error';
  text: string;
  /** The build that could not start because of this error. */
  failedBuild?: string;
};

/** A plugin's code as HackDesk last built it, which is what runs until the user reloads the plugin. */
export type RunningPlugin = {
  /** Its id, which is also its folder's name. */
  id: string;
  /** Another one each time it is built. */
  build: string;
  manifest: PluginManifest;
  /** Where its `ui.tsx` is, when it has one. */
  codeUrl: string | null;
  styleUrl: string | null;
  /** The packages of HackDesk its code uses. */
  packages: ProvidedPackage[];
  /** Whether it has a `main.ts`, which runs outside the windows. */
  hasMain: boolean;
};

/** Why the user's plugins don't run: HackDesk crashed as it started, or was started with `--safe-mode`. */
export type SafeMode = 'crashed' | 'asked';

export type RunningPlugins = {
  plugins: RunningPlugin[];
  /** The plugins that come with HackDesk and that the user turned off. */
  off: string[];
  safeMode: SafeMode | null;
};

/** A plugin in the user's folder, as the Plugins page lists it. */
export type UserPlugin = {
  /** Its folder's name, which is its id unless its `plugin.json` is wrong. */
  id: string;
  title: string;
  description: string;
  /** The version that runs, or would when turned on. Null when `plugin.json` can't be read. */
  version: string | null;
  /** The folder as people write it: `~/.hackdesk/plugins/acme.daily-note`. */
  path: string;
  on: boolean;
  /** What the user allowed it. Null until it is first turned on. */
  allowed: PluginPermission[] | null;
  /** What its files say it uses, and their version. They count once the plugin is built from them. */
  files: { version: string; permissions: PluginPermission[] } | null;
  /** Whether there is an earlier version to go back to. */
  canGoBack: boolean;
  /** Whether its files are no longer what the version that runs was built from. */
  changed: boolean;
  /** What is wrong with its files. A version built earlier keeps running. */
  error: string | null;
  /** Why its `main.ts` doesn't run any more. */
  problem: string | null;
};

export type UserPlugins = {
  plugins: UserPlugin[];
  /** The plugins that come with HackDesk and that the user turned off. */
  off: string[];
  safeMode: SafeMode | null;
};

/** What a coding agent waits for: whether a plugin may run, or may use more than before. */
export type PluginQuestion = {
  /** Another one when what the plugin says it uses has changed, so an answer can't be about something else. */
  key: string;
  about: 'turn-on' | 'reload';
  plugin: UserPlugin;
};

/** What the files on disk use that the user has not allowed yet. */
export function newPermissions({ allowed, files }: Pick<UserPlugin, 'allowed' | 'files'>) {
  return (files?.permissions ?? []).filter((permission) => !allowed?.includes(permission));
}

/** Whether HackDesk has to ask before it builds a plugin from its files and runs it. */
export function mustAsk(plugin: Pick<UserPlugin, 'allowed' | 'files'>) {
  return plugin.files !== null && (plugin.allowed === null || newPermissions(plugin).length > 0);
}
