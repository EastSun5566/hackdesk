import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import { canBeOff } from '../../../../src/core/built-in-manifests';
import type { PluginManifest, PluginPermission } from '../../../../src/core/plugin-manifest';
import type { PluginDataChange, PluginLogEntry, PluginSecretUpdate, RunningPlugin, RunningPlugins, SafeMode, UserPlugin, UserPlugins } from '../../../../src/lib/user-plugins';
import { renameOver } from '../../../../src/lib/rename-over';
import { buildPlugin, hasChanged, readPluginManifest, type BuiltPlugin } from './build-plugin';
import { createPluginData, type OldPluginData } from './plugin-data';
import { createPluginSecrets } from './plugin-secrets';
import type { PluginHost } from './plugin-host';
import { createPluginLogs } from './plugin-logs';
import { getPluginFileUrl } from './plugin-url';

const stateSchema = z.record(z.string(), z.object({
  on: z.boolean(),
  /** What the user allowed it when they turned it on, or when a later version asked for more. */
  allowed: z.array(z.string()),
  /** The folder of its build. */
  build: z.string(),
  /** The builds that ran before it, the last one first. */
  earlier: z.array(z.string()).default([]),
}));
type State = z.infer<typeof stateSchema>;

/** What HackDesk keeps with a build, in `build.json`. */
type Build = Omit<BuiltPlugin, 'code' | 'mainCode' | 'styles'> & {
  hasStyles: boolean;
  /** Neither is there in a build from before `main.ts`, which has a `ui.tsx`. */
  hasUi?: boolean;
  hasMain?: boolean;
};

/** A plugin's built `main.ts`. */
const MAIN_FILE = 'main.mjs';
/** How many builds HackDesk keeps to go back to. */
const MAX_EARLIER = 5;
/** Larger files in a plugin's folder are not its source. */
const MAX_SOURCE_BYTES = 1024 * 1024;

type UserPluginsOptions = {
  /** `~/.hackdesk`. */
  root: string;
  /** Whether HackDesk was started with `--safe-mode`. */
  askedForSafeMode: boolean;
  esbuildPath?: string;
  trashItem: (path: string) => Promise<void>;
  /** Calls the windows when what they should run has changed. */
  onDidChange: (running: RunningPlugins) => void;
  /** Calls the windows when a plugin's settings or what it stored changed. */
  onDidChangeData: (change: PluginDataChange) => void;
  /** What a plugin had before it kept its data itself, by its id. */
  oldData?: OldPluginData;
  /** What runs the plugins' `main.ts`. */
  background?: Pick<PluginHost, 'run' | 'getProblem'>;
  log: (message: string, error?: unknown) => void;
  home?: string;
};

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The plugins in `~/.hackdesk/plugins`. A plugin runs only once the user turns it on. HackDesk builds it
 * then, and that build is what runs until the user reloads the plugin, whatever happens to its files.
 *
 * - `plugins/<id>/`: the plugin's files, which belong to the user.
 * - `plugins.json`: which plugins are on, and what the user allowed them. Also which that come with HackDesk are off.
 * - `plugin-builds/<id>/<build>/`: what runs, and a few that ran before. `source/` has the plugin's files as they were.
 * - `plugin-data/<id>.json`: its settings and what it stored.
 * - `plugin-secrets/<id>.json`: the passwords and keys the user gave it, encrypted.
 * - `plugins-starting`: is there while plugins start, so also after HackDesk crashed doing that.
 */
