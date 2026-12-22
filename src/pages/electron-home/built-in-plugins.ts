import { toast } from '@/components/ui/toast';
import type { PluginApi } from '@/core/plugin-api';
import { loadPlugins } from '@/core/plugins';
import { getDesktopAPI } from '@/lib/desktop-api';
import { sanitizeFileName } from '@/lib/electron-note-portability';

/** Reads the notes of the workspace on screen, which `usePluginDocuments` knows. */
let documents: PluginApi['documents'] | null = null;

/** Lets plugins read notes through `source` until the returned function is called. */
export function providePluginDocuments(source: PluginApi['documents']) {
  documents = source;
  return () => {
    if (documents === source) documents = null;
  };
}

/** The plugins in this repository's `plugins/` folder, bundled with the app. */
export const builtInPlugins = loadPlugins({
  manifests: import.meta.glob('/plugins/*/plugin.json', { eager: true, import: 'default' }),
  entries: import.meta.glob('/plugins/*/ui.{ts,tsx}'),
}, {
  builtIn: true,
  services: {
    documents: {
      active: () => documents?.active() ?? null,
      open: async (uri) => {
        if (!documents) throw new Error('No workspace is open.');
        return documents.open(uri);
      },
    },
    ui: {
      notify: (message, options) => {
        toast.success(message, options);
      },
    },
    proposed: {
      files: {
        save: async ({ name, text, filters }) => {
          const api = getDesktopAPI();
          if (!api) throw new Error('Files can only be saved in the desktop app.');
          const extension = filters[0]?.extensions[0];
          const fileName = sanitizeFileName(name);
          return api.app.saveTextFile({
            defaultFileName: extension ? `${fileName}.${extension}` : fileName,
            content: text,
            filters,
          });
        },
      },
    },
  },
});

for (const failure of builtInPlugins.failures) {
  console.error(`Built-in plugin ${failure.plugin} failed to load: ${failure.error}`);
}

/**
 * Plugin commands that one of HackDesk's own actions runs. The action keeps its place in the menus,
 * its shortcut and its leader key until those can hold commands, and the palette lists it as the action.
 */
export const COMMANDS_RUN_BY_ACTIONS: ReadonlySet<string> = new Set(['hackdesk.export.markdown']);
