import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { z } from 'zod';

import type { PluginManifest, PluginPermission } from '../../../../src/core/plugin-manifest';
import type { PluginLogEntry, RunningPlugin, RunningPlugins, SafeMode, UserPlugin, UserPlugins } from '../../../../src/lib/user-plugins';
import { renameOver } from '../rename-over';
import { buildPlugin, hasChanged, readPluginManifest, type BuiltPlugin } from './build-plugin';
import { createPluginLogs } from './plugin-logs';
import { getPluginFileUrl } from './plugin-url';

const stateSchema = z.record(z.string(), z.object({
  on: z.boolean(),
  /** What the user allowed it when they turned it on, or when a later version asked for more. */
  allowed: z.array(z.string()),
  /** The folder of its build. */
  build: z.string(),
}));
type State = z.infer<typeof stateSchema>;

/** What HackDesk keeps with a build, in `build.json`. */
type Build = Omit<BuiltPlugin, 'code' | 'styles'> & { hasStyles: boolean };

type UserPluginsOptions = {
  /** `~/.hackdesk`. */
  root: string;
  /** Whether HackDesk was started with `--safe-mode`. */
  askedForSafeMode: boolean;
  esbuildPath?: string;
  trashItem: (path: string) => Promise<void>;
  /** Calls the windows when what they should run has changed. */
  onDidChange: (running: RunningPlugins) => void;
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
 * - `plugins.json`: which plugins are on, and what the user allowed them.
 * - `plugin-builds/<id>/<build>/`: what runs.
 * - `plugins-starting`: is there while plugins start, so also after HackDesk crashed doing that.
 */
export function createUserPlugins({ root, askedForSafeMode, esbuildPath, trashItem, onDidChange, log, home = homedir() }: UserPluginsOptions) {
  const pluginsFolder = join(root, 'plugins');
  const buildsFolder = join(root, 'plugin-builds');
  const statePath = join(root, 'plugins.json');
  const startingPath = join(root, 'plugins-starting');

  let safeMode: SafeMode | null = askedForSafeMode ? 'asked' : null;
  /** `failed`: a window crashed or hung as the plugins started, and has not come back. */
  let start: 'before' | 'starting' | 'failed' | 'done' = 'before';
  /** Why a plugin's files could not be built when the user last tried, by folder. */
  const buildErrors = new Map<string, string>();
  const logs = createPluginLogs({ getCodePath: (id, build) => join(buildsFolder, id, build, 'ui.js') });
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
    const gone = Object.keys(state).filter((id) => !folders.includes(id));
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

  async function writeBuild(id: string, { code, styles, ...built }: BuiltPlugin) {
    // Another name each time, so that a window loads it again.
    const build = randomUUID();
    const folder = join(buildsFolder, id, build);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(join(folder, 'ui.js'), code);
    if (styles !== null) await writeFile(join(folder, 'ui.css'), styles);
    await writeFile(join(folder, 'build.json'), JSON.stringify({ ...built, hasStyles: styles !== null } satisfies Build));
    return build;
  }

  async function removeOldBuilds(id: string, keep: string) {
    for (const build of await readdir(join(buildsFolder, id)).catch(() => [])) {
      if (build !== keep) await rm(join(buildsFolder, id, build), { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async function listTurnedOn() {
    const state = await readCurrentState(await listFolders());
    const plugins = await Promise.all(Object.entries(state).map(async ([id, { on, build }]): Promise<RunningPlugin[]> => {
      const built = on ? await readBuild(id, build) : null;
      if (!built) return [];
      return [{
        id,
        build,
        manifest: built.manifest,
        codeUrl: getPluginFileUrl(id, build, 'ui.js'),
        styleUrl: built.hasStyles ? getPluginFileUrl(id, build, 'ui.css') : null,
        packages: built.packages,
      }];
    }));
    return plugins.flat();
  }

  async function getRunning(): Promise<RunningPlugins> {
    return { plugins: safeMode ? [] : await listTurnedOn(), safeMode };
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
      changed: built !== null && await hasChanged(folder, built.inputs),
      error,
    };
  }

  async function list(): Promise<UserPlugins> {
    const folders = await listFolders();
    const state = await readCurrentState(folders);
    return { plugins: await Promise.all(folders.map((id) => describe(id, state[id]))), safeMode };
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
      onDidChange(running);
      const saved = state[id];
      if (saved) await removeOldBuilds(id, saved.build);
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
    state[id] = { on, allowed: built.manifest.permissions, build: await writeBuild(id, built) };
    log(`built plugin ${id} ${built.manifest.version}`);
    logs.add({ id, level: 'log', text: `HackDesk built ${built.manifest.version}.` });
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
      const hasPlugins = (await listTurnedOn()).length > 0;
      // Without plugins there is nothing to leave out, or to tell the user.
      if (!hasPlugins) safeMode = null;
      if (hasPlugins && !safeMode) markStarting();
      else markStarted();
    }
    return getRunning();
  }

  return {
    /** Where the plugins are, whether or not there are any. */
    folder: pluginsFolder,
    open: () => enqueue(open),
    list: () => enqueue(list),
    turnOn: (id: string, accepted?: PluginPermission[]) => change(id, async (state) => {
      const saved = state[id];
      if (saved && await readBuild(id, saved.build)) saved.on = true;
      else await rebuild(id, state, true, accepted);
    }, { starts: true }),
    turnOff: (id: string) => change(id, async (state) => {
      if (state[id]) state[id].on = false;
    }),
    /** Builds it again from its files. When that fails, the version that runs keeps running. */
    reload: (id: string, accepted?: PluginPermission[]) => change(id, (state) => rebuild(id, state, state[id]?.on ?? false, accepted), { starts: true }),
    /** Builds it from its files and turns it on, for a coding agent that has just written them. */
    apply: (id: string, accepted?: PluginPermission[]) => change(id, (state) => rebuild(id, state, true, accepted), { starts: true }),
    /** Moves its folder to the Trash. */
    remove: (id: string) => change(id, async (state) => {
      await trashItem(join(pluginsFolder, id));
      delete state[id];
      buildErrors.delete(id);
      logs.remove(id);
      await rm(join(buildsFolder, id), { recursive: true, force: true });
    }),
    /** Adds a line a window has for a plugin's log. */
    log: (entry: PluginLogEntry) => logs.add(entry),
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
      onDidChange(await getRunning());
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
      if (start === 'starting') markStarted();
    },
    /** The file a plugin's address stands for. */
    getBuildFile: ({ id, build, file }: { id: string; build: string; file: string }) => join(buildsFolder, id, build, file),
  };
}

export type UserPluginsService = ReturnType<typeof createUserPlugins>;
