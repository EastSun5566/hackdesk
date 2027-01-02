import type { ComponentType } from 'react';

import type { PluginDataKind } from '@/lib/user-plugins';

import { followRun, toCommandRun } from './command-run';
import type { EditorComponent } from './editor-host';
import type { CommandHandler, CommandRunOptions, FenceRenderer, PluginApi, PluginUser, SlotComponent, ViewComponent } from './plugin-api';
import type { BuiltInPluginApi, PopupProps, ProposedApi, SettingsPageEntry } from './plugin-api-proposed';
import { isOwnCommand, parsePluginManifest, type PluginManifest } from './plugin-manifest';
import { readDeclaredSetting } from './plugin-settings';

/** Keeps the values of plugins' settings and what they store, by the plugin's id. */
export type PluginDataStore = {
  get: (pluginId: string, kind: PluginDataKind, key: string) => unknown;
  set: (pluginId: string, kind: PluginDataKind, key: string, value: unknown) => Promise<void>;
  onDidChange: (pluginId: string, kind: PluginDataKind, listener: () => void) => () => void;
};

/** What the app gives plugins besides what they register. */
type PluginServices = Omit<PluginApi, 'commands' | 'fences' | 'onStop' | 'plugins' | 'settings' | 'slots' | 'storage' | 'views'> & {
  data: PluginDataStore;
  proposed: Omit<ProposedApi, 'editors' | 'popups' | 'settings'>;
  /** Runs a command no plugin handles: one of HackDesk's own. Throws when there is none with this id. */
  runAppCommand: (commandId: string, args?: unknown) => Promise<unknown>;
  /** Puts the focus in the editor of the active note, in place of a view that shows it. Fails when there is none. */
  showEditor: () => Promise<void>;
  /** A plugin could not start, run a command or clean up. */
  onError?: (source: PluginSource, error: unknown, whileStarting: boolean) => void;
};

export type PluginSource = {
  /** The folder it is in, which has the plugin's id as its name. */
  folder: string;
  /** Its `plugin.json`. */
  manifest: unknown;
  builtIn: boolean;
  /** Which build of one of the user's plugins it is. */
  build?: string;
  /** Loads its code, on first use. */
  load?: () => Promise<unknown>;
  /** Runs a command in its `main.ts`, when it has one. */
  runInBackground?: (commandId: string, args: unknown, options?: CommandRunOptions) => Promise<unknown>;
};

export type PluginFailure = { plugin: string; error: string };

/** What a plugin draws in one place, such as a view, as its `plugin.json` declares it. */
type Drawn<Entry, Component> = Entry & {
  pluginId: string;
  /** Another one once the plugin has been reloaded, so what is on screen starts again. */
  key: string;
  /** Starts the plugin's code if needed, and gives what to draw. */
  load: () => Promise<Component>;
};

type Contributes = PluginManifest['contributes'];
/** What a window draws. The main process has the tray's menu. */
export type PluginSlot = Drawn<Exclude<Contributes['slots'][number], { slot: 'menu.tray' | 'settings' }>, SlotComponent>;
export type PluginSettingsEntry = Drawn<Extract<Contributes['slots'][number], { slot: 'settings' }>, SettingsPageEntry>;
export type PluginViewEntry = Drawn<Contributes['views'][number], ViewComponent>;
/** Its `id` is the language, as a note writes it. */
export type PluginFence = Drawn<{ id: string; title: string }, FenceRenderer>;
type PluginEditorEntry = Drawn<Contributes['editors'][number], EditorComponent>;
type PluginPopupEntry = Drawn<Contributes['popups'][number], ComponentType<PopupProps>>;

/**
 * A plugin from when it is added until it is removed or replaced. All it registers is in here, so all of
 * it goes with it, and code of an old version that is still running can't touch the new one.
 */
type Run = {
  source: PluginSource;
  manifest: PluginManifest;
  /** What it requires, in the order of its `plugin.json`. */
  needs: Run[];
  started: Promise<void> | null;
  error: string | null;
  stopped: boolean;
  onStop: (() => void)[];
  handlers: Map<string, CommandHandler>;
  /** By the id of the slot entry, view, editor or popup, or the fence's language. */
  components: Map<string, unknown>;
  /** What it offers the plugins that require it. */
  offer?: (user: PluginUser) => unknown;
  slots: PluginSlot[];
  settings: PluginSettingsEntry[];
  views: PluginViewEntry[];
  fences: PluginFence[];
  editors: PluginEditorEntry[];
  popups: PluginPopupEntry[];
};

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The plugins of a window (RFC 0001). What they declare in `plugin.json` is known from the start; a
 * plugin's code runs when something it declares is first used. Plugins can come, go and be replaced at
 * any time, and one that fails leaves the others alone.
 */
