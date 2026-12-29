import { pathToFileURL } from 'node:url';

import { requireNotPrivate } from '../../../../src/core/built-in-manifests';
import type { NoteOpener } from '../../../../src/core/documents/open-notes';
import type { CommandRun, PluginDocument } from '../../../../src/core/plugin-api';
import { getMethodFeatures, type PluginProvider } from '../../../../src/core/providers/features';
import type { NoteProvider } from '../../../../src/core/providers/note-provider';
import { createPluginProvider, type ProviderMethod } from '../../../../src/core/providers/plugin-provider';
import type { PluginData, PluginDataChange, PluginDataUpdate, PluginDataUpdateResult, PluginLogEntry, RunningPlugin } from '../../../../src/lib/user-plugins';
import type { FromPluginHost, FromPluginThread, NoteEvent, ToPluginHost, ToPluginThread } from '../../shared/plugin-host';

/** How long a `main.ts` has to start. */
const START_WITHIN_MS = 30_000;
/** How long a plugin that is turned off has to clean up. */
const STOP_WITHIN_MS = 2_000;
/** How long a provider has to answer, such as to save a note. */
const PROVIDER_WITHIN_MS = 30_000;
/** A host that stops again this soon stays stopped. */
const STOPPED_AGAIN_MS = 60_000;

/** The part of Electron's `UtilityProcess` this uses. */
type HostProcess = {
  postMessage: (message: ToPluginHost) => void;
  kill: () => boolean;
  on: ((event: 'message', listener: (message: FromPluginHost) => void) => unknown) & ((event: 'exit', listener: (code: number) => void) => unknown);
};

