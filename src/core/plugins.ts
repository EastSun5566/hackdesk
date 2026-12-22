import { createCommandRegistry } from './commands';
import type { PluginApi } from './plugin-api';
import { parsePluginManifest } from './plugin-manifest';

/** What the app gives plugins besides commands. */
type PluginServices = Omit<PluginApi, 'commands'>;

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
export function loadPlugins({ manifests, entries }: PluginSources, { builtIn, services }: {
  builtIn: boolean;
  services: PluginServices;
}) {
  const failures: PluginFailure[] = [];
  const entryByPlugin = new Map(Object.entries(entries).map(([path, load]) => [folderOf(path), load]));

  const commands = createCommandRegistry((pluginId) => activate(pluginId).catch((error: unknown) => {
    commands.removePlugin(pluginId);
    failures.push({ plugin: pluginId, error: `Could not start: ${message(error)}` });
    throw error;
  }));

  async function activate(pluginId: string) {
    const load = entryByPlugin.get(pluginId);
    if (!load) throw new Error('it has commands but no ui.ts.');
    const module = await load() as Partial<PluginModule>;
    if (typeof module.default !== 'function') throw new Error('ui.ts must export a default function.');
    module.default({
      ...services,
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
