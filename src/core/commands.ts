import type { PluginManifest } from './plugin-manifest';

/**
 * Commands that plugins declare in `plugin.json` (RFC 0001, Commands). The registry knows every
 * declared command from the start; a plugin's code runs only when one of its commands first runs,
 * and then supplies the handlers. Removing a plugin removes everything it registered.
 */

export type CommandHandler = (args?: unknown) => unknown;

export type PluginCommand = {
  id: string;
  title: string;
  pluginId: string;
  pluginTitle: string;
};

export type PluginKeybinding = { command: string; key: string };

/** Loads a plugin's code, which calls `handle` for its commands. */
type Activate = (pluginId: string) => Promise<void>;

export function createCommandRegistry(activate: Activate) {
  const plugins = new Map<string, PluginManifest>();
  const commands = new Map<string, PluginCommand>();
  const handlers = new Map<string, CommandHandler>();
  /** Plugins whose code has started, so it starts once. A plugin added again starts again. */
  const activations = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  let snapshot: readonly PluginCommand[] = [];

  function changed() {
    snapshot = [...commands.values()];
    listeners.forEach((listener) => listener());
  }

  return {
    addPlugin(manifest: PluginManifest) {
      // Command ids start with their plugin's id, so a plugin loaded once can't take another's command.
      if (plugins.has(manifest.id)) throw new Error(`${manifest.id} is already loaded.`);

      plugins.set(manifest.id, manifest);
      for (const command of manifest.contributes.commands) {
        commands.set(command.id, { id: command.id, title: command.title, pluginId: manifest.id, pluginTitle: manifest.title });
      }
      changed();
    },

    removePlugin(pluginId: string) {
      if (!plugins.delete(pluginId)) return;
      activations.delete(pluginId);
      for (const command of [...commands.values()]) {
        if (command.pluginId !== pluginId) continue;
        commands.delete(command.id);
        handlers.delete(command.id);
      }
      changed();
    },

    /** A plugin handles only commands its own `plugin.json` declares. */
    handle(pluginId: string, commandId: string, handler: CommandHandler) {
      if (commands.get(commandId)?.pluginId !== pluginId) {
        throw new Error(`${commandId} is not declared in ${pluginId}'s plugin.json.`);
      }
      handlers.set(commandId, handler);
      return () => {
        if (handlers.get(commandId) === handler) handlers.delete(commandId);
      };
    },

    has(commandId: string) {
      return commands.has(commandId);
    },

    async run(commandId: string, args?: unknown) {
      const command = commands.get(commandId);
      if (!command) throw new Error(`Unknown command: ${commandId}`);
      if (!handlers.has(commandId)) {
        const activation = activations.get(command.pluginId) ?? activate(command.pluginId);
        activations.set(command.pluginId, activation);
        await activation;
      }
      const handler = handlers.get(commandId);
      if (!handler) throw new Error(`${command.pluginId} did not handle ${commandId}.`);
      return handler(args);
    },

    /** The same array until a plugin is added or removed, for `useSyncExternalStore`. */
    list() {
      return snapshot;
    },

    keybindings(): PluginKeybinding[] {
      return [...plugins.values()].flatMap((manifest) => manifest.contributes.keybindings);
    },

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type CommandRegistry = ReturnType<typeof createCommandRegistry>;