export function createPlugins({ runAppCommand, showEditor, proposed, data, onError, ...services }: PluginServices) {
  /** Every plugin by folder, in order, with what is wrong with its `plugin.json`. */
  const added = new Map<string, { source: PluginSource; manifest: PluginManifest | null; error: string | null }>();
  /** The ones that can run, by id, in the same order. */
  let runs = new Map<string, Run>();
  const listeners = new Set<() => void>();
  let runCount = 0;

  function parse(source: PluginSource) {
    try {
      const manifest = parsePluginManifest(source.manifest, { builtIn: source.builtIn });
      if (manifest.id !== source.folder) throw new Error(`id: ${manifest.id} must match its folder, ${source.folder}.`);
      return { source, manifest, error: null };
    } catch (error) {
      return { source, manifest: null, error: message(error) };
    }
  }

  /** Throws when a plugin it needs is not there, or needs it in turn. */
  function checkRequired({ id, requires }: PluginManifest, others: ReadonlyMap<string, { manifest: PluginManifest }>, path: string[] = []) {
    if (path.includes(id)) throw new Error(`requires: ${[...path, id].join(' needs ')}.`);
    for (const needed of requires) {
      const other = others.get(needed);
      if (!other) throw new Error(`requires: ${needed}, which ${id} needs, is not available.`);
      checkRequired(other.manifest, others, [...path, id]);
    }
  }

  /** The plugins that can run. The others get an error that says why not. */
  function findUsable() {
    const usable = new Map<string, { source: PluginSource; manifest: PluginManifest }>();
    for (const plugin of added.values()) {
      if (!plugin.manifest) continue;
      plugin.error = null;
      usable.set(plugin.manifest.id, { source: plugin.source, manifest: plugin.manifest });
    }
    // One that is turned off here may be what another needs, so look again until nothing changes.
    for (let found = true; found;) {
      found = false;
      const fenceOwners = new Map<string, string>();
      for (const [id, { manifest }] of [...usable]) {
        try {
          checkRequired(manifest, usable);
          for (const { language } of manifest.contributes.fences) {
            const owner = fenceOwners.get(language);
            if (owner) throw new Error(`fences: ${owner} already shows ${language}.`);
          }
          for (const { language } of manifest.contributes.fences) fenceOwners.set(language, id);
        } catch (error) {
          usable.delete(id);
          added.get(id)!.error = message(error);
          found = true;
        }
      }
    }
    return usable;
  }

  function createRun(source: PluginSource, manifest: PluginManifest, needs: Run[]): Run {
    const { id: pluginId, contributes } = manifest;
    const run: Run = {
      source, manifest, needs, started: null, error: null, stopped: false, onStop: [],
      handlers: new Map(), components: new Map(), slots: [], settings: [], views: [], fences: [], editors: [], popups: [],
    };
    runCount += 1;
    const drawn = <Entry extends { id: string }, Component>(entry: Entry): Drawn<Entry, Component> => ({
      ...entry,
      pluginId,
      key: `${entry.id} ${runCount}`,
      load: async () => {
        await start(run);
        checkRunning(run);
        if (!run.components.has(entry.id)) throw new Error(`${pluginId} did not provide ${entry.id}.`);
        return run.components.get(entry.id) as Component;
      },
    });
    run.slots = contributes.slots.flatMap((entry) => (entry.slot === 'menu.tray' || entry.slot === 'settings' ? [] : [drawn(entry)]));
    run.settings = contributes.slots.flatMap((entry) => (entry.slot === 'settings' ? [drawn(entry)] : []));
    run.views = contributes.views.map((entry) => drawn(entry));
    run.fences = contributes.fences.map(({ language, title }) => drawn({ id: language, title }));
    run.editors = contributes.editors.map((entry) => drawn(entry));
    run.popups = contributes.popups.map((entry) => drawn(entry));
    return run;
  }

  /** Brings what runs in line with what was added. A plugin whose own files and needs are the same keeps running. */
  function update() {
    const usable = findUsable();
    const next = new Map<string, Run>();
    const runOf = (id: string): Run => {
      const made = next.get(id);
      if (made) return made;
      const { source, manifest } = usable.get(id)!;
      const needs = manifest.requires.map(runOf);
      const current = runs.get(id);
      const run = current?.source === source && current.needs.every((needed, index) => needed === needs[index])
        ? current
        : createRun(source, manifest, needs);
      next.set(id, run);
      return run;
    };
    const before = runs;
    runs = new Map([...usable.keys()].map((id) => [id, runOf(id)]));

    for (const run of before.values()) {
      if (runs.get(run.manifest.id) !== run) stop(run, before);
    }
    tellListeners();
    for (const run of runs.values()) {
      if (run.started || !run.manifest.activation.includes('startup')) continue;
      start(run).catch(() => {
        console.error(`Plugin ${run.manifest.id} could not start: ${run.error}`);
      });
    }
  }

  function tellListeners() {
    for (const listener of listeners) listener();
  }

  /** Those that need a plugin stop before it, while what it offers them still works. */
  function stop(run: Run, others: ReadonlyMap<string, Run>) {
    if (run.stopped) return;
    for (const other of others.values()) {
      if (other.needs.includes(run)) stop(other, others);
    }
    run.stopped = true;
    cleanUp(run);
  }

  function cleanUp(run: Run) {
    for (const callback of run.onStop.splice(0).reverse()) {
      try {
        callback();
      } catch (error) {
        console.error(`Plugin ${run.manifest.id} could not clean up.`, error);
        onError?.(run.source, error, false);
      }
    }
  }

  function onStopOf(run: Run): PluginUser['onStop'] {
    return (callback) => {
      // Something it waited for came after it was turned off, or after it failed.
      if (run.stopped || run.error !== null) callback();
      else run.onStop.push(callback);
    };
  }

  /** Runs a plugin's code, once. When that fails, everything it declares fails with the same error. */
  function start(run: Run) {
    run.started ??= activate(run).catch((error: unknown) => {
      run.error = message(error);
      if (!run.stopped) onError?.(run.source, error, true);
      cleanUp(run);
      if (!run.stopped) tellListeners();
      throw error;
    });
    return run.started;
  }

  /** Throws when a plugin went while something waited for it. */
  function checkRunning(run: Run) {
    if (run.stopped) throw new Error(`${run.manifest.id} was turned off or reloaded.`);
  }

  async function activate(run: Run) {
    // Without waiting when there is nothing to wait for: a plugin that starts with the app loads at once.
    if (run.needs.length > 0) await Promise.all(run.needs.map(start));
    if (!run.source.load) {
      if (run.source.runInBackground) return;
      throw new Error('it has no ui.ts.');
    }
    const module = await run.source.load() as { default?: unknown };
    checkRunning(run);
    if (typeof module.default !== 'function') throw new Error('ui.ts must export a default function.');
    const offer: unknown = module.default(createApi(run));
    if (typeof offer === 'function') run.offer = offer as Run['offer'];
  }

  function createApi(run: Run): BuiltInPluginApi {
    const { id: pluginId, requires } = run.manifest;
    /** A plugin draws only what its own `plugin.json` declares. */
    const registerIn = (declared: { id: string }[]) => (id: string, component: unknown) => {
      if (!declared.some((entry) => entry.id === id)) throw new Error(`${id} is not declared in ${pluginId}'s plugin.json.`);
      run.components.set(id, component);
    };
    /** Gives `watch` the plugin's listener, until the plugin stops. */
    const listenTo = (watch: (listener: () => void) => () => void) => (listener: () => void) => {
      const stopWatching = watch(() => {
        try {
          listener();
        } catch (error) {
          onError?.(run.source, error, false);
        }
      });
      const stop = () => {
        stopWatching();
        // A component watches and stops often.
        if (run.onStop.includes(stop)) run.onStop.splice(run.onStop.indexOf(stop), 1);
      };
      onStopOf(run)(stop);
      return stop;
    };
    const watchData = (kind: PluginDataKind) => listenTo((listener) => data.onDidChange(pluginId, kind, listener));
    return {
      ...services,
      documents: { ...services.documents, onDidChange: listenTo(services.documents.onDidChange) },
      folders: { ...services.folders, onDidChange: listenTo(services.folders.onDidChange) },
      notes: { ...services.notes, onDidChange: listenTo(services.notes.onDidChange) },
      get proposed() {
        if (!run.source.builtIn) throw new Error('hd.proposed may still change, so only built-in plugins can use it.');
        return {
          ...proposed,
          editors: { register: registerIn(run.editors) },
          popups: { register: registerIn(run.popups) },
          settings: { register: registerIn(run.settings) },
        };
      },
      commands: {
        handle: (commandId, handler) => {
          if (!run.manifest.contributes.commands.some(({ id }) => id === commandId)) {
            throw new Error(`${commandId} is not declared in ${pluginId}'s plugin.json.`);
          }
          run.handlers.set(commandId, handler);
          return () => {
            if (run.handlers.get(commandId) === handler) run.handlers.delete(commandId);
          };
        },
        run: (commandId, args, options) => followRun(async (followed) => {
          const owner = ownerOf(commandId);
          if (owner !== run && owner?.manifest.contributes.commands.some((command) => isOwnCommand(command) && command.id === commandId)) {
            throw new Error(`Only ${owner.manifest.id} itself can run ${commandId}.`);
          }
          return runAnyCommand(commandId, args, followed);
        }, options),
      },
      fences: { register: registerIn(run.fences) },
      onStop: onStopOf(run),
      plugins: {
        get: <Exports>(id: string) => {
          const needed = run.needs[requires.indexOf(id)];
          if (!needed) throw new Error(`${id} is not in requires in ${pluginId}'s plugin.json.`);
          if (!needed.offer) throw new Error(`${id} offers nothing to other plugins.`);
          return needed.offer({ onStop: onStopOf(run) }) as Exports;
        },
      },
      settings: {
        get: <Value,>(name: string) => readDeclaredSetting(run.manifest, name, data.get(pluginId, 'settings', name)) as Value,
        onDidChange: watchData('settings'),
      },
      slots: { register: registerIn(run.slots) },
      storage: {
        get: <Value,>(key: string) => data.get(pluginId, 'storage', key) as Value | undefined,
        set: (key, value) => data.set(pluginId, 'storage', key, value),
        onDidChange: watchData('storage'),
      },
      views: { register: registerIn(run.views) },
    };
  }

  function ownerOf(commandId: string) {
    return [...runs.values()].find(({ manifest }) => manifest.contributes.commands.some(({ id }) => id === commandId));
  }

  /** Runs a plugin's command, or one of HackDesk's own. */
  function runAnyCommand(commandId: string, args?: unknown, options?: CommandRunOptions) {
    return ownerOf(commandId) ? runCommand(commandId, args, options) : runAppCommand(commandId, args);
  }

  async function runCommand(commandId: string, args?: unknown, options?: CommandRunOptions) {
    const run = ownerOf(commandId);
    if (!run) throw new Error(`Unknown command: ${commandId}`);
    await start(run);
    if (run.manifest.contributes.commands.some(({ id, when }) => id === commandId && when === 'editor')) await showEditor();
    checkRunning(run);
    options?.signal?.throwIfAborted();
    const handler = run.handlers.get(commandId);
    // The errors of a user's plugin are in its log already.
    if (!handler && run.source.runInBackground) return run.source.runInBackground(commandId, args, options);
    try {
      if (!handler) throw new Error(`${run.manifest.id} did not handle ${commandId}.`);
      return await handler(args, toCommandRun(options));
    } catch (error) {
      // One that was cancelled did what it was told.
      if (!options?.signal?.aborted) onError?.(run.source, error, false);
      throw error;
    }
  }

  return {
    /**
     * Adds plugins, or replaces those in the same folders: a replaced plugin, and each that needs it,
     * starts again. Those that need each other can come in any order when they come together.
     */
    add(sources: PluginSource[]) {
      for (const source of sources) added.set(source.folder, parse(source));
      update();
    },
    /** Removes a plugin with everything it registered. Those that need it are turned off. */
    remove(folder: string) {
      if (added.delete(folder)) update();
    },
    /** Runs a plugin's code now, instead of when something it declares is first used. Fails when that does. */
    async start(id: string) {
      const run = runs.get(id);
      if (run) await start(run);
    },
    /** Calls `listener` after plugins came or went, or after one could not start. */
    onDidChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** What is wrong with each plugin that is turned off or could not start. */
    failures: (): PluginFailure[] => [...added].flatMap(([plugin, { manifest, error }]) => {
      const startError = manifest && runs.get(manifest.id)?.error;
      if (error !== null) return [{ plugin, error }];
      return startError ? [{ plugin, error: `Could not start: ${startError}` }] : [];
    }),
    manifests: () => [...runs.values()].map(({ manifest }) => manifest),
    runCommand,
    runAnyCommand,
    slots: () => [...runs.values()].flatMap((run) => run.slots),
    settings: () => [...runs.values()].flatMap((run) => run.settings),
    views: () => [...runs.values()].flatMap((run) => run.views),
    fences: () => [...runs.values()].flatMap((run) => run.fences),
    editors: () => [...runs.values()].flatMap((run) => run.editors),
    popups: () => [...runs.values()].flatMap((run) => run.popups),
  };
}
