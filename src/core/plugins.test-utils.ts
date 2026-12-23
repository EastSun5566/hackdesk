import type { createPlugins } from './plugins';

/** What the app gives plugins, doing nothing. */
export const pluginServices: Parameters<typeof createPlugins>[0] = {
  documents: { active: () => null, open: async (uri) => ({ uri, title: '', text: '' }) },
  ui: { notify: () => undefined, pick: async () => null },
  data: { get: () => undefined, set: async () => undefined, onDidChange: () => () => undefined },
  runAppCommand: async (commandId) => { throw new Error(`Unknown command: ${commandId}`); },
  proposed: { commands: { list: () => [] }, files: { save: async () => null }, notes: { backlinks: async () => [] } },
};
