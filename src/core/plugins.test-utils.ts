import type { loadPlugins } from './plugins';

/** What the app gives plugins, doing nothing. */
export const pluginServices: Parameters<typeof loadPlugins>[1]['services'] = {
  documents: { active: () => null, open: async (uri) => ({ uri, title: '', text: '' }) },
  ui: { notify: () => undefined, pick: async () => null },
  runAppCommand: async (commandId) => { throw new Error(`Unknown command: ${commandId}`); },
  proposed: { commands: { list: () => [] }, files: { save: async () => null }, notes: { backlinks: async () => [] } },
};
