import type { SlotComponent } from './plugin-api';
import type { PluginManifest, PluginSlotEntry } from './plugin-manifest';

/**
 * Slot entries that plugins declare in `plugin.json` (RFC 0001, Slots). Like commands, every entry is
 * known from the start, and a plugin's code runs only when one of its entries is first shown.
 */
export function createSlotRegistry(start: (pluginId: string) => Promise<void>) {
  const entries = new Map<string, PluginSlotEntry & { pluginId: string }>();
  const components = new Map<string, SlotComponent>();

  return {
    addPlugin(manifest: PluginManifest) {
      for (const entry of manifest.contributes.slots) entries.set(entry.id, { ...entry, pluginId: manifest.id });
    },

    removePlugin(pluginId: string) {
      for (const entry of [...entries.values()]) {
        if (entry.pluginId !== pluginId) continue;
        entries.delete(entry.id);
        components.delete(entry.id);
      }
    },

    /** A plugin renders only entries its own `plugin.json` declares. */
    render(pluginId: string, entryId: string, component: SlotComponent) {
      if (entries.get(entryId)?.pluginId !== pluginId) {
        throw new Error(`${entryId} is not declared in ${pluginId}'s plugin.json.`);
      }
      components.set(entryId, component);
    },

    list(slot: PluginSlotEntry['slot']) {
      return [...entries.values()].filter((entry) => entry.slot === slot);
    },

    /** What an entry shows, once its plugin has started. */
    async load(entryId: string) {
      const entry = entries.get(entryId);
      if (!entry) throw new Error(`Unknown slot entry: ${entryId}`);
      if (!components.has(entryId)) await start(entry.pluginId);
      const component = components.get(entryId);
      if (!component) throw new Error(`${entry.pluginId} did not render ${entryId}.`);
      return component;
    },
  };
}