export function createUserPlugins({ root, askedForSafeMode, esbuildPath, trashItem, onDidChange, onDidChangeData, oldData, background, log, home = homedir() }: UserPluginsOptions) {
  const pluginsFolder = join(root, 'plugins');
  const buildsFolder = join(root, 'plugin-builds');
  const statePath = join(root, 'plugins.json');
  const startingPath = join(root, 'plugins-starting');

  const exists = (id: string) => id.startsWith('hackdesk.') || existsSync(join(pluginsFolder, id));
  const data = createPluginData({ folder: join(root, 'plugin-data'), exists, trashItem, old: oldData, onDidChange: onDidChangeData, log });
  const secrets = createPluginSecrets({ folder: join(root, 'plugin-secrets'), exists, trashItem, log });
  let safeMode: SafeMode | null = askedForSafeMode ? 'asked' : null;
  /** `failed`: a window crashed or hung as the plugins started, and has not come back. */
  let start: 'before' | 'starting' | 'failed' | 'done' = 'before';
  /** Why a plugin's files could not be built when the user last tried, by folder. */
  const buildErrors = new Map<string, string>();
  /** The builds that could not start. Nobody wants to go back to one. */
  const failedBuilds = new Set<string>();
  const logs = createPluginLogs({ getCodePath: (id, build, file) => join(buildsFolder, id, build, file) });
  let queue: Promise<unknown> = Promise.resolve();

  /** One change at a time: each reads the state, changes it and writes it back. */
  function enqueue<T>(work: () => Promise<T>) {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  }

  async function readState(): Promise<State> {
    try {
      return stateSchema.parse(JSON.parse(await readFile(statePath, 'utf8')));
    } catch (error) {
      // Every plugin is off then, and HackDesk asks again before it runs one.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('plugins.json could not be read', error);
      return {};
    }
  }

  async function writeState(state: State) {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const temporaryPath = `${statePath}.tmp-${randomUUID()}`;
    await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await renameOver(temporaryPath, statePath);
  }

  async function listFolders() {
    const names = await readdir(pluginsFolder).catch(() => []);
    const folders = await Promise.all(names.sort().map(async (name) => (
      !name.startsWith('.') && name !== 'node_modules' && await stat(join(pluginsFolder, name)).then((entry) => entry.isDirectory(), () => false)
        ? [name]
        : []
    )));
    return folders.flat();
  }

  /** The state, after forgetting plugins whose folder is gone: when one comes back, HackDesk asks again. */
  async function readCurrentState(folders: string[]) {
    const state = await readState();
    const gone = Object.keys(state).filter((id) => !folders.includes(id) && !canBeOff(id));
    if (gone.length === 0) return state;
    for (const id of gone) {
      delete state[id];
      await rm(join(buildsFolder, id), { recursive: true, force: true });
    }
    await writeState(state);
    return state;
  }

  async function readBuild(id: string, build: string): Promise<Build | null> {
    try {
      return JSON.parse(await readFile(join(buildsFolder, id, build, 'build.json'), 'utf8')) as Build;
    } catch (error) {
      log(`the build of plugin ${id} could not be read`, error);
      return null;
    }
  }

  async function writeBuild(id: string, { code, mainCode, styles, ...built }: BuiltPlugin) {
    // Another name each time, so that a window loads it again.
    const build = randomUUID();
    const folder = join(buildsFolder, id, build);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    if (code !== null) await writeFile(join(folder, 'ui.js'), code);
    if (mainCode !== null) await writeFile(join(folder, MAIN_FILE), mainCode);
    if (styles !== null) await writeFile(join(folder, 'ui.css'), styles);
    await writeFile(join(folder, 'build.json'), JSON.stringify({ ...built, hasStyles: styles !== null, hasUi: code !== null, hasMain: mainCode !== null } satisfies Build));
    return build;
  }

  /** Keeps the plugin's files with its build, for someone who wants them back. Not what it installed. */
  async function copySource(id: string, build: string) {
    const root = await realpath(join(pluginsFolder, id));
    await cp(root, join(buildsFolder, id, build, 'source'), {
      recursive: true,
      filter: async (path) => {
        if (path === root) return true;
        const name = basename(path);
        if (name.startsWith('.') || name === 'node_modules') return false;
        const entry = await lstat(path);
        return entry.isDirectory() || (entry.isFile() && entry.size <= MAX_SOURCE_BYTES);
      },
    });
  }

  async function removeOldBuilds(id: string, { build: current, earlier }: State[string]) {
    for (const build of await readdir(join(buildsFolder, id)).catch(() => [])) {
      if (build !== current && !earlier.includes(build)) await rm(join(buildsFolder, id, build), { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async function listTurnedOn(state: State) {
    const plugins = await Promise.all(Object.entries(state).map(async ([id, { on, build }]): Promise<RunningPlugin[]> => {
      const built = on ? await readBuild(id, build) : null;
      if (!built) return [];
      const { manifest } = built;
      return [{
        id,
        build,
        // A build from before there were providers has none.
        manifest: { ...manifest, contributes: { ...manifest.contributes, providers: manifest.contributes.providers ?? [] } },
        codeUrl: built.hasUi === false ? null : getPluginFileUrl(id, build, 'ui.js'),
        styleUrl: built.hasStyles ? getPluginFileUrl(id, build, 'ui.css') : null,
        packages: built.packages,
        hasMain: built.hasMain === true,
      }];
    }));
    return plugins.flat();
  }

  const listOff = (state: State) => Object.keys(state).filter((id) => canBeOff(id) && !state[id].on);

  async function getRunning(): Promise<RunningPlugins> {
    const state = await readCurrentState(await listFolders());
    return { plugins: safeMode ? [] : await listTurnedOn(state), off: listOff(state), safeMode };
  }

  /** Makes the windows and the background run these. */
  function runPlugins(running: RunningPlugins) {
    background?.run(running.plugins);
    onDidChange(running);
  }

  async function describe(id: string, saved: State[string] | undefined): Promise<UserPlugin> {
    const folder = join(pluginsFolder, id);
    const built = saved ? await readBuild(id, saved.build) : null;
    let manifest: PluginManifest | null = null;
    let error = buildErrors.get(id) ?? null;
    try {
      manifest = await readPluginManifest(folder, id);
    } catch (manifestError) {
      error = message(manifestError);
    }
    const shown = built?.manifest ?? manifest;
    return {
      id,
      title: shown?.title ?? id,
      description: shown?.description ?? '',
      version: shown?.version ?? null,
      path: folder.startsWith(home + sep) ? `~${folder.slice(home.length)}` : folder,
      // Without its build it can't run, so it is like a new one: turning it on asks, then builds it.
      on: built !== null && saved!.on,
      allowed: built && saved!.allowed as PluginPermission[],
      files: manifest && { version: manifest.version, permissions: manifest.permissions },
      canGoBack: built !== null && saved!.earlier.length > 0,
      changed: built !== null && await hasChanged(folder, built.inputs),
      error,
      problem: saved?.on ? background?.getProblem(id) ?? null : null,
    };
  }

  async function list(): Promise<UserPlugins> {
    const folders = await listFolders();
    const state = await readCurrentState(folders);
    return { plugins: await Promise.all(folders.map((id) => describe(id, state[id]))), off: listOff(state), safeMode };
  }

  /** Makes a change to one plugin, tells the windows, and gives the list as it is then. */
  function change(id: string, work: (state: State) => Promise<void>, { starts = false } = {}) {
    return enqueue(async () => {
      const folders = await listFolders();
      // The id comes from a window, and names a folder to read, build and move to the Trash.
      if (!folders.includes(id)) throw new Error(`There is no plugin in ${id} any more.`);
      const state = await readCurrentState(folders);
      await work(state);
      await writeState(state);
      const running = await getRunning();
      if (starts && running.plugins.length > 0) markStarting();
      runPlugins(running);
      const saved = state[id];
      if (saved) await removeOldBuilds(id, saved);
      return list();
    });
  }

  /** Turns a plugin that comes with HackDesk on or off. It has no files here, only its place in `plugins.json`. */
  function changeBuiltIn(id: string, on: boolean) {
    return enqueue(async () => {
      const state = await readCurrentState(await listFolders());
      if (on) delete state[id];
      else state[id] = { on: false, allowed: [], build: '', earlier: [] };
      await writeState(state);
      runPlugins(await getRunning());
      return list();
    });
  }

  /**
   * Builds a plugin from its files. `accepted` is what the user has just allowed it, after HackDesk showed
   * them what its files say it uses.
   */
  async function rebuild(id: string, state: State, on: boolean, accepted: PluginPermission[] | undefined) {
    const saved = state[id];
    let built: BuiltPlugin;
    try {
      built = await buildPlugin(join(pluginsFolder, id), id, { esbuildPath });
      const allowed = [...saved?.allowed ?? [], ...accepted ?? []];
      if (!saved && !accepted) throw new Error('Turn it on in Settings first.');
      if (built.manifest.permissions.some((permission) => !allowed.includes(permission))) {
        throw new Error('plugin.json says it uses more than you allowed. Try again to see what.');
      }
    } catch (error) {
      log(`plugin ${id} could not be built`, error);
      buildErrors.set(id, message(error));
      logs.add({ id, level: 'error', text: message(error) });
      return;
    }
    buildErrors.delete(id);
    const before = saved && await readBuild(id, saved.build);
    // Going back to one that never worked, or to the same files, would be no use.
    const isWorthKeeping = before && !failedBuilds.has(saved.build) && !isDeepStrictEqual(before.inputs, built.inputs);
    const build = await writeBuild(id, built);
    await copySource(id, build).catch((error: unknown) => log(`the files of plugin ${id} could not be copied`, error));
    state[id] = {
      on,
      allowed: built.manifest.permissions,
      build,
      earlier: [...isWorthKeeping ? [saved.build] : [], ...saved?.earlier ?? []].slice(0, MAX_EARLIER),
    };
    log(`built plugin ${id} ${built.manifest.version}`);
    logs.add({ id, level: 'log', text: `HackDesk built ${built.manifest.version}.` });
  }

  /** Runs the build from before the one that runs now. The plugin's files stay as they are. */
  async function goBack(id: string, state: State) {
    const saved = state[id];
    const earlier = [...saved?.earlier ?? []];
    let last: string | undefined;
    let built: Build | null = null;
    // Someone may have deleted a build.
    while (!built && (last = earlier.shift())) built = await readBuild(id, last);
    if (!built || !last) throw new Error('There is no earlier version to go back to.');
    const { manifest } = built;
    // Under another name, so that a window loads it again.
    const build = randomUUID();
    await cp(join(buildsFolder, id, last), join(buildsFolder, id, build), { recursive: true });
    // The user allowed it all this when it ran.
    state[id] = { on: saved.on, allowed: manifest.permissions, build, earlier };
    log(`went back to plugin ${id} ${manifest.version}`);
    logs.add({ id, level: 'log', text: `HackDesk went back to ${manifest.version}.` });
  }

  function markStarting() {
    start = 'starting';
    writeFileSync(startingPath, '');
  }

  function markStarted() {
    start = 'done';
    rmSync(startingPath, { force: true });
  }

  /** What a window that opens should run: nothing after a crash, until the user starts the plugins. */
  async function open() {
    if (start === 'failed') {
      safeMode ??= 'crashed';
    } else if (start === 'before') {
      if (existsSync(startingPath)) {
        log('HackDesk crashed while starting plugins last time; starting without them');
        safeMode ??= 'crashed';
      }
      const hasPlugins = (await listTurnedOn(await readCurrentState(await listFolders()))).length > 0;
      // Without plugins there is nothing to leave out, or to tell the user.
      if (!hasPlugins) safeMode = null;
      if (hasPlugins && !safeMode) markStarting();
      else markStarted();
    }
    return getRunning();
  }

  return {
    data,
    secrets: {
      ...secrets,
      async set(update: PluginSecretUpdate) {
        await secrets.set(update);
        // An earlier version of the plugin may have had it as plain text.
        const { id, name } = update;
        if (Object.hasOwn((await data.readAll())[id]?.settings ?? {}, name)) await data.set({ id, kind: 'settings', key: name, value: undefined });
      },
    },
    /** Where the plugins are, whether or not there are any. */
    folder: pluginsFolder,
    open: () => enqueue(open),
    /** Starts what runs without a window, as HackDesk starts, and gives what is on. Nothing after a crash, as for a window. */
    startBackground: () => enqueue(async () => {
      if (start === 'before' && existsSync(startingPath)) safeMode ??= 'crashed';
      const running = await getRunning();
      background?.run(running.plugins);
      return running;
    }),
    /** Tells the windows that the list has something new to say. */
    refresh: () => enqueue(async () => onDidChange(await getRunning())),
    /** Those that are on and may run now. */
    listRunning: () => enqueue(getRunning),
    list: () => enqueue(list),
    turnOn: (id: string, accepted?: PluginPermission[]) => (canBeOff(id) ? changeBuiltIn(id, true) : change(id, async (state) => {
      const saved = state[id];
      if (saved && await readBuild(id, saved.build)) saved.on = true;
      else await rebuild(id, state, true, accepted);
    }, { starts: true })),
    turnOff: (id: string) => (canBeOff(id) ? changeBuiltIn(id, false) : change(id, async (state) => {
      if (state[id]) state[id].on = false;
    })),
    /** Builds it again from its files. When that fails, the version that runs keeps running. */
    reload: (id: string, accepted?: PluginPermission[]) => change(id, (state) => rebuild(id, state, state[id]?.on ?? false, accepted), { starts: true }),
    /** Builds it from its files and turns it on, for a coding agent that has just written them. */
    apply: (id: string, accepted?: PluginPermission[]) => change(id, (state) => rebuild(id, state, true, accepted), { starts: true }),
    /** Runs the version from before the last change. */
    goBack: (id: string) => change(id, (state) => goBack(id, state), { starts: true }),
    /** Where the plugin's files are as they were when the version that runs was built. */
    getSourceFolder: async (id: string) => {
      const saved = (await readState())[id];
      const folder = saved && join(buildsFolder, id, saved.build, 'source');
      return folder && existsSync(folder) ? folder : null;
    },
    /** Moves its folder and its data to the Trash. */
    remove: (id: string) => change(id, async (state) => {
      await trashItem(join(pluginsFolder, id));
      await data.remove(id).catch((error: unknown) => log(`the data of plugin ${id} could not be moved to the Trash`, error));
      await secrets.remove(id).catch((error: unknown) => log(`the secrets of plugin ${id} could not be moved to the Trash`, error));
      delete state[id];
      buildErrors.delete(id);
      logs.remove(id);
      await rm(join(buildsFolder, id), { recursive: true, force: true });
    }),
    /** Adds a line a window has for a plugin's log. */
    log: (entry: PluginLogEntry) => {
      if (entry.failedBuild) failedBuilds.add(entry.failedBuild);
      logs.add(entry);
    },
    /** The last lines of a plugin's log, the newest at the end. */
    readLog: logs.read,
    /** Makes the folder if needed, so there is something to open. */
    ensureFolder: async () => {
      await mkdir(pluginsFolder, { recursive: true, mode: 0o700 });
      return pluginsFolder;
    },
    /** Ends safe mode. */
    startPlugins: () => enqueue(async () => {
      safeMode = null;
      markStarting();
      runPlugins(await getRunning());
      return list();
    }),
    /** A window has run for long enough to say that its plugins, if any, have started. */
    confirmStarted: () => {
      if (start === 'starting' || start === 'failed') markStarted();
    },
    /** A window crashed or hung. While plugins start they may be why, so it opens again without them. */
    windowFailed: () => {
      if (start !== 'starting') return;
      log('a window stopped while plugins were starting');
      start = 'failed';
    },
    /** HackDesk quits as it should, so the next start is a normal one, unless a window failed. */
    dispose: () => {
      data.dispose();
      if (start === 'starting') markStarted();
    },
    /** The plugin's built `main.ts`. */
    getMainPath: ({ id, build }: Pick<RunningPlugin, 'id' | 'build'>) => join(buildsFolder, id, build, MAIN_FILE),
    /** The file a plugin's address stands for. */
    getBuildFile: ({ id, build, file }: { id: string; build: string; file: string }) => join(buildsFolder, id, build, file),
  };
}

export type UserPluginsService = ReturnType<typeof createUserPlugins>;
