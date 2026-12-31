import type { createPlugins } from './plugins';

/** What the app gives plugins, doing nothing. */
export const pluginServices: Parameters<typeof createPlugins>[0] = {
  documents: { active: () => null, open: async (uri) => ({ uri, title: '', text: '' }), onDidChange: () => () => undefined },
  folders: { list: () => [], active: () => null, onDidChange: () => () => undefined, show: async () => undefined },
  notes: {
    list: () => [], recent: () => [], onDidChange: () => () => undefined,
    backlinks: async () => [], search: async () => [], show: async () => undefined,
  },
  ui: { notify: () => undefined, pick: async () => null },
  data: { get: () => undefined, set: async () => undefined, onDidChange: () => () => undefined },
  runAppCommand: async (commandId) => { throw new Error(`Unknown command: ${commandId}`); },
  showEditor: async () => undefined,
  proposed: { commands: { list: () => [] }, drafts: { create: async () => undefined }, files: { save: async () => null } },
};