type PluginHostOptions = {
  fork: () => HostProcess;
  /** The file with the plugin's built `main.ts`. */
  getMainPath: (plugin: RunningPlugin) => string;
  readData: () => Promise<Record<string, PluginData>>;
  /** The `PATH` for a plugin that runs other programs, or null for HackDesk's own. */
  readPath: () => Promise<string | null>;
  setData: (update: PluginDataUpdate) => Promise<PluginDataUpdateResult>;
  getSecret: (id: string, name: string) => Promise<string | null>;
  notify: (message: string, description?: string) => void;
  getNoteOpener: () => Pick<NoteOpener, 'open' | 'edit'>;
  /** Runs a command in a window. Fails when none is open. */
  runInWindow: (commandId: string, args: unknown, windowId?: number) => Promise<unknown>;
  /** Runs a command in the `main.ts` of a built-in plugin, which is not in this host. Null when none handles it. */
  runBuiltIn: (commandId: string, args: unknown, follow?: CommandRun) => Promise<Answer | null>;
  addToLog: (entry: PluginLogEntry) => void;
  /** Called when a plugin that ran has a problem, or no longer has one. */
  onDidChange: () => void;
  onDidChangeProviders: (providers: PluginProvider[]) => void;
  log: (message: string, error?: unknown) => void;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  // Whoever waits for it hears of the error. Nobody has to.
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

type Answer = { handled: boolean; value?: unknown };

/** A plugin that wants to hear of notes being saved. */
export type NoteEventListener = {
  /** Names this start of the plugin: a reloaded one has another. */
  key: number;
  pluginId: string;
  /** Gives what the plugin answers. Fails when the plugin does, or ends. */
  tell: (note: PluginDocument) => Promise<unknown>;
  log: (problem: string) => void;
  /** Tells it no more, and shows the user why. */
  stopListening: (problem: string) => void;
};

/** One start of a plugin's `main.ts`. */
type Run = {
  key: number;
  plugin: RunningPlugin;
  ready: ReturnType<typeof deferred<void>>;
  /** What it was asked to do: to run a command, or to hear of a note. */
  asked: Map<number, ReturnType<typeof deferred<Answer>> & { progress?: CommandRun['progress'] }>;
  /** The commands it runs and waits for. */
  running: Map<number, AbortController>;
  /** What it listens to. */
  events: Set<NoteEvent>;
  /** What it is told no more, whatever it listens to. */
  muted: Set<NoteEvent>;
  /** Changes to its data from before it got the data. */
  early: PluginDataChange[] | null;
  starting: NodeJS.Timeout | null;
  stopping: NodeJS.Timeout | null;
  /** Resolves when nothing of it runs any more. */
  gone: ReturnType<typeof deferred<void>>;
};

/**
 * Runs the `main.ts` of the user's plugins, in a process of their own (RFC 0001). There is no such process
 * until a plugin needs it. When it crashes, every plugin in it starts again, once.
 */
export function createPluginHost(options: PluginHostOptions) {
  /** The plugins with a `main.ts` that are on, by id. */
  let plugins = new Map<string, RunningPlugin>();
  /** Those that have started, by id. */
  const runs = new Map<string, Run>();
  /** The same and those that are stopping, by key. */
  const runsByKey = new Map<number, Run>();
  /** Why a plugin's `main.ts` doesn't run, by id. */
  const problems = new Map<string, string>();
  /** The plugins with a scheme that an earlier one has already. */
  let conflicts = new Map<string, string>();
  /** By scheme. */
  let providers = new Map<string, { provider: NoteProvider; info: PluginProvider; plugin: RunningPlugin }>();
  let host: HostProcess | null = null;
  let crashedAt = -Infinity;
  let lastKey = 0;
  let lastRequest = 0;

  const post = (run: Run, message: ToPluginThread) => host?.postMessage({ key: run.key, message });

  function getHost() {
    if (host) return host;
    const started = options.fork();
    host = started;
    started.on('message', receive);
    started.on('exit', (code) => {
      if (host !== started) return;
      host = null;
      hostCrashed(code);
    });
    return started;
  }

  function endHostWhenUnused() {
    if (runsByKey.size > 0 || !host) return;
    const unused = host;
    host = null;
    unused.kill();
  }

  /** Ends what waits for a run, which is gone. */
  function forget(run: Run, reason: string) {
    runsByKey.delete(run.key);
    if (runs.get(run.plugin.id) === run) runs.delete(run.plugin.id);
    if (run.starting) clearTimeout(run.starting);
    if (run.stopping) clearTimeout(run.stopping);
    run.ready.reject(new Error(reason));
    for (const waiting of run.asked.values()) waiting.reject(new Error(reason));
    run.asked.clear();
    for (const controller of run.running.values()) controller.abort();
    run.running.clear();
    run.gone.resolve();
  }

  function fail(run: Run, problem: string, startLog?: string) {
    const { id, build } = run.plugin;
    if (run.stopping || runs.get(id) !== run) return;
    problems.set(id, problem);
    options.addToLog({ id, level: 'error', text: startLog ?? problem, ...(startLog === undefined ? {} : { failedBuild: build }) });
    options.onDidChange();
  }

  function failToStart(run: Run, problem: string, log = problem) {
    if (run.starting) clearTimeout(run.starting);
    fail(run, problem, log);
    run.ready.reject(new Error(problem));
    host?.postMessage({ key: run.key, end: true });
  }

  function hostCrashed(code: number) {
    const again = Date.now() - crashedAt < STOPPED_AGAIN_MS;
    crashedAt = Date.now();
    options.log(`the plugin host stopped with ${code}${again ? ' again' : ', and starts again'}`);
    const stopped = [...runsByKey.values()];
    const restart = stopped.filter((run) => !run.stopping).map(({ plugin }) => plugin);
    for (const run of stopped) {
      const reason = 'The background of the plugins stopped. One of them may use too much memory.';
      if (again) fail(run, reason);
      forget(run, reason);
    }
    if (!again) for (const plugin of restart) start(plugin);
  }

  /** `last` is the run it takes the place of, which ends first: both may want the same port or file. */
  function start(plugin: RunningPlugin, last?: Run) {
    const { id, manifest } = plugin;
    if (problems.delete(id)) options.onDidChange();
    lastKey += 1;
    const run: Run = { key: lastKey, plugin, ready: deferred(), asked: new Map(), running: new Map(), events: new Set(), muted: new Set(), early: [], starting: null, stopping: null, gone: deferred() };
    runs.set(id, run);
    runsByKey.set(run.key, run);
    const readPath = manifest.permissions.includes('shell') ? options.readPath : () => null;
    void Promise.resolve(last?.gone.promise).then(() => Promise.all([options.readData(), readPath()])).then(([all, path]) => {
      if (runsByKey.get(run.key) !== run) return;
      getHost().postMessage({
        key: run.key,
        start: { id, manifest, url: pathToFileURL(options.getMainPath(plugin)).href, data: all[id] ?? { settings: {}, storage: {} }, path },
      });
      run.starting = setTimeout(() => failToStart(run, `It did not start within ${START_WITHIN_MS / 1000} seconds.`), START_WITHIN_MS);
      const early = run.early ?? [];
      run.early = null;
      for (const change of early) post(run, { type: 'data', change });
    }).catch((error: unknown) => {
      fail(run, error instanceof Error ? error.message : String(error));
      forget(run, 'It could not start.');
    });
    return run;
  }

  function stop(run: Run) {
    runs.delete(run.plugin.id);
    if (run.early) {
      // Nothing of it runs yet.
      forget(run, `${run.plugin.id} was turned off or reloaded.`);
      endHostWhenUnused();
      return;
    }
    post(run, { type: 'stop' });
    run.stopping = setTimeout(() => host?.postMessage({ key: run.key, end: true }), STOP_WITHIN_MS);
  }

  function receive(from: FromPluginHost) {
    const run = runsByKey.get(from.key);
    if (!run) return;
    if ('ended' in from) {
      if (from.ended !== null) fail(run, from.ended);
      forget(run, from.ended ?? `${run.plugin.id} was turned off or reloaded.`);
      endHostWhenUnused();
      return;
    }
    receiveFromThread(run, from.message);
  }

  function answer(run: Run, request: number, work: Promise<unknown>) {
    work.then(
      (value) => post(run, { type: 'answer', request, value }),
      (error: unknown) => post(run, { type: 'answer', request, error: error instanceof Error ? error.message : String(error) }),
    ).catch((error: unknown) => options.log(`plugin ${run.plugin.id} could not get an answer`, error));
  }

  function receiveFromThread(run: Run, message: FromPluginThread) {
    const { id } = run.plugin;
    switch (message.type) {
      case 'started':
        if (run.starting) clearTimeout(run.starting);
        run.ready.resolve();
        return;
      case 'failed':
        failToStart(run, message.error, message.log);
        return;
      case 'done': {
        const waiting = run.asked.get(message.request);
        run.asked.delete(message.request);
        if (message.error === undefined) waiting?.resolve(message);
        else waiting?.reject(new Error(message.error));
        return;
      }
      case 'provides': {
        const provided = providers.get(message.scheme);
        if (!provided || provided.plugin.id !== id || run.stopping) return;
        provided.info = { ...provided.info, features: getMethodFeatures(message.methods) };
        options.onDidChangeProviders(listProviders());
        return;
      }
      case 'listen':
        run.events = new Set(message.events);
        return;
      case 'log':
        options.addToLog({ id, level: message.level, text: message.text });
        return;
      case 'notify':
        options.notify(message.message, message.description);
        return;
      case 'progress':
        run.asked.get(message.request)?.progress?.(message.value);
        return;
      case 'run-command': {
        const { request, commandId, args } = message;
        // The thread has looked for its own handler.
        if (ownerOf(commandId)?.id === id) {
          answer(run, request, options.runInWindow(commandId, args));
          return;
        }
        const controller = new AbortController();
        run.running.set(request, controller);
        answer(run, request, runForPlugin(commandId, args, {
          signal: controller.signal,
          progress: (value) => { if (run.running.has(request)) post(run, { type: 'progress', request, value }); },
        }).finally(() => run.running.delete(request)));
        return;
      }
      case 'cancel':
        run.running.get(message.request)?.abort();
        run.running.delete(message.request);
        return;
      case 'open-note':
        answer(run, message.request, options.getNoteOpener().open(message.uri));
        return;
      case 'edit-note':
        answer(run, message.request, options.getNoteOpener().edit(message.uri, message.opened, message.edits, id));
        return;
      case 'set-data':
        // Its own data, whatever it says.
        answer(run, message.request, options.setData({ ...message.update, id }));
        return;
      case 'get-secret':
        answer(run, message.request, options.getSecret(id, message.name));
        return;
      case 'stopped':
        host?.postMessage({ key: run.key, end: true });
        return;
      case 'pong':
        // For the host process alone.
    }
  }

  const ownerOf = (commandId: string) => (
    [...plugins.values()].find(({ manifest }) => manifest.contributes.commands.some(({ id }) => id === commandId))
  );

  function ask(run: Run, make: (request: number) => ToPluginThread, progress?: CommandRun['progress']) {
    lastRequest += 1;
    const request = lastRequest;
    const waiting = deferred<Answer>();
    run.asked.set(request, { ...waiting, progress });
    post(run, make(request));
    return { request, promise: waiting.promise };
  }

  /** Runs a command in the `main.ts` of its plugin, which starts for it. Null when it has none, or doesn't handle it. */
  async function runInBackground(commandId: string, args: unknown, follow?: CommandRun): Promise<Answer | null> {
    const plugin = ownerOf(commandId);
    if (!plugin) return options.runBuiltIn(commandId, args, follow);
    const run = runs.get(plugin.id) ?? start(plugin);
    await run.ready.promise;
    follow?.signal.throwIfAborted();
    const { request, promise } = ask(run, (asked) => ({ type: 'command', request: asked, commandId, args }), follow?.progress);
    const cancel = () => post(run, { type: 'cancel', request });
    follow?.signal.addEventListener('abort', cancel);
    try {
      const done = await promise;
      return done.handled ? done : null;
    } finally {
      follow?.signal.removeEventListener('abort', cancel);
    }
  }

  async function callProvider(plugin: RunningPlugin, scheme: string, method: ProviderMethod, args: unknown[]) {
    if (plugins.get(plugin.id)?.build !== plugin.build) throw new Error(`${plugin.manifest.title} was turned off or reloaded.`);
    const run = runs.get(plugin.id) ?? start(plugin);
    await run.ready.promise;
    const { promise: answer } = ask(run, (request) => ({ type: 'provider', request, scheme, method, args }));
    const late = deferred<never>();
    const timer = setTimeout(() => late.reject(new Error(`${plugin.manifest.title} did not answer within ${PROVIDER_WITHIN_MS / 1000} seconds.`)), PROVIDER_WITHIN_MS);
    try {
      return (await Promise.race([answer, late.promise])).value;
    } finally {
      clearTimeout(timer);
    }
  }

  const listProviders = () => [...providers.values()].map(({ info }) => info);

  function findProviders() {
    const before = providers;
    providers = new Map();
    conflicts = new Map();
    for (const plugin of plugins.values()) {
      for (const { scheme, title } of plugin.manifest.contributes.providers) {
        const owner = providers.get(scheme)?.plugin.id;
        if (owner !== undefined) {
          conflicts.set(plugin.id, `${owner} already has the notes at ${scheme}://.`);
          continue;
        }
        const known = before.get(scheme);
        providers.set(scheme, known?.plugin.id === plugin.id && known.plugin.build === plugin.build ? known : {
          plugin,
          info: { scheme, title, features: null },
          provider: createPluginProvider(scheme, (method, args) => callProvider(plugin, scheme, method, args)),
        });
      }
    }
    if (before.size !== providers.size || [...providers].some(([scheme, provided]) => before.get(scheme) !== provided)) options.onDidChangeProviders(listProviders());
  }

  /** Runs any command: one a `main.ts` handles, or else in a window, the one used last unless `windowId` says which. */
  async function runAnywhere(commandId: string, args: unknown, follow?: CommandRun, windowId?: number) {
    const done = await runInBackground(commandId, args, follow);
    return done ? done.value : options.runInWindow(commandId, args, windowId);
  }

  /** The same for a user's plugin, which can't run what a built-in one keeps to itself. */
  async function runForPlugin(commandId: string, args: unknown, follow: CommandRun) {
    requireNotPrivate(commandId);
    return runAnywhere(commandId, args, follow);
  }

  return {
    /** Makes these the plugins that are on. One whose build is the same keeps running, and one that ran and was built again starts again. */
    run(running: RunningPlugin[]) {
      const next = new Map(running.filter(({ hasMain }) => hasMain).map((plugin) => [plugin.id, plugin]));
      const before = plugins;
      plugins = next;
      findProviders();
      for (const [id, { build }] of before) {
        if (next.get(id)?.build === build) continue;
        problems.delete(id);
        const run = runs.get(id);
        if (!run) continue;
        stop(run);
        const reloaded = next.get(id);
        if (reloaded) start(reloaded, run);
      }
      for (const [id, plugin] of next) {
        if (before.get(id)?.build !== plugin.build && !runs.has(id) && plugin.manifest.activation.includes('startup')) start(plugin);
      }
    },
    /** Starts a plugin's `main.ts` now, instead of when a command needs it. Null when it has none, else what is wrong with it. */
    async start(id: string): Promise<{ problem: string | null } | null> {
      const plugin = plugins.get(id);
      if (!plugin) return null;
      const known = problems.get(id);
      if (known !== undefined && !runs.has(id)) return { problem: known };
      const run = runs.get(id) ?? start(plugin);
      return run.ready.promise.then(() => ({ problem: conflicts.get(id) ?? null }), (error: Error) => ({ problem: error.message }));
    },
    runAnywhere,
    runInBackground,
    /** Runs a command for a window whose plugin doesn't handle it. */
    async runCommand(commandId: string, args: unknown, follow?: CommandRun) {
      const done = await runInBackground(commandId, args, follow);
      if (!done) throw new Error(`No plugin handles ${commandId}.`);
      return done.value;
    },
    /** The plugins that want to hear of `event`, always in the same order. */
    listenersOf: (event: NoteEvent): NoteEventListener[] => [...plugins.keys()].flatMap((pluginId) => {
      const run = runs.get(pluginId);
      if (!run?.events.has(event) || run.muted.has(event)) return [];
      return [{
        key: run.key,
        pluginId,
        tell: async (note: PluginDocument) => (await ask(run, (request) => ({ type: 'note-event', request, event, note })).promise).value,
        log: (text: string) => options.addToLog({ id: pluginId, level: 'error' as const, text }),
        stopListening: (problem: string) => {
          run.muted.add(event);
          fail(run, problem);
        },
      }];
    }),
    getProblem: (id: string) => problems.get(id) ?? conflicts.get(id) ?? null,
    /** What gives the notes of a scheme, if a plugin that is on does. */
    getProvider: (scheme: string) => providers.get(scheme)?.provider,
    listProviders,
    /** Follows a change to what a plugin keeps. */
    receiveData(change: PluginDataChange) {
      const run = runs.get(change.id);
      if (!run) return;
      if (run.early) run.early.push(change);
      else post(run, { type: 'data', change });
    },
    dispose() {
      const running = host;
      host = null;
      for (const run of [...runsByKey.values()]) forget(run, 'HackDesk quits.');
      running?.kill();
    },
  };
}

export type PluginHost = ReturnType<typeof createPluginHost>;
