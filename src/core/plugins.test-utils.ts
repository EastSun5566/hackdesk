import type { PluginApi } from './plugin-api';

/** What the app gives plugins, doing nothing. */
export const pluginServices: Omit<PluginApi, 'commands' | 'slots' | 'views'> = {
  documents: { active: () => null, open: async (uri) => ({ uri, title: '', text: '' }) },
  ui: { notify: () => undefined },
  proposed: { files: { save: async () => null }, notes: { backlinks: async () => [] } },
};
