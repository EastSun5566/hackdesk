import { lazy, useSyncExternalStore } from 'react';

import { toast } from '@/components/ui/toast';
import { canBeOff } from '@/core/built-in-manifests';
import type { EditorHost } from '@/core/editor-host';
import type { PluginApi, SlotComponent, ViewComponent } from '@/core/plugin-api';
import type { ProposedApi } from '@/core/plugin-api-proposed';
import { createPlugins, type PluginFence, type PluginSettingsEntry, type PluginSlot, type PluginSource, type PluginViewEntry } from '@/core/plugins';
import { getDesktopAPI } from '@/lib/desktop-api';
import { getElectronActions, setPluginsWithActions } from '@/lib/electron-actions';
import { sanitizeFileName } from '@/lib/electron-note-portability';

import { pluginData } from './plugin-data';
import { reportPluginError } from './plugin-log';
import { runInBackground } from './run-in-background';

/** Something the workspace on screen provides, until the function `provide` returns is called. */
function fromWorkspace<T>() {
  let current: T | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    /** For what fails without a workspace. */
    need: () => {
      if (!current) throw new Error('No workspace is open.');
      return current;
    },
    /** Tells plugins that what it gives has changed. */
    tell: () => {
      for (const listener of [...listeners]) listener();
    },
    onDidChange: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    provide: (source: T) => {
      current = source;
      return () => {
        if (current === source) current = null;
      };
    },
  };
}

const documents = fromWorkspace<Omit<PluginApi['documents'], 'onDidChange'>>();
const folders = fromWorkspace<Omit<PluginApi['folders'], 'onDidChange'>>();
const notes = fromWorkspace<Omit<PluginApi['notes'], 'onDidChange'>>();
const workbench = fromWorkspace<{
  /** Opens a new note with this text. */
  createDraft: (text: string) => Promise<void>;
  pick: PluginApi['ui']['pick'];
  listCommands: ProposedApi['commands']['list'];
  /** Runs one of HackDesk's own commands. Throws when there is none with this id. */
  runCommand: (commandId: string, args?: unknown) => void;
  showEditor: () => Promise<void>;
}>();
export const providePluginDocuments = documents.provide;
export const tellPluginsDocumentChanged = documents.tell;
export const providePluginFolders = folders.provide;
export const tellPluginsFoldersChanged = folders.tell;
export const providePluginNotes = notes.provide;
export const tellPluginsNotesChanged = notes.tell;
export const providePluginWorkbench = workbench.provide;

/** The same each time, as a component that shows a list needs. */
const NONE: readonly never[] = [];

/** Shows a message in this window, or with the system's notifications when no window of HackDesk is in front. */
async function notify(message: string, description?: string) {
  const shown = !document.hasFocus()
    && await getDesktopAPI()?.app.notify?.({ title: message, body: description }).catch(() => false);
  if (!shown) toast.success(message, { description });
}

