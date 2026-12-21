import { createCommandRegistry, type CommandHandler } from './commands';
import { parsePluginManifest } from './plugin-manifest';

/** What a plugin's `ui.ts` receives. It grows with the API in RFC 0001; this is the part that exists. */
export type PluginApi = {
  commands: {
    /** Handles a command this plugin's `plugin.json` declares. Returns a function that stops handling it. */
    handle: (commandId: string, handler: CommandHandler) => () => void;
    /** Runs any command, the plugin's own or another plugin's. */
    run: (commandId: string, args?: unknown) => Promise<unknown>;
  };
};

type PluginModule = { default: (hd: PluginApi) => void };

export type PluginFailure = { plugin: string; error: string };

type PluginSources = {
  /** `plugin.json` files by path, `<root>/<plugin id>/plugin.json`. */
  manifests: Record<string, unknown>;
  /** Each plugin's code by path, `<root>/<plugin id>/ui.ts`; loaded on first use. */
  entries: Record<string, () => Promise<unknown>>;
};

function folderOf(path: string) {
  return path.split('/').at(-2) ?? path;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Loads plugins from their files. A plugin that fails to load or activate is turned off for this
 * run and listed in `failures`; the others keep working (RFC 0001, Loading and reloading).
 */
export function loadPlugins({ manifests, entries }: PluginSources, { builtIn }: { builtIn: boolean }) {
  const failures: PluginFailure[] = [];
  const entryByPlugin = new Map(Object.entries(entries).map(([path, load]) => [folderOf(path), load]));
  const activations = new Map<string, Promise<void>>();

  const commands = createCommandRegistry((pluginId) => {
    let activation = activations.get(pluginId);
    if (!activation) {
      activation = activate(pluginId).catch((error: unknown) => {
        commands.removePlugin(pluginId);
        failures.push({ plugin: pluginId, error: `Could not start: ${message(error)}` });
        throw error;
      });
      activations.set(pluginId, activation);
    }
    return activation;
  });

  async function activate(pluginId: string) {
    const load = entryByPlugin.get(pluginId);
    if (!load) throw new Error('it has commands but no ui.ts.');
    const module = await load() as Partial<PluginModule>;
    if (typeof module.default !== 'function') throw new Error('ui.ts must export a default function.');
    module.default({
      commands: {
        handle: (commandId, handler) => commands.handle(pluginId, commandId, handler),
        run: (commandId, args) => commands.run(commandId, args),
      },
    });
  }

  for (const [path, value] of Object.entries(manifests)) {
    const folder = folderOf(path);
    try {
      const manifest = parsePluginManifest(value, { builtIn });
      if (manifest.id !== folder) throw new Error(`id: ${manifest.id} must match its folder, ${folder}.`);
      commands.addPlugin(manifest);
    } catch (error) {
      failures.push({ plugin: folder, error: message(error) });
    }
  }

  return { commands, failures };
}

/** The plugins in this repository's `plugins/` folder, bundled with the app. */
export const builtInPlugins = loadPlugins({
  manifests: import.meta.glob('/plugins/*/plugin.json', { eager: true, import: 'default' }),
  entries: import.meta.glob('/plugins/*/ui.{ts,tsx}'),
}, { builtIn: true });

for (const failure of builtInPlugins.failures) {
  console.error(`Built-in plugin ${failure.plugin} failed to load: ${failure.error}`);
}
