import { lazy } from 'react';

import { toast } from '@/components/ui/toast';
import type { Fence, PluginApi, ViewComponent } from '@/core/plugin-api';
import type { PluginView } from '@/core/plugin-manifest';
import { loadPlugins } from '@/core/plugins';
import { getDesktopAPI } from '@/lib/desktop-api';
import { sanitizeFileName } from '@/lib/electron-note-portability';

/** Something the workspace on screen provides, until the function `provide` returns is called. */
function fromWorkspace<T>() {
  let current: T | null = null;
  return {
    get: () => current,
    provide: (source: T) => {
      current = source;
      return () => {
        if (current === source) current = null;
      };
    },
  };
}

const documents = fromWorkspace<PluginApi['documents']>();
const notes = fromWorkspace<PluginApi['proposed']['notes']>();
const workbench = fromWorkspace<{
  pick: PluginApi['ui']['pick'];
  listCommands: PluginApi['proposed']['commands']['list'];
  /** Runs one of HackDesk's own commands. Throws when there is none with this id. */
  runCommand: (commandId: string, args?: unknown) => void;
}>();
export const providePluginDocuments = documents.provide;
export const providePluginNotes = notes.provide;
export const providePluginWorkbench = workbench.provide;

/** The plugins in this repository's `plugins/` folder, bundled with the app. */
const builtInPlugins = loadPlugins({
  manifests: import.meta.glob('/plugins/*/plugin.json', { eager: true, import: 'default' }),
  entries: import.meta.glob('/plugins/*/ui.{ts,tsx}'),
}, {
  builtIn: true,
  services: {
    documents: {
      active: () => documents.get()?.active() ?? null,
      open: async (uri) => {
        const source = documents.get();
        if (!source) throw new Error('No workspace is open.');
        return source.open(uri);
      },
    },
    ui: {
      notify: (message, options) => {
        toast.success(message, options);
      },
      pick: async (options) => {
        const source = workbench.get();
        if (!source) throw new Error('No workspace is open.');
        return source.pick(options);
      },
    },
    runAppCommand: async (commandId, args) => {
      const source = workbench.get();
      if (!source) throw new Error('No workspace is open.');
      source.runCommand(commandId, args);
    },
    proposed: {
      commands: {
        list: () => workbench.get()?.listCommands() ?? [],
      },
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
      notes: {
        backlinks: async (uri) => {
          const source = notes.get();
          if (!source) throw new Error('No workspace is open.');
          return source.backlinks(uri);
        },
      },
    },
  },
});

for (const failure of builtInPlugins.failures) {
  console.error(`Built-in plugin ${failure.plugin} failed to load: ${failure.error}`);
}

/** Runs a plugin's command and shows the error when it fails. */
export function runPluginCommand(commandId: string, args?: unknown) {
  builtInPlugins.commands.run(commandId, args).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : `Could not run ${commandId}.`);
  });
}

/** The sections plugins add to Note Details. A plugin's code loads when its section is first shown. */
export const detailsSections = builtInPlugins.slots.list().map(({ id, title }) => ({
  id,
  title,
  Component: lazy(async () => ({ default: await builtInPlugins.slots.load(id) })),
}));

export type DocumentViewEntry = Pick<PluginView, 'id' | 'title' | 'icon' | 'noteType'> & { Component: ViewComponent };

/** The views plugins have for notes, besides the editor. A plugin's code loads when its view is first shown. */
export const documentViews: DocumentViewEntry[] = builtInPlugins.views.list().map(({ id, title, icon, noteType }) => ({
  id,
  title,
  icon,
  noteType,
  Component: lazy(async () => ({ default: await builtInPlugins.views.load(id) })),
}));

/** The code fences plugins show as something else. A plugin's code loads with the first one on screen. */
export const markdownFences = {
  title: (language: string) => builtInPlugins.fences.get(language)?.title ?? null,
  render: async (language: string, fence: Fence, element: HTMLElement) => {
    const render = await builtInPlugins.fences.load(language);
    await render(fence, element);
  },
};

/** The editor notes open in. Its plugin's code loads with the first note. */
export const NoteEditorComponent = lazy(async () => {
  const [editor] = builtInPlugins.editors.list();
  if (!editor) throw new Error('No plugin has an editor.');
  return { default: await builtInPlugins.editors.load(editor.id) };
});
