import { createPluginDataCopy } from '@/core/plugin-data-copy';
import { createPlugins, type PluginSource } from '@/core/plugins';
import type { HackDeskPopupAPI, PopupState } from '@/lib/electron-api';

const manifests = import.meta.glob<PluginSource['manifest']>('/plugins/*/plugin.json', { eager: true, import: 'default' });
const code = import.meta.glob('/plugins/*/ui.{ts,tsx}');

const NONE: readonly never[] = [];
const doNothing = () => {};
const listenToNothing = () => doNothing;
async function needWorkspace(): Promise<never> {
  throw new Error('A popup has no workspace.');
}

/** The plugin and those it needs, each once. */
function listNeeded(pluginId: string, needed = new Set<string>()) {
  if (needed.has(pluginId)) return needed;
  needed.add(pluginId);
  const manifest = manifests[`/plugins/${pluginId}/plugin.json`] as { requires?: string[] } | undefined;
  for (const id of manifest?.requires ?? []) listNeeded(id, needed);
  return needed;
}

/** Starts what draws a popup. Its window has only the popup's plugin and those it needs, so that it opens fast. */
export function openPopup(popupId: string, api: HackDeskPopupAPI) {
  const sources = [...listNeeded(popupId.slice(0, popupId.lastIndexOf('.')))].map((id): PluginSource => ({
    folder: id,
    manifest: manifests[`/plugins/${id}/plugin.json`],
    builtIn: true,
    load: code[`/plugins/${id}/ui.ts`] ?? code[`/plugins/${id}/ui.tsx`],
  }));
  const data = createPluginDataCopy(api.setPluginData);
  const plugins = createPlugins({
    documents: { active: () => null, open: needWorkspace, onDidChange: listenToNothing },
    folders: { list: () => NONE, active: () => null, show: needWorkspace, onDidChange: listenToNothing },
    notes: { list: () => NONE, recent: () => NONE, backlinks: needWorkspace, search: needWorkspace, show: needWorkspace, onDidChange: listenToNothing },
    ui: { notify: doNothing, pick: needWorkspace },
    data: data.store,
    runAppCommand: needWorkspace,
    showEditor: needWorkspace,
    proposed: {
      commands: { list: () => [] },
      drafts: {
        create: async ({ text }) => {
          const result = await api.createDraft(text);
          if (!result.accepted) throw new Error(result.error);
        },
      },
      files: { save: needWorkspace },
    },
  });
  plugins.add(sources);
  const popup = plugins.popups().find(({ id }) => id === popupId);
  if (!popup) throw new Error(plugins.failures()[0]?.error ?? `Unknown popup: ${popupId}`);

  let state: PopupState = { open: true, shortcuts: {} };
  const listeners = new Set<() => void>();
  const setState = (next: PopupState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  api.onStateChange(setState);
  api.onPluginDataChange(data.receive);
  const prepare = async () => {
    await Promise.all([
      api.getState().then(setState),
      // Plugins read what they keep without waiting, so it has to be here before they start.
      api.readPluginData(sources.map(({ folder }) => folder)).then(data.load),
      ...sources.map(({ load }) => load?.()),
    ]);
    return popup.load();
  };

  return {
    title: popup.title,
    /** What to draw. */
    component: prepare(),
    getState: () => state,
    onStateChange: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    runCommand: (commandId: string) => {
      plugins.runCommand(commandId).catch((error: unknown) => console.error(`${commandId} failed.`, error));
    },
  };
}