/** This window's plugins. */
export const plugins = createPlugins({
  documents: {
    active: () => documents.get()?.active() ?? null,
    open: async (uri) => documents.need().open(uri),
    onDidChange: documents.onDidChange,
  },
  folders: {
    list: () => folders.get()?.list() ?? NONE,
    active: () => folders.get()?.active() ?? null,
    show: async (folderId) => folders.need().show(folderId),
    onDidChange: folders.onDidChange,
  },
  notes: {
    list: () => notes.get()?.list() ?? NONE,
    recent: () => notes.get()?.recent() ?? NONE,
    backlinks: async (uri) => notes.need().backlinks(uri),
    search: async (query) => notes.need().search(query),
    show: async (uri, options) => notes.need().show(uri, options),
    onDidChange: notes.onDidChange,
  },
  ui: {
    notify: (message, options) => { void notify(message, options?.description); },
    pick: async (options) => workbench.need().pick(options),
  },
  data: pluginData,
  onError: ({ folder, build }, error, whileStarting) => reportPluginError(folder, error, whileStarting ? build : undefined),
  runAppCommand: async (commandId, args) => workbench.need().runCommand(commandId, args),
  showEditor: async () => workbench.need().showEditor(),
  proposed: {
    commands: {
      list: () => workbench.get()?.listCommands() ?? [],
    },
    drafts: {
      create: async ({ text }) => workbench.need().createDraft(text),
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
  },
});

const code = import.meta.glob('/plugins/*/ui.{ts,tsx}');
/** The plugins in this repository's `plugins/` folder, bundled with the app. */
const builtIns: PluginSource[] = Object.entries(import.meta.glob('/plugins/*/plugin.json', { eager: true, import: 'default' })).map(([path, manifest]) => {
  const root = path.slice(0, -'/plugin.json'.length);
  return { folder: root.slice('/plugins/'.length), manifest, builtIn: true, runInBackground, load: code[`${root}/ui.ts`] ?? code[`${root}/ui.tsx`] };
});
plugins.add(builtIns);

/** Runs the plugins that come with HackDesk, except these, which the user turned off. */
export function setBuiltInsOff(off: readonly string[]) {
  const running = new Set(plugins.manifests().map(({ id }) => id));
  for (const source of builtIns) {
    if (!canBeOff(source.folder)) continue;
    if (off.includes(source.folder)) plugins.remove(source.folder);
    else if (!running.has(source.folder)) plugins.add([source]);
  }
}

for (const failure of plugins.failures()) {
  console.error(`Built-in plugin ${failure.plugin} failed to load: ${failure.error}`);
}

let sourcesVersion = 0;
const listenToSources = (listener: () => void) => {
  const stops = [documents, folders, notes].map(({ onDidChange }) => onDidChange(() => {
    sourcesVersion += 1;
    listener();
  }));
  return () => stops.forEach((stop) => stop());
};
const listenToNothing = () => () => {};

/** While `active`, draws the component again when the notes, folders or open note plugins see change. */
export function usePluginSources(active: boolean) {
  useSyncExternalStore(active ? listenToSources : listenToNothing, () => sourcesVersion);
}

/** Runs a plugin's command and shows the error when it fails. */
export function runPluginCommand(commandId: string, args?: unknown) {
  plugins.runCommand(commandId, args).catch((error: unknown) => {
    toast.error(error instanceof Error ? error.message : `Could not run ${commandId}.`);
  });
}

/** Makes something for each entry, and the same thing again for an entry whose plugin did not change. */
function forEachEntry<Entry extends { key: string }, Made>(make: (entry: Entry) => Made) {
  let made = new Map<string, Made>();
  return (entries: Entry[]) => {
    made = new Map(entries.map((entry) => [entry.key, made.get(entry.key) ?? make(entry)]));
    return [...made.values()];
  };
}

type Fences = EditorHost['fences'];
type SlotEntry<Slot extends PluginSlot['slot']> = Extract<PluginSlot, { slot: Slot }>;
export type StatusItem = SlotEntry<'statusLine'> & { Component: SlotComponent };
export type DocumentViewEntry = PluginViewEntry & { Component: ViewComponent };

const drawSlot = <Entry extends PluginSlot>(slot: Entry) => ({
  ...slot,
  Component: lazy(async () => ({ default: await slot.load() })) as SlotComponent,
});
const listSections = forEachEntry(drawSlot<SlotEntry<'details'>>);
const listStatusItems = forEachEntry(drawSlot<SlotEntry<'statusLine'>>);
const listSettings = forEachEntry((entry: PluginSettingsEntry) => ({
  ...entry,
  Component: lazy(async () => ({ default: (await entry.load()).component })),
  reset: async () => (await entry.load()).reset(),
}));
const listViews = forEachEntry((view: PluginViewEntry): DocumentViewEntry => ({
  ...view,
  Component: lazy(async () => ({ default: await view.load() })),
}));
const listFences = forEachEntry(({ id, pluginId, title, load }: PluginFence): [string, NonNullable<ReturnType<Fences['get']>>] => [id, {
  title,
  render: async (fence, element) => {
    try {
      const render = await load();
      await render(fence, element);
    } catch (error) {
      reportPluginError(pluginId, error);
      throw error;
    }
  },
}]);

/** What plugins add to the window. A plugin's code loads when something it adds is first shown. */
function listContributions() {
  setPluginsWithActions(plugins.manifests());
  const slots = plugins.slots();
  return {
    /** HackDesk's own commands and the plugins'. */
    actions: getElectronActions(),
    /** The sections of Note Details. */
    detailsSections: listSections(slots.filter((entry) => entry.slot === 'details')),
    /** The items in the status line. */
    statusItems: listStatusItems(slots.filter((entry) => entry.slot === 'statusLine')),
    /** What plugins draw on HackDesk's pages in Settings. */
    settings: listSettings(plugins.settings()),
    /** The views for notes, besides the editor. */
    documentViews: listViews(plugins.views()),
    /** The code fences that are shown as something else, by language. */
    fences: new Map(listFences(plugins.fences())) as Fences,
    /** Why plugins are off or could not start, by plugin. */
    failures: new Map(plugins.failures().map(({ plugin, error }) => [plugin, error])),
  };
}

let contributions = listContributions();
plugins.onDidChange(() => { contributions = listContributions(); });

/** What plugins add to the window now; draws the component again when plugins come or go. */
export function usePluginContributions() {
  return useSyncExternalStore(plugins.onDidChange, () => contributions);
}

/** The editor notes open in. Its plugin's code loads with the first note. */
export const NoteEditorComponent = lazy(async () => {
  const [editor] = plugins.editors();
  if (!editor) throw new Error('No plugin has an editor.');
  return { default: await editor.load() };
});
