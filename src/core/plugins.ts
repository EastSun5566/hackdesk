import { createCommandRegistry } from './commands';
import { createComponentRegistry } from './components';
import type { FenceRenderer, PluginApi, SlotComponent, ViewComponent } from './plugin-api';
import { parsePluginManifest, type PluginManifest, type PluginSlotEntry, type PluginView } from './plugin-manifest';

/** What the app gives plugins besides what they register. */
type PluginServices = Omit<PluginApi, 'commands' | 'markdown' | 'slots' | 'views'> & {
  /** Runs a command no plugin handles: one of HackDesk's own. Throws when there is none with this id. */
  runAppCommand: PluginApi['commands']['run'];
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
export function loadPlugins({ manifests, entries }: PluginSources, { builtIn, services: { runAppCommand, ...services } }: {
  builtIn: boolean;
  services: PluginServices;
}) {
  const failures: PluginFailure[] = [];
  const entryByPlugin = new Map(Object.entries(entries).map(([path, load]) => [folderOf(path), load]));

  /** Plugins whose code has started, so it starts once. A plugin added again starts again. */
  const started = new Map<string, Promise<void>>();
  const commands = createCommandRegistry(start);
  const slots = createComponentRegistry<PluginSlotEntry, SlotComponent>(start);
  const views = createComponentRegistry<PluginView, ViewComponent>(start);
  /** By language, as a note writes it. */
  const fences = createComponentRegistry<{ id: string; title: string }, FenceRenderer>(start);

  function add(manifest: PluginManifest) {
    for (const { language } of manifest.contributes.fences) {
      const owner = fences.get(language)?.pluginId ?? manifest.id;
      if (owner !== manifest.id) throw new Error(`fences: ${owner} already shows ${language}.`);
    }
    commands.addPlugin(manifest);
    slots.addPlugin(manifest.id, manifest.contributes.slots);
    views.addPlugin(manifest.id, manifest.contributes.views);
    fences.addPlugin(manifest.id, manifest.contributes.fences.map(({ language, title }) => ({ id: language, title })));
  }

  /** Removes everything a plugin registered. */
  function remove(pluginId: string) {
    started.delete(pluginId);
    commands.removePlugin(pluginId);
    slots.removePlugin(pluginId);
    views.removePlugin(pluginId);
    fences.removePlugin(pluginId);
  }

  function start(pluginId: string) {
    const running = started.get(pluginId) ?? activate(pluginId).catch((error: unknown) => {
      remove(pluginId);
      failures.push({ plugin: pluginId, error: `Could not start: ${message(error)}` });
      throw error;
    });
    started.set(pluginId, running);
    return running;
  }

  async function activate(pluginId: string) {
    const load = entryByPlugin.get(pluginId);
    if (!load) throw new Error('it has no ui.ts.');
    const module = await load() as Partial<PluginModule>;
    if (typeof module.default !== 'function') throw new Error('ui.ts must export a default function.');
    module.default({
      ...services,
      commands: {
        handle: (commandId, handler) => commands.handle(pluginId, commandId, handler),
        run: (commandId, args) => (commands.has(commandId) ? commands.run : runAppCommand)(commandId, args),
      },
      markdown: {
        fences: {
          register: (language, render) => fences.register(pluginId, language, render),
        },
      },
      slots: {
        render: (entryId, component) => slots.register(pluginId, entryId, component),
      },
      views: {
        register: (viewId, component) => views.register(pluginId, viewId, component),
      },
    });
  }

  for (const [path, value] of Object.entries(manifests)) {
    const folder = folderOf(path);
    try {
      const manifest = parsePluginManifest(value, { builtIn });
      if (manifest.id !== folder) throw new Error(`id: ${manifest.id} must match its folder, ${folder}.`);
      add(manifest);
      if (manifest.activation.includes('startup')) {
        start(manifest.id).catch((error: unknown) => {
          console.error(`Plugin ${manifest.id} could not start: ${message(error)}`);
        });
      }
    } catch (error) {
      failures.push({ plugin: folder, error: message(error) });
    }
  }

  return { commands, slots, views, fences, failures, add, remove };
}
