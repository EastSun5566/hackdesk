/** What a plugin's `plugin.json` declares and its code draws. */
type DeclaredComponent = { id: string };

/**
 * What plugins draw in one kind of place: their slot entries, views or fences (RFC 0001). Like
 * commands, all of them are known from the start, and a plugin's code runs only when one of them is
 * first shown.
 */
export function createComponentRegistry<Entry extends DeclaredComponent, Component>(start: (pluginId: string) => Promise<void>) {
  const entries = new Map<string, Entry & { pluginId: string }>();
  const components = new Map<string, Component>();

  return {
    addPlugin(pluginId: string, declared: Entry[]) {
      for (const entry of declared) entries.set(entry.id, { ...entry, pluginId });
    },

    removePlugin(pluginId: string) {
      for (const entry of [...entries.values()]) {
        if (entry.pluginId !== pluginId) continue;
        entries.delete(entry.id);
        components.delete(entry.id);
      }
    },

    /** A plugin draws only what its own `plugin.json` declares. */
    register(pluginId: string, id: string, component: Component) {
      if (entries.get(id)?.pluginId !== pluginId) {
        throw new Error(`${id} is not declared in ${pluginId}'s plugin.json.`);
      }
      components.set(id, component);
    },

    list() {
      return [...entries.values()];
    },

    get(id: string) {
      return entries.get(id) ?? null;
    },

    /** The component to show, once its plugin has started. */
    async load(id: string) {
      const entry = entries.get(id);
      if (!entry) throw new Error(`No plugin declares ${id}.`);
      if (!components.has(id)) await start(entry.pluginId);
      const component = components.get(id);
      if (!component) throw new Error(`${entry.pluginId} did not provide ${id}.`);
      return component;
    },
  };
}
